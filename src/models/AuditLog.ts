import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

const schema = new Schema(
  {
    group: { type: Schema.Types.ObjectId, ref: "Group", index: true }, // which group owns this
    actor: { type: Schema.Types.ObjectId, ref: "User", default: null },
    actorName: { type: String, required: true },
    action: { type: String, required: true },
    target: { type: String, default: "" },
    status: { type: String, enum: ["Success", "Failed"], default: "Success" },
    ip: String,
  },
  { timestamps: { createdAt: true, updatedAt: false }, toJSON }
);

export const AuditLog = model("AuditLog", schema);
