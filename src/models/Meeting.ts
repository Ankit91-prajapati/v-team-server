import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

const schema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    startsAt: { type: Date, required: true },
    durationMins: { type: Number, min: 5, max: 1440, default: 30 },
    group: { type: Schema.Types.ObjectId, ref: "Group", index: true }, // which group owns this
    attendees: [{ type: Schema.Types.ObjectId, ref: "User" }],
    location: { type: String, maxlength: 300, default: "" },
    notes: { type: String, maxlength: 10000, default: "" },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, toJSON }
);

export const Meeting = model("Meeting", schema);
