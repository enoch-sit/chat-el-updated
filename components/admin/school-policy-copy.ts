// Strings of the school app share policy controls on /admin/schools.
import { defineCopy } from "@/lib/i18n/config";
import type { StudentShareScope } from "@/lib/share-control";

export const SCHOOL_POLICY_COPY = defineCopy({
  "zh-Hant": {
    heading: "應用分享政策（老師自訂工具）",
    scopeLabel: "老師可分享給哪些學生",
    scopes: {
      school_classes: "本校任何班別",
      own_classes: "只限老師任教的班別",
      disabled: "不可分享給學生",
    } as Record<StudentShareScope, string>,
    scopeHelp: "收緊政策會即時隱藏不符合的分享，但保留老師的設定；放寬後會恢復。",
    colleaguesLabel: "允許分享給本校老師",
    colleaguesHelp: "關閉後，老師的應用不會出現在同事的「與我分享」。",
    loggingLabel: "允許自訂記錄（ChatElLog）",
    loggingHelp: "關閉後，本校老師的應用不會儲存學生的自訂記錄；本校學生在其他學校的應用中亦不會被記錄。",
  },
  en: {
    heading: "App share policy (teacher apps)",
    scopeLabel: "Which pupils teachers may share with",
    scopes: {
      school_classes: "Any class at the school",
      own_classes: "Only classes the teacher teaches",
      disabled: "No sharing with pupils",
    },
    scopeHelp: "Tightening the policy hides affected shares at once but keeps teachers' settings; loosening it brings them back.",
    colleaguesLabel: "Allow sharing with teachers at the school",
    colleaguesHelp: "When off, teachers' apps don't appear in colleagues' “Shared with me”.",
    loggingLabel: "Allow custom logging (ChatElLog)",
    loggingHelp: "When off, apps by this school's teachers store no custom events, and this school's pupils are not logged by other schools' apps.",
  },
});
