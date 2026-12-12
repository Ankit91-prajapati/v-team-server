import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

const schema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    agent: { type: String, maxlength: 100, default: "" }, // who asked, e.g. "Agent - Mobile App"
    details: { type: String, maxlength: 2000, default: "" },
    status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
    group: { type: Schema.Types.ObjectId, ref: "Group", index: true }, // which group owns this
    requestedBy: { type: Schema.Types.ObjectId, ref: "User" },
    decidedBy: { type: Schema.Types.ObjectId, ref: "User" },
    decidedAt: Date,
  },
  { timestamps: true, toJSON }
);

export const Approval = model("Approval", schema);
