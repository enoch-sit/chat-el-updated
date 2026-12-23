import { Schema } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";

/**
 * Sliding-window log of allowed custom log requests per account (60 per
 * 60 s), shared by every app replica and counted apart from speech.
 * `_id` = userId; `hits` = epoch ms of the newest allowed requests, ascending.
 */
export interface IAppLogRateWindow {
  _id: string;
  hits: number[];
  expiresAt: Date;
}

const AppLogRateWindowSchema = new Schema<IAppLogRateWindow>(
  {
    _id: { type: String, required: true },
    hits: { type: [Number], default: [] },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

AppLogRateWindowSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AppLogRateWindow = defineModel<IAppLogRateWindow>("AppLogRateWindow", AppLogRateWindowSchema);
