import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

const schema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    team: { type: String, trim: true, maxlength: 60, default: "Product" },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    color: { type: String, maxlength: 40, default: "bg-emerald-400" },
    status: { type: String, enum: ["On track", "At risk", "Blocked", "Completed"], default: "On track" },
    description: { type: String, maxlength: 2000, default: "" },
    dueDate: { type: Date, default: null },
    group: { type: Schema.Types.ObjectId, ref: "Group", index: true }, // which group owns this
    owner: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, toJSON }
);

export const Project = model("Project", schema);
