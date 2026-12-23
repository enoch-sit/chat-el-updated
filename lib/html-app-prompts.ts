// Prompts for generating 老師自訂工具 apps (/api/custom-tools/generate).
//
// The technical rules are the ones the AI 生成圖解 prompt
// (app/api/generate-html/route.ts) has proven in production, reworded for an
// app instead of a diagram; each subject adds its own section. Client-safe and
// free of server imports, so the generation check can load it with tsx.

import type { Locale } from "@/lib/i18n/config";
import type { SubjectValue } from "@/lib/subjects";
import { SPEECH_PROMPT_SECTION } from "@/lib/speech/prompt";
import { LOG_PROMPT_SECTION } from "@/lib/app-logs/prompt";

const SHARED_RULES = `硬性要求：
1. 回傳完整 HTML，必須是單一 HTML 文件。
2. 你自己撰寫的 CSS 和 JavaScript 都要內嵌在 HTML 內。如需第三方函式庫（例如 KaTeX、Chart.js、MathJax、D3 等），只能透過以下白名單 CDN 引入，並且必須鎖定明確版本號（不要用 latest）：
   - cdn.jsdelivr.net
   - unpkg.com
   - cdnjs.cloudflare.com
   - 字體可用 fonts.googleapis.com 與 fonts.gstatic.com
   除上述白名單網域外，嚴禁任何其他外部 <script src> 或 <link href>；特別嚴禁 polyfill.io、cdn.polyfill.io（這些網域已被入侵，會導致瀏覽器跳出登入視窗）。能用內嵌就內嵌，只有體積較大的常用函式庫才從白名單 CDN 引入，以保持輸出精簡。
3. 介面要清晰、現代、適合桌面與平板。
4. 若題意不足，補上最合理的預設值，但仍要讓應用可運作。
5. 不要輸出 Markdown code fences。
6. 如果提供了目前 HTML，代表這次是修改既有應用，不要無故重做成完全不同的應用；優先保留原本可用的結構，再按要求調整。
6b. 若 HTML 中有某個元素帶有 data-ai-target 屬性，代表老師只想修改「那一個元素」相關的部分，請把改動集中在它身上，其餘內容保持原樣；並且務必在最終輸出中移除 data-ai-target 這個臨時屬性。
6c. 嚴禁內容重複：每一批重複性元素（卡片、方格、選項、圓點等）只能有單一來源——要麼全部寫死在靜態 HTML 裏、腳本不再生成，要麼容器留空、全部由 JavaScript 生成。兩者不可並存，否則載入後數量會變成兩倍。修改既有應用時，如果原本是由 JavaScript 生成，就只改生成的程式碼（迴圈次數、資料陣列），不要把生成結果另外寫成靜態 HTML；同理，生成函式必須先清空容器（例如 container.innerHTML = ''）再填入，並確保它不會被重複呼叫而累加。

版面與自適應要求（這個應用會被嵌入 iframe，請務必遵守）：
7. html、body 設為 height:100%、margin:0，並用 box-sizing:border-box；最外層容器用 min-height:100vh，讓內容能填滿 iframe，全螢幕時也能正常撐開、置中。任何需要百分比高度的子元素，其父容器必須有明確的 height，不能只靠祖先的 min-height。
8. 嚴禁版面重疊：不要用會互相覆蓋的 position:absolute 來排版主要內容。請優先使用 flexbox 或 grid，元素之間用 gap / margin 預留足夠空間。標籤與文字必須各自佔有獨立空間，不可疊在一起或被裁切。
9. 內容要能自適應不同尺寸：使用相對單位（%、rem、clamp()、min()、max()）與 flex-wrap，避免固定寬高造成在小視窗溢出或在全螢幕時出現大片空白。文字過長時要能換行，容器要 overflow 安全。
10. 全螢幕支援：在介面右上角放一個「全螢幕 / 離開全螢幕」按鈕，使用 Fullscreen API（document.documentElement.requestFullscreen() 與 document.exitFullscreen()），並監聽 fullscreenchange 更新按鈕文字；若瀏覽器不支援則隱藏該按鈕。全螢幕時版面仍要置中且不重疊。
11. 互動元素（按鈕、輸入框、滑桿）要有足夠的點擊區與間距，不可彼此重疊或貼邊。`;

