import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

// A daily check-in (a very small "stand-up"): what I did, what I will do, what blocks me, and if I am available.
// One per person per day. Saving again on the same day UPDATES it (see the unique index below).
const schema = new Schema(
  {
    group: { type: Schema.Types.ObjectId, ref: "Group", index: true }, // which group this belongs to (keeps groups apart)
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    day: { type: String, required: true }, // "2026-12-23" in the app's time zone
    yesterday: { type: String, trim: true, maxlength: 1000, default: "" },
    today: { type: String, trim: true, maxlength: 1000, default: "" },
    blockers: { type: String, trim: true, maxlength: 1000, default: "" }, // empty = nothing is blocking me
    status: { type: String, enum: ["available", "busy", "away", "leave"], default: "available" },
    hoursAvailable: { type: Number, min: 0, max: 12, default: 8 }, // hours I can give to the team today
  },
  { timestamps: true, toJSON }
);

schema.index({ user: 1, day: 1 }, { unique: true }); // one check-in per person per day
schema.index({ group: 1, day: -1 }); // "show me the team's check-ins for these days"

export const CheckIn = model("CheckIn", schema);