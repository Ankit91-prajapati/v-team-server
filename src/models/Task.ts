import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

const schema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, maxlength: 5000, default: "" },
    group: { type: Schema.Types.ObjectId, ref: "Group", index: true }, // which group owns this
    project: { type: Schema.Types.ObjectId, ref: "Project", default: null },
    assignee: { type: Schema.Types.ObjectId, ref: "User", default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
    status: { type: String, enum: ["todo", "in_progress", "done"], default: "todo" },
    priority: { type: String, enum: ["Low", "Medium", "High"], default: "Medium" },
    dueDate: { type: Date, default: null },
    // Filled automatically when the ticket moves to "done" (who closed it and when).
    completedAt: { type: Date, default: null },
    completedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    // Set when the ticket was imported from another platform (e.g. a GitHub issue).
    external: {
      provider: { type: String, default: "" },
      key: { type: String, default: "" }, // "acme/api#42"
      url: { type: String, default: "" },
    },
  },
  { timestamps: true, toJSON }
);

schema.index({ project: 1, status: 1 }); // progress is calculated from these two fields
schema.index({ "external.provider": 1, "external.key": 1 }); // imported issues are looked up by this

export const Task = model("Task", schema);
