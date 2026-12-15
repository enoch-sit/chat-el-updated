import { streamObject } from "ai";
import { z } from "zod";
import { after } from "next/server";
import { getSession } from "@/lib/session";
import { getSubjectAccess, requireTopicApi } from "@/lib/subject-access";
import { recordTokenUsage } from "@/lib/token-usage";
import { getLocale } from "@/lib/i18n/server";
import { ensureHtmlDocument, HTML_GEN_DEPLOYMENT, htmlGenModel } from "@/lib/html-generation-core";

/**
 * Appended to the system prompt when the interface is in English. Rule 5 asks
 * for Traditional Chinese; this has the last word so the diagram, its title and
 * its fullscreen button come out in English instead.
 */
const HTML_ENGLISH_OVERRIDE = `

## Language: English (OVERRIDES rule 5 and every other language rule above)
The teacher uses the app in English. Write the title and every piece of text inside the HTML (headings, labels, legends, units, tooltips, buttons, including the fullscreen button) in clear, simple English. Every other rule above still applies.`;

export async function POST(req: Request) {
  try {
    // Generating belongs to the AI 生成圖解 topic (app/math/diagram).
    const denied = await requireTopicApi("math", "ai-diagram");
    if (denied) return denied;

    /**
     * Teachers author diagrams; students only open the ones that were shared
     * with them. The workspace hides the composer for them, and this is the
     * matching server-side half. The role is read from the database by
     * getSubjectAccess (already resolved by the gate above, so this is free),
     * not from the 7-day session cookie.
     */
    const access = await getSubjectAccess();
    if (!access.ok) {
      return new Response(JSON.stringify({ error: access.message }), {
        status: access.status,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (access.role !== "teacher") {
      return new Response(JSON.stringify({ error: "僅教師可生成圖解" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    const { prompt, imageData, currentHtml, currentTitle, targetedEdit, targetLabel, targetIsDynamic } =
      (await req.json()) as {
        prompt?: string;
        imageData?: string;
        currentHtml?: string;
        currentTitle?: string;
        targetedEdit?: boolean;
        targetLabel?: string;
        targetIsDynamic?: boolean;
      };

    /**
     * Build the user instruction. When `targetedEdit` is set, the supplied
     * currentHtml contains exactly one element tagged with a `data-ai-target`
     * attribute (added client-side when the teacher clicks an element). We ask
     * the model to confine its changes to that element so unrelated parts of a
     * large tool stay byte-for-byte stable.
     *
     * `targetIsDynamic` means the teacher clicked a node that the tool's own
     * JavaScript created, so it is absent from the source; the marked element is
     * its nearest static container. Telling the model this is what stops it from
     * pasting the rendered nodes in as static markup *next to* the code that
     * generates them, which would double the count on the next render.
     */
    const makeUserText = (p: string) => {
      if (!currentHtml) {
        return `請根據以下要求生成一個可直接執行的數學圖解（單檔 HTML）：${p}`;
      }
      if (targetedEdit) {
        const dynamicNote = targetIsDynamic
          ? `\n\n重要：老師實際點擊的是${targetLabel ? `「${targetLabel}」` : "一個元素"}，但這個節點在原始 HTML 中並不存在——它是由本圖解的 JavaScript 在執行時動態生成的。data-ai-target 標記的只是它最接近的靜態容器。請找出負責生成它的 JavaScript（迴圈、模板或 render 函式）並在那裏修改，容器本身在 HTML 中要維持原本的空白狀態。`
          : "";
        return `請只修改下面 HTML 中被標記了 data-ai-target 屬性的那一個元素（以及為了滿足要求而必須連帶調整的最小範圍），其餘所有內容務必保持原樣、不要重做。${dynamicNote}\n\n絕對禁止複製既有內容：不可以把由 JavaScript 生成的節點同時寫成靜態 HTML，否則載入後靜態的那份加上腳本再生成的那份會讓數量變成兩倍（例如 8 個變 16 個）。同一批元素只能有「靜態 HTML」或「JavaScript 生成」其中一種來源。\n\n修改要求：${p}。完成後請在輸出中移除 data-ai-target 這個臨時標記屬性。`;
      }
      const clickNote = targetLabel
        ? `\n\n老師是在畫面上點選了「${targetLabel}」才提出這個要求，請把改動集中在該部分相關的邏輯上，其餘內容保持原樣。`
        : "";
      return `請根據以下修改要求更新這個數學圖解：${p}${clickNote}\n\n絕對禁止複製既有內容：同一批重複性元素只能有「靜態 HTML」或「JavaScript 生成」其中一種來源，不可以兩者並存，否則數量會變成兩倍。`;
    };

    if (!prompt && !imageData) {
      return new Response(JSON.stringify({ error: "Prompt is required" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    const session = await getSession().catch(() => null);

    const messages: Array<{
      role: "user";
      content:
        | string
        | Array<{ type: "text"; text: string } | { type: "image"; image: string; mimeType?: string }>;
    }> = [];

    if (imageData) {
      const match = imageData.match(/^data:(image\/\w+);base64,(.+)$/);
      const mimeType = match ? match[1] : "image/png";
      const base64 = match ? match[2] : imageData;

      messages.push({
        role: "user",
        content: [
          {
            type: "text",
            text: makeUserText(prompt || "（見圖片）"),
          },
          {
            type: "image",
            image: base64,
            mimeType,
          },
        ],
      });
    } else {
      messages.push({
        role: "user",
        content: makeUserText(prompt ?? ""),
      });
    }

    if (currentHtml) {
      messages.unshift({
        role: "user",
        content: `這是目前圖解的資訊：\n標題：${currentTitle || "未命名圖解"}\n\n請保留可用的部分，只按最新要求修改。\n\n目前 HTML：\n${currentHtml}`,
      });
    }

    const locale = await getLocale();

    const result = streamObject({
      model: htmlGenModel(),
      system: `你是一位資深前端互動教具工程師，專門為老師製作可直接在瀏覽器中運行的單檔 HTML 數學圖解。

請根據老師的要求，生成或更新一個完整、可直接放進 iframe 的 HTML 文件。

最高優先規則（違反這幾條，整份輸出就算不合格）：

A. 先讀懂題目在問什麼，答案絕對不能出現在圖解裏。
   - 動筆之前，先在心裏找出題目的「未知量」——題目問「還有多少頁未閱讀」，未閱讀頁數就是答案；問「剩下多少錢」，剩下的錢就是答案；問「共有多少個」，那個總數就是答案。
   - 這個未知量的數值**不可以出現在任何地方**：不可以寫在標籤、圖例、標題、tooltip、提示文字、alt、HTML 註解裏，也不可以由 JavaScript 算出來再印到畫面上。
   - 該位置一律用 \`？\`、\`□\` 或「？頁」這種留空寫法，讓學生自己填或自己想。例：題目問未閱讀頁數，圖例只能寫「未閱讀：？頁」，**絕對不可以**寫「未閱讀 95 頁」。
   - 圖形一定要畫得出來、看得見：要隱藏的只是「數字」，不是「圖形」。即使某根棒子的高度、某段長度正好等於答案，也**必須照真實比例確實畫出來**，只是旁邊不寫那個數字而已。嚴禁因為怕洩漏答案就把高度／長度設成 0、留空、或乾脆不設值——那會生出一張空白圖，比寫出答案更糟糕。
   - 老師若說「不要顯示算式／步驟／過程」，就不要出現任何算式（例如 \`25 × 3 = 75\`、\`170 - 75 = 95\`）或分步說明；只呈現題目本身已經給出的數字。中間步驟算出來的數值同樣只可以用來畫圖，不可以寫成算式列出來。
   - 也不要用「提示：把兩個數相減就得到答案」這類等於送答案的引導文字。
   - 唯一例外：老師明確要求要有答案或參考解答時才可以顯示。

B. 老師說「不要互動」或只要一張「圖」時，就做純靜態的圖。
   - 老師用「圖」「圖表」「示意圖」「插圖」「圖解」「呈現」「展示」這類字眼，而沒有要求操作、練習、輸入或遊戲，就當成要一張**靜態圖**：不要加按鈕、滑桿、輸入框、拖曳、答案檢查、動畫或任何要學生點擊的控件，也不要加「試試看」「按此」這類提示。
   - 這時候只需要把題目情境用圖像清楚呈現出來（例如長條圖、比例圖、示意圖），文字越少越好。
   - 右上角的「全螢幕」按鈕不算互動，可以保留。
   - 只有當老師確實要求可操作、可練習、可輸入、可調整參數時，才做可互動的圖解。

C. 標題要跟老師要的東西一致：做靜態圖就不要叫「互動圖」「互動工具」。

硬性要求：
1. 回傳完整 HTML，必須是單一 HTML 文件。
2. 你自己撰寫的 CSS 和 JavaScript 都要內嵌在 HTML 內。如需第三方函式庫（例如 KaTeX、Chart.js、MathJax、D3 等），只能透過以下白名單 CDN 引入，並且必須鎖定明確版本號（不要用 latest）：
   - cdn.jsdelivr.net
   - unpkg.com
   - cdnjs.cloudflare.com
   - 字體可用 fonts.googleapis.com 與 fonts.gstatic.com
   除上述白名單網域外，嚴禁任何其他外部 <script src> 或 <link href>；特別嚴禁 polyfill.io、cdn.polyfill.io（這些網域已被入侵，會導致瀏覽器跳出登入視窗）。能用內嵌就內嵌，只有體積較大的常用函式庫才從白名單 CDN 引入，以保持輸出精簡。
3. 介面要清晰、現代、適合桌面與平板。
4. 若老師要的是可互動的圖解，就要真的可互動，不能只是一頁靜態說明；但若老師只要一張圖（見最高優先規則 B），則做純靜態圖，不要硬加互動。
5. 內容以繁體中文呈現。
6. 若題意不足，補上最合理的預設值，但仍要讓圖解可運作。
7. 不要輸出 Markdown code fences。
8. 如果提供了目前 HTML，代表這次是修改既有圖解，不要無故重做成完全不同的圖解；優先保留原本可用的結構，再按要求調整。
8b. 若 HTML 中有某個元素帶有 data-ai-target 屬性，代表老師只想修改「那一個元素」相關的部分，請把改動集中在它身上，其餘內容保持原樣；並且務必在最終輸出中移除 data-ai-target 這個臨時屬性。
8c. 嚴禁內容重複：每一批重複性元素（氣球、方格、卡片、圓點等）只能有單一來源——要麼全部寫死在靜態 HTML 裏、腳本不再生成，要麼容器留空、全部由 JavaScript 生成。兩者不可並存，否則載入後數量會變成兩倍。修改既有圖解時，如果原本是由 JavaScript 生成，就只改生成的程式碼（迴圈次數、資料陣列），不要把生成結果另外寫成靜態 HTML；同理，生成函式必須先清空容器（例如 container.innerHTML = ''）再填入，並確保它不會被重複呼叫而累加。

版面與自適應要求（這個圖解會被嵌入 iframe，請務必遵守）：
9. html、body 設為 height:100%、margin:0，並用 box-sizing:border-box；最外層容器用 min-height:100vh，讓內容能填滿 iframe，全螢幕時也能正常撐開、置中。注意：min-height 不會讓高度變成「確定值」，所以任何需要百分比高度的子元素都不能只靠祖先的 min-height（詳見第 14 條）。
10. 嚴禁版面重疊：不要用會互相覆蓋的 position:absolute 來排版主要內容。請優先使用 flexbox 或 grid，元素之間用 gap / margin 預留足夠空間。標籤（例如棒形圖上的名稱與數值）必須各自佔有獨立空間，不可疊在一起或被裁切。
11. 內容要能自適應不同尺寸：使用相對單位（%、rem、clamp()、min()、max()）與 flex-wrap，避免固定寬高造成在小視窗溢出或在全螢幕時出現大片空白。文字過長時要能換行，容器要 overflow 安全。「避免固定高度」是指不要寫死一個死板的 px 版面，不是叫你不要給繪圖區高度——繪圖區請用 clamp() 或 vh 這種既自適應、又是確定值的高度。
12. 全螢幕支援：在介面右上角放一個「全螢幕 / 離開全螢幕」按鈕，使用 Fullscreen API（document.documentElement.requestFullscreen() 與 document.exitFullscreen()），並監聽 fullscreenchange 更新按鈕文字；若瀏覽器不支援則隱藏該按鈕。全螢幕時版面仍要置中且不重疊。
13. 互動元素（按鈕、輸入框、滑桿）要有足夠的點擊區與間距，不可彼此重疊或貼邊。
14. 棒形圖／長條圖／比例條（最容易出錯的地方，請逐條檢查）：
    - 繪圖區（棒子所在的那個容器）**必須有明確的 height**，例如 height: clamp(200px, 45vh, 420px)。只寫 min-height 是不夠的：CSS 的百分比高度只有在父容器高度是「確定值」時才生效，父容器 height 為 auto 或只有 min-height 時，子元素的 height:60% 會退回 auto，棒子高度直接變 0，畫面上就只剩一條貼在座標軸上、幾乎看不見的細線。
    - flex-grow 比例同樣需要父容器有明確高度才分配得出來，所以「換成 flex」並不能繞過上一條；不管用百分比、flex 還是 grid，繪圖區都必須先有明確 height。最保險的做法是在 JavaScript 裏讀出繪圖區的實際像素高度，再把每根棒子的高度直接設成 px。
    - 每根棒子都要有可見的最小尺寸（例如 min-height: 6px）和明確的背景色，數值很小時也要看得到。
    - 棒子由 JavaScript 生成時，要確認決定高度的變數真的有值；不可以產生 height: NaNpx、height: undefinedpx、height: px 或 height: 0 這種結果。
    - 輸出前自我檢查一次：每一根棒子都必須在畫面上明顯可見、有實際高度，且彼此比例正確。只要有一根算出來是 0 或看不見，這份輸出就不合格，必須改成明確高度後再輸出。

請同時提供：
- title：圖解名稱
- html：完整 HTML 字串${locale === "en" ? HTML_ENGLISH_OVERRIDE : ""}`,
      schema: z.object({
        title: z.string().min(1),
        html: z.string().min(1),
      }),
      messages,
      onError: ({ error }) => {
        console.error("[generate-html] stream error:", error);
      },
    });

    after(async () => {
      try {
        await recordTokenUsage({
          session,
          subject: "math",
          topic: "tool-generator",
          modelName: HTML_GEN_DEPLOYMENT,
          endpoint: "/api/generate-html",
          usage: await result.usage,
        });
      } catch (error) {
        // A failed generation never produces usage — do not mask the real error.
        console.error("[generate-html] usage recording skipped:", error);
      }
    });

    /**
     * NDJSON progress stream so the teacher can watch the code being written.
     * One JSON object per line:
     *   { type: "title", title }        the tool name, as soon as it is known
     *   { type: "delta", text }         the next slice of raw HTML (display only)
     *   { type: "done",  title, html }  the validated + sanitised final document
     *   { type: "error", error }        generation failed mid-stream
     *
     * Only the "done" html is safe to render: it has been through
     * ensureHtmlDocument (code-fence stripping + external-asset whitelist), so
     * the deltas must never be fed to the iframe.
     */
    const encoder = new TextEncoder();
    const progressStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (payload: unknown) => {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        };

        let sentTitle = "";
        let sentHtmlLength = 0;

        try {
          for await (const partial of result.partialObjectStream) {
            const title = typeof partial.title === "string" ? partial.title : "";
            if (title && title !== sentTitle) {
              sentTitle = title;
              send({ type: "title", title });
            }

            const html = typeof partial.html === "string" ? partial.html : "";
            if (html.length > sentHtmlLength) {
              send({ type: "delta", text: html.slice(sentHtmlLength) });
              sentHtmlLength = html.length;
            }
          }

          const final = await result.object;
          send({
            type: "done",
            title: final.title.trim(),
            html: ensureHtmlDocument(final.html),
          });
        } catch (error) {
          const err = error as {
            message?: string;
            name?: string;
            statusCode?: number;
            url?: string;
            responseBody?: string;
          };
          console.error("[generate-html] Error:", {
            name: err?.name,
            message: err?.message,
            statusCode: err?.statusCode,
            url: err?.url,
            responseBody: err?.responseBody,
            deployment: HTML_GEN_DEPLOYMENT,
          });
          send({ type: "error", error: err?.message ?? "Unknown error" });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(progressStream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        // Stops nginx / other reverse proxies from buffering the whole stream.
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    // Surface as much Azure detail as possible to diagnose 500s (wrong
    // deployment name, unsupported api-version, auth, etc.).
    const err = error as {
      message?: string;
      name?: string;
      statusCode?: number;
      url?: string;
      responseBody?: string;
      data?: unknown;
    };
    console.error("[generate-html] Error:", {
      name: err?.name,
      message: err?.message,
      statusCode: err?.statusCode,
      url: err?.url,
      responseBody: err?.responseBody,
      deployment: HTML_GEN_DEPLOYMENT,
    });
    return new Response(
      JSON.stringify({
        error: err?.message ?? "Unknown error",
        statusCode: err?.statusCode,
        responseBody: err?.responseBody,
      }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}