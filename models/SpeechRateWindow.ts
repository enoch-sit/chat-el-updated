import { Schema } from "mongoose";
import { defineModel } from "@/lib/mongoose-model";

/**
 * Sliding-window log of allowed speech requests per account, shared by every
 * app replica. `hits` = epoch ms of the newest (at most 30) allowed requests,
 * ascending. The TTL index removes a window about a minute after its last
 * request; the limiter never trusts expiry, only the timestamps.
 */
export interface ISpeechRateWindow {
  _id: string;
  hits: number[];
  expiresAt: Date;
}

const SpeechRateWindowSchema = new Schema<ISpeechRateWindow>(
  {
    _id: { type: String, required: true },
    hits: { type: [Number], default: [] },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

SpeechRateWindowSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const SpeechRateWindow = defineModel<ISpeechRateWindow>("SpeechRateWindow", SpeechRateWindowSchema);
