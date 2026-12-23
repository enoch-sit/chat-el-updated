import "server-only";
import mongoose from "mongoose";
import { CSV_BOM, csvLine } from "@/lib/csv";
import { STUDENT_DATA_CATALOG, type StudentDataView } from "@/lib/student-data";
import { scopedStudentFilter, toObjectId, type TeacherDataScope } from "@/lib/teacher-data-access";
import { User } from "@/models/User";
import { School } from "@/models/School";
import { Class } from "@/models/Class";
import { MathChatHistory } from "@/models/MathChatHistory";
import { ChineseChatHistory } from "@/models/ChineseChatHistory";
import { EnglishChatHistory } from "@/models/EnglishChatHistory";
import { ReadingRecord, type IReadingAnswer } from "@/models/ReadingRecord";
import { EssayDraft } from "@/models/EssayDraft";
import { PodcastRecording } from "@/models/PodcastRecording";

/**
 * CSV export behind 後台 › 學生數據 › 下載 CSV.
 *
 * One file per view in STUDENT_DATA_CATALOG, so the columns can fit the record
 * kind: chats get one row per message, reading records one row per answer, and
 * essays / podcasts one row per record. The topic rules come from the same
 * catalogue the viewer uses, so a topic hidden there (e.g. lin-zexu) is never
 * exported either.
 *
 * Students are resolved first (school → class → name order), then their
 * records are read a batch at a time and streamed out, so memory stays bounded
 * however many schools are included.
 */

/** Students per records query. Keeps each `$in` and each result set small. */
const STUDENT_BATCH = 200;

const TIME_ZONE = "Asia/Hong_Kong";
const timeFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

/** "2025-03-04 15:06:07" in Hong Kong time; Excel reads it as a date. */
function formatTime(value: Date | string | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : timeFormat.format(date);
}

interface ExportStudent {
  id: string;
  displayName: string;
  username: string;
  edcityLoginId: string;
  schoolName: string;
  classLabel: string;
}

const STUDENT_HEADER = ["學校", "班級", "學生姓名", "用戶名", "登入名"];

function studentCells(s: ExportStudent): unknown[] {
  return [s.schoolName, s.classLabel, s.displayName, s.username, s.edcityLoginId];
}

/** A row of record cells, tagged with the student it belongs to. */
interface RecordRow {
  userId: string;
  cells: unknown[];
}

interface ExportSource {
  header: string[];
  /** All rows for `match` (which already limits `userId`), newest record first. */
  load(match: Record<string, unknown>, view: StudentDataView): Promise<RecordRow[]>;
}

function topicLabel(view: StudentDataView, value: string): string {
  return view.topicLabels[value]?.["zh-Hant"] ?? value;
}

// --- Chats ---------------------------------------------------------------

interface ChatPart {
  type: string;
  text?: string;
  mediaType?: string;
  filename?: string;
}

interface ChatDoc {
  userId: string;
  chatId: string;
  title: string;
  topic?: string;
  kind?: string;
  messages?: { role: string; parts?: ChatPart[] }[];
  createdAt?: Date;
  updatedAt?: Date;
}

const SPEAKER: Record<string, string> = { user: "學生", assistant: "AI", system: "系統" };

const CHAT_HEADER = [
  "單元",
  "對話標題",
  "對話 ID",
  "對話建立時間",
  "對話更新時間",
  "訊息序號",
  "發言者",
  "內容",
  "附件",
];

/**
 * Chat attachments are stored as base64 data URLs and can be megabytes each.
 * The CSV only names them, so the payload is never read.
 */
const CHAT_SELECT = "-messages.parts.url";

function chatSource(
  find: (match: Record<string, unknown>) => PromiseLike<ChatDoc[]>,
  topicField: "topic" | "kind" = "topic",
): ExportSource {
  return {
    header: CHAT_HEADER,
    async load(match, view) {
      const docs = await find(match);

      const rows: RecordRow[] = [];
      for (const doc of docs) {
        const base = [
          topicLabel(view, String(doc[topicField] ?? "")),
          doc.title,
          doc.chatId,
          formatTime(doc.createdAt),
          formatTime(doc.updatedAt),
        ];
        const messages = Array.isArray(doc.messages) ? doc.messages : [];
        if (messages.length === 0) {
          rows.push({ userId: doc.userId, cells: [...base, "", "", "", ""] });
          continue;
        }
        messages.forEach((message, index) => {
          const parts = Array.isArray(message.parts) ? message.parts : [];
          const text = parts
            .filter((p) => p.type === "text" && p.text)
            .map((p) => p.text)
            .join("\n\n");
          const files = parts
            .filter((p) => p.type === "file")
            .map((p) => p.filename || p.mediaType || "file")
            .join("; ");
          rows.push({
            userId: doc.userId,
            cells: [...base, index + 1, SPEAKER[message.role] ?? message.role, text, files],
          });
        });
      }
      return rows;
    },
  };
}

// --- English reading records ---------------------------------------------

