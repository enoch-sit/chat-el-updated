import { Schema, Document } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";
import { Subject } from "@/models/User";

/**
 * How teachers at a school may share 老師自訂工具 apps. Every field is
 * optional; a missing field reads as DEFAULT_SHARE_POLICY in
 * lib/share-control.ts, so existing schools need no migration.
 */
export interface ISchoolAppSharePolicy {
  studentShareScope?: "school_classes" | "own_classes" | "disabled";
  allowColleagueShare?: boolean;
  allowCustomLogging?: boolean;
}

export interface ISchool extends Document {
  /** Human readable school name, e.g. "聖保羅書院" */
  name: string;
  /** Short unique code used in URLs / references, e.g. "spc" */
  code: string;
  /** Subjects this school has subscribed to / enabled */
  enabledSubjects: Subject[];
  /**
   * Topics this school has closed, as `subject:topic` keys (see lib/topics.ts).
   *
   * Deliberately a blocklist rather than an allowlist: a school with no entry
   * here gets every topic of its enabled subjects, so existing schools need no
   * migration and a topic added to the code later is open by default.
   */
  disabledTopics: string[];
  /**
   * The exception to the blocklist: topics marked `defaultClosed` in
   * lib/topics.ts (still being tested) are closed everywhere unless their key
   * is listed here. Keys of any other topic are ignored.
   */
  enabledTopics: string[];
  /** Whether the school is active. Disabled schools block all their users. */
  active: boolean;
  /** Optional app share policy; missing fields read as the defaults. */
  appSharePolicy?: ISchoolAppSharePolicy;
  createdAt: Date;
  updatedAt: Date;
}

const AppSharePolicySchema = new Schema<ISchoolAppSharePolicy>(
  {
    studentShareScope: { type: String, enum: ["school_classes", "own_classes", "disabled"] },
    allowColleagueShare: { type: Boolean },
    allowCustomLogging: { type: Boolean },
  },
  { _id: false },
);

const SchoolSchema = new Schema<ISchool>(
  {
    name: { type: String, required: true, trim: true },
    code: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
    enabledSubjects: {
      type: [String],
      enum: ["math", "chinese", "english", "science", "humanities"],
      default: [],
    },
    // Free-form strings on purpose: the valid set lives in lib/topics.ts and is
    // validated in the admin route, so adding a topic needs no schema change.
    disabledTopics: {
      type: [String],
      default: [],
    },
    enabledTopics: {
      type: [String],
      default: [],
    },
    active: { type: Boolean, default: true },
    // No defaults inside: saving a school for another reason never writes a
    // policy object. Defaults are applied by resolveSharePolicy at read time.
    appSharePolicy: { type: AppSharePolicySchema, default: undefined },
  },
  { timestamps: true }
);

export const School = defineModel<ISchool>("School", SchoolSchema);
