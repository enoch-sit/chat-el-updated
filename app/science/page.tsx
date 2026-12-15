"use client";

import { ClipboardList, FlaskConical, FolderDown, MessageSquareText, Rocket, Wrench, Zap } from "lucide-react";
import TopicPicker, { type TopicCard } from "@/components/TopicPicker";
import { useCopy } from "@/components/LocaleProvider";
import { defineCopy } from "@/lib/i18n/config";
import { COMMON_COPY } from "@/lib/i18n/common";

type TopicText = Pick<TopicCard, "label" | "description" | "studentDescription" | "cta" | "studentCta">;

const COPY = defineCopy({
  "zh-Hant": {
    topics: {
      circuit: {
        label: "電與電路",
        description:
          "跟著「小科」認識電力安全、電池安裝、閉合電路、導電體、串聯與並聯電路等課題。",
      },
      aerospace: {
        label: "航天科技",
        description:
          "透過互動遊戲認識中國航天成就、火星探測與導航衛星，也可以隨時跟「小空」對話探索太空知識。",
      },
      "custom-tools": {
        label: "老師自訂工具",
        description: "上傳、編寫或用 AI 生成 HTML 互動工具，分享給本校的班別或老師。",
        studentDescription: "打開老師分享的互動工具，動手試一試。",
        cta: "編輯工具",
        studentCta: "打開工具",
      },
      "pre-post-test": {
        label: "前測-後測",
        description: "課題前後的問卷。",
        cta: "打開問卷",
      },
      "learning-materials": {
        label: "學習資源",
        description: "下載科學科的補充教材、工作紙與參考資源。",
        cta: "打開資源",
      },
      prompts: {
        label: "提示詞",
        description: "編寫提示詞和上傳圖片，分享給任教班別的學生。",
        studentDescription: "查看老師分享的提示詞和圖片，一按就可以複製。",
        cta: "編寫提示詞",
        studentCta: "打開提示詞",
      },
    } as Record<string, TopicText>,
  },
  en: {
    topics: {
      circuit: {
        label: "Electricity and Circuits",
        description:
          "Learn with Little Science about electrical safety, putting in batteries, closed circuits, conductors, and series and parallel circuits.",
      },
      aerospace: {
        label: "Aerospace",
        description:
          "Play interactive games about China's space achievements, Mars exploration and navigation satellites, and chat with Little Space any time to explore space.",
      },
      "custom-tools": {
        label: "Teacher Tools",
        description:
          "Upload, write or AI-generate HTML interactive tools and share them with classes or teachers at your school.",
        studentDescription: "Open an interactive tool your teacher shared and try it out.",
        cta: "Edit tools",
        studentCta: "Open tools",
      },
      "pre-post-test": {
        label: "Pre / Post Test",
        description: "Questionnaires for before and after the topic.",
        cta: "Open questionnaire",
      },
      "learning-materials": {
        label: "Learning Materials",
        description: "Download extra Science materials, worksheets and reference resources.",
        cta: "Open materials",
      },
      prompts: {
        label: "Prompts",
        description: "Write prompts and add pictures to share with the classes you teach.",
        studentDescription: "See the prompts and pictures your teacher shared, and copy them in one tap.",
        cta: "Write prompts",
        studentCta: "Open prompts",
      },
    },
  },
});

/** Keys and routes must match lib/topics.ts, which is what 學校管理 switches. */
const topics: Omit<TopicCard, "label" | "description" | "cta">[] = [
  {
    id: "circuit",
    labelEn: "Electricity and Circuits",
    href: "/science/circuit",
    icon: Zap,
    accent: "#ff6b00",
  },
  {
    id: "aerospace",
    labelEn: "Aerospace",
    href: "/science/aerospace",
    icon: Rocket,
    accent: "#146ef5",
  },
  {
    id: "custom-tools",
    labelEn: "Teacher Tools",
    // Teachers author tools here; a pupil only opens what was shared with them.
    href: "/science/custom-tools",
    icon: Wrench,
    accent: "#ea580c",
  },
  {
    id: "pre-post-test",
    labelEn: "Pre / Post Test",
    href: "/science/pre-post-test",
    icon: ClipboardList,
    accent: "#0f766e",
    group: "resource",
  },
  {
    id: "learning-materials",
    labelEn: "Learning Materials",
    href: "/science/materials",
    icon: FolderDown,
    accent: "#7a3dff",
    group: "resource",
  },
  {
    id: "prompts",
    labelEn: "Prompts",
    href: "/science/prompts",
    icon: MessageSquareText,
    accent: "#db2777",
    newWindow: true,
    group: "resource",
  },
];

export default function SciencePage() {
  const copy = useCopy(COPY);
  const common = useCopy(COMMON_COPY);
  const localizedTopics: TopicCard[] = topics.map((topic) => ({
    ...topic,
    ...copy.topics[topic.id],
  }));

  return (
    <TopicPicker
      subject="science"
      subjectLabel={common.subjects.science}
      subjectLabelEn="Science"
      subjectIcon={FlaskConical}
      subjectAccent="#ff6b00"
      topics={localizedTopics}
    />
  );
}
