import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

// A group is one independent team: its own head, members, projects, tickets, chat and integrations.
// People in a group can never see another group's data. Only the system admin sees all groups.
const schema = new Schema(
  {
    name: { type: String, required: true, unique: true, trim: true, maxlength: 60 },
    description: { type: String, trim: true, maxlength: 300, default: "" },
    head: { type: Schema.Types.ObjectId, ref: "User", default: null }, // the group head (group admin)
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true, toJSON }
);

export const Group = model("Group", schema);