const SUBJECT_SECTIONS: Record<SubjectValue, string> = {
  math: `科目：數學（香港小學）
- 製作可操作的數學教學工具，例如數量關係、圖形、分數、時間、量度的探索或練習。
- 數值與圖形要準確，比例正確；練習題不要直接顯示答案，除非老師要求。
- 介面文字以繁體中文呈現。`,
  chinese: `科目：中國語文（香港小學）
- 製作中文語文學習活動，例如識字、詞語、句式、閱讀理解、修辭或文言文練習。
- 所有內容以繁體中文書寫，用字要符合香港小學程度，不要出現簡體字。
- 練習要有即時回饋，但不要一開始就把答案顯示出來，除非老師要求。`,
  english: `Subject: English Language (Hong Kong primary school)
- Build an English-language learning activity, for example vocabulary, grammar, phonics, sentence building, reading or writing practice.
- Write ALL text in English (title, instructions, labels, buttons including the fullscreen button, feedback), whatever language the teacher used in the request.
- Keep the vocabulary at a primary-school level and give immediate feedback on answers without showing them upfront unless the teacher asks.`,
  science: `科目：科學（香港小學）
- 製作科學概念的模擬或探索工具，例如電路、力與運動、光與聲、物質狀態、生物與環境、地球與太空。
- 讓學生可以調整變數並觀察結果；科學內容要正確，簡化時不可以產生錯誤概念。
- 介面文字以繁體中文呈現。`,
  humanities: `科目：人文（香港小學，常識／社會科）
- 製作人文科學習活動，例如時間線、地圖探索、資料分析、情境決策、配對或分類練習。
- 史實、地理與社會資料要準確、持平；不確定的資料不要虛構。
- 介面文字以繁體中文呈現。`,
};

const ENGLISH_OVERRIDE = `

## Language: English (OVERRIDES every language rule above)
The teacher uses the app in English. Write the title and every piece of text inside the HTML (headings, labels, instructions, feedback, tooltips, buttons, including the fullscreen button) in clear, simple English. Every other rule above still applies.`;

/** The system prompt for one subject's app generator. */
export function buildAppSystemPrompt(subject: SubjectValue, locale: Locale): string {
  const override = locale === "en" && subject !== "english" ? ENGLISH_OVERRIDE : "";
  return `你是一位資深前端互動教具工程師，專門為香港小學老師製作可直接在瀏覽器中運行的單檔 HTML 教學應用。

請根據老師的要求，生成或更新一個完整、可直接放進 iframe 的 HTML 文件。

${SUBJECT_SECTIONS[subject]}

${SHARED_RULES}

${SPEECH_PROMPT_SECTION}

${LOG_PROMPT_SECTION}

請同時提供：
- title：應用名稱
- html：完整 HTML 字串${override}`;
}

export interface AppUserTextInput {
  prompt: string;
  hasCurrentHtml: boolean;
  targetedEdit?: boolean;
  targetLabel?: string;
  targetIsDynamic?: boolean;
}

/**
 * The teacher's instruction, worded like the AI 生成圖解 generator's
 * `makeUserText` but for an app. A targeted edit confines the change to the
 * element marked `data-ai-target`.
 */
export function buildAppUserText({
  prompt,
  hasCurrentHtml,
  targetedEdit,
  targetLabel,
  targetIsDynamic,
}: AppUserTextInput): string {
  if (!hasCurrentHtml) {
    return `請根據以下要求生成一個可直接執行的教學應用（單檔 HTML）：${prompt}`;
  }
  if (targetedEdit) {
    const dynamicNote = targetIsDynamic
      ? `\n\n重要：老師實際點擊的是${targetLabel ? `「${targetLabel}」` : "一個元素"}，但這個節點在原始 HTML 中並不存在——它是由本應用的 JavaScript 在執行時動態生成的。data-ai-target 標記的只是它最接近的靜態容器。請找出負責生成它的 JavaScript（迴圈、模板或 render 函式）並在那裏修改，容器本身在 HTML 中要維持原本的空白狀態。`
      : "";
    return `請只修改下面 HTML 中被標記了 data-ai-target 屬性的那一個元素（以及為了滿足要求而必須連帶調整的最小範圍），其餘所有內容務必保持原樣、不要重做。${dynamicNote}\n\n絕對禁止複製既有內容：不可以把由 JavaScript 生成的節點同時寫成靜態 HTML，否則載入後靜態的那份加上腳本再生成的那份會讓數量變成兩倍（例如 8 個變 16 個）。同一批元素只能有「靜態 HTML」或「JavaScript 生成」其中一種來源。\n\n修改要求：${prompt}。完成後請在輸出中移除 data-ai-target 這個臨時標記屬性。`;
  }
  const clickNote = targetLabel
    ? `\n\n老師是在畫面上點選了「${targetLabel}」才提出這個要求，請把改動集中在該部分相關的邏輯上，其餘內容保持原樣。`
    : "";
  return `請根據以下修改要求更新這個應用：${prompt}${clickNote}\n\n絕對禁止複製既有內容：同一批重複性元素只能有「靜態 HTML」或「JavaScript 生成」其中一種來源，不可以兩者並存，否則數量會變成兩倍。`;
}

/** The message that hands the model the app being edited. */
export function buildCurrentAppText(title: string, html: string): string {
  return `這是目前應用的資訊：\n標題：${title || "未命名應用"}\n\n請保留可用的部分，只按最新要求修改。\n\n目前 HTML：\n${html}`;
}