interface ReadingDoc {
  userId: string;
  readingId: string;
  title: string;
  score?: number;
  total?: number;
  completed?: boolean;
  answers?: IReadingAnswer[];
  skills?: string[];
  createdAt?: Date;
  updatedAt?: Date;
}

/** "activate-background" → "Activate Background", as the viewer shows it. */
function skillLabel(id: string): string {
  return id
    .split("-")
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

const readingSource: ExportSource = {
  header: [
    "閱讀篇章",
    "記錄 ID",
    "得分",
    "總分",
    "是否完成",
    "已使用的閱讀技巧",
    "題號",
    "題目",
    "學生作答",
    "正確答案",
    "是否正確",
    "建立時間",
    "更新時間",
  ],
  async load(match) {
    const docs = await ReadingRecord.find(match).sort({ updatedAt: -1 }).lean<ReadingDoc[]>();
    const rows: RecordRow[] = [];
    for (const doc of docs) {
      const base = [
        doc.title,
        doc.readingId,
        doc.score ?? 0,
        doc.total ?? 0,
        doc.completed ? "是" : "否",
        (doc.skills ?? []).map(skillLabel).join("、"),
      ];
      const times = [formatTime(doc.createdAt), formatTime(doc.updatedAt)];
      const answers = [...(doc.answers ?? [])].sort((a, b) => a.questionId - b.questionId);
      if (answers.length === 0) {
        rows.push({ userId: doc.userId, cells: [...base, "", "", "", "", "", ...times] });
        continue;
      }
      for (const a of answers) {
        rows.push({
          userId: doc.userId,
          cells: [
            ...base,
            a.questionId,
            a.questionText,
            a.selected,
            a.correct,
            a.isCorrect ? "正確" : "錯誤",
            ...times,
          ],
        });
      }
    }
    return rows;
  },
};

// --- Chinese essay drafts ------------------------------------------------

interface EssayDoc {
  userId: string;
  draftId: string;
  topic: string;
  title: string;
  first?: string;
  revised?: string;
  final?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const essaySource: ExportSource = {
  header: ["單元", "標題", "作文稿 ID", "初稿", "修改版本", "終稿", "建立時間", "更新時間"],
  async load(match, view) {
    const docs = await EssayDraft.find(match).sort({ updatedAt: -1 }).lean<EssayDoc[]>();
    return docs.map((doc) => ({
      userId: doc.userId,
      cells: [
        topicLabel(view, doc.topic),
        doc.title,
        doc.draftId,
        doc.first ?? "",
        doc.revised ?? "",
        doc.final ?? "",
        formatTime(doc.createdAt),
        formatTime(doc.updatedAt),
      ],
    }));
  },
};

// --- Humanities podcasts -------------------------------------------------

interface PodcastDoc {
  userId: string;
  recordingId: string;
  topic: string;
  title: string;
  script?: string;
  durationSec?: number;
  sizeBytes?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

const podcastSource: ExportSource = {
  header: [
    "單元",
    "標題",
    "錄音 ID",
    "文稿",
    "時長（秒）",
    "檔案大小（bytes）",
    "建立時間",
    "更新時間",
  ],
  async load(match, view) {
    // Metadata and script only; the audio stays in GridFS.
    const docs = await PodcastRecording.find(match)
      .select("-audioFileId")
      .sort({ updatedAt: -1 })
      .lean<PodcastDoc[]>();
    return docs.map((doc) => ({
      userId: doc.userId,
      cells: [
        topicLabel(view, doc.topic),
        doc.title,
        doc.recordingId,
        doc.script ?? "",
        doc.durationSec ?? 0,
        doc.sizeBytes ?? 0,
        formatTime(doc.createdAt),
        formatTime(doc.updatedAt),
      ],
    }));
  },
};

/**
 * Keyed by StudentDataView.key. Each entry reads the same collection as the
 * view's teacher endpoint (see `endpoint` in lib/student-data.ts).
 */
const chineseChats = chatSource((m) =>
  ChineseChatHistory.find(m).select(CHAT_SELECT).sort({ updatedAt: -1 }).lean<ChatDoc[]>(),
);

const SOURCES: Record<string, ExportSource> = {
  "math-chat": chatSource(
    (m) => MathChatHistory.find(m).select(CHAT_SELECT).sort({ updatedAt: -1 }).lean<ChatDoc[]>(),
    "kind",
  ),
  "chinese-chat": chineseChats,
  "chinese-essay": essaySource,
  "english-chat": chatSource((m) =>
    EnglishChatHistory.find(m).select(CHAT_SELECT).sort({ updatedAt: -1 }).lean<ChatDoc[]>(),
  ),
  "english-reading": readingSource,
  // Science and humanities chats live in the Chinese collection, told apart by topic.
  "science-chat": chineseChats,
  "humanities-chat": chineseChats,
  "humanities-podcast": podcastSource,
};

export function findExportView(key: string | null): StudentDataView | null {
  if (!key || !SOURCES[key]) return null;
  for (const subject of STUDENT_DATA_CATALOG) {
    const view = subject.views.find((v) => v.key === key);
    if (view) return view;
  }
  return null;
}

/**
 * The same topic rule as the view's teacher endpoint: a listed topic narrows
 * to itself, anything else means "every topic the view shows". Views without a
 * topic list (maths, reading records) are not filtered.
 */
function topicMatch(view: StudentDataView, topic: string | undefined): Record<string, unknown> {
  const allowed = view.fixedTopic ? [view.fixedTopic] : view.filterTopics.map((t) => t.value);
  if (allowed.length === 0) return {};
  return { topic: topic && allowed.includes(topic) ? topic : { $in: allowed } };
}

type LeanStudent = {
  _id: mongoose.Types.ObjectId;
  displayName: string;
  username: string;
  edcityLoginId?: string;
  school?: mongoose.Types.ObjectId | null;
  classes?: mongoose.Types.ObjectId[];
};

/** Every student in scope, ordered by school, class, then name. */
async function loadStudents(
  scope: TeacherDataScope,
  studentId: string | undefined,
): Promise<ExportStudent[]> {
  const filter = scopedStudentFilter(scope);
  if (!filter) return [];
  if (studentId) {
    const objectId = toObjectId(studentId);
    if (!objectId) return [];
    filter._id = objectId;
  }

  const students = await User.find(filter)
    .select({ displayName: 1, username: 1, edcityLoginId: 1, school: 1, classes: 1 })
    .lean<LeanStudent[]>();
  if (students.length === 0) return [];

  const classIds = [...new Set(students.flatMap((s) => (s.classes ?? []).map(String)))];
  const [schools, classes] = await Promise.all([
    School.find()
      .select({ name: 1 })
      .lean<{ _id: mongoose.Types.ObjectId; name: string }[]>(),
    classIds.length
      ? Class.find({ _id: { $in: classIds } })
          .select({ name: 1, academicYear: 1 })
          .lean<{ _id: mongoose.Types.ObjectId; name: string; academicYear: string }[]>()
      : Promise.resolve([]),
  ]);
  const schoolNames = new Map(schools.map((s) => [String(s._id), String(s.name)]));
  const classLabels = new Map(
    classes.map((c) => [String(c._id), `${c.name}（${c.academicYear}）`]),
  );

  const collator = new Intl.Collator("zh-Hant", { numeric: true });
  return students
    .map((s) => ({
      id: String(s._id),
      displayName: String(s.displayName ?? ""),
      username: String(s.username ?? ""),
      edcityLoginId: s.edcityLoginId ?? "",
      schoolName: (s.school && schoolNames.get(String(s.school))) || "",
      classLabel: (s.classes ?? [])
        .map((id) => classLabels.get(String(id)))
        .filter((label): label is string => Boolean(label))
        .sort(collator.compare)
        .join(" / "),
    }))
    .sort(
      (a, b) =>
        collator.compare(a.schoolName, b.schoolName) ||
        collator.compare(a.classLabel, b.classLabel) ||
        collator.compare(a.displayName, b.displayName) ||
        collator.compare(a.username, b.username),
    );
}

export type PreparedExport =
  | { ok: true; studentCount: number; chunks: AsyncGenerator<string> }
  | { ok: false; status: number; message: string };

/**
 * Resolve the students up front, so a bad `studentId` can still be answered
 * with a JSON error, then hand back a generator that yields the CSV in pieces.
 */
export async function prepareStudentDataExport(
  view: StudentDataView,
  scope: TeacherDataScope,
  options: { topic?: string; studentId?: string },
): Promise<PreparedExport> {
  const source = SOURCES[view.key];
  if (!source) return { ok: false, status: 400, message: "不支援的匯出類型" };

  const students = await loadStudents(scope, options.studentId);
  if (options.studentId && students.length === 0) {
    return { ok: false, status: 404, message: "找不到該學生" };
  }

  const baseMatch = topicMatch(view, options.topic);

  async function* chunks(): AsyncGenerator<string> {
    yield CSV_BOM + csvLine([...STUDENT_HEADER, ...source.header]);

    for (let i = 0; i < students.length; i += STUDENT_BATCH) {
      const batch = students.slice(i, i + STUDENT_BATCH);
      const rows = await source.load(
        { ...baseMatch, userId: { $in: batch.map((s) => s.id) } },
        view,
      );
      if (rows.length === 0) continue;

      const byUser = new Map<string, unknown[][]>();
      for (const row of rows) {
        const list = byUser.get(row.userId);
        if (list) list.push(row.cells);
        else byUser.set(row.userId, [row.cells]);
      }

      let out = "";
      for (const student of batch) {
        const prefix = studentCells(student);
        for (const cells of byUser.get(student.id) ?? []) {
          out += csvLine([...prefix, ...cells]);
        }
      }
      yield out;
    }
  }

  return { ok: true, studentCount: students.length, chunks: chunks() };
}
