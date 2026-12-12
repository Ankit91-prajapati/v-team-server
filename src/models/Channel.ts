import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

const schema = new Schema(
  {
    group: { type: Schema.Types.ObjectId, ref: "Group", required: true },
    name: { type: String, required: true, lowercase: true, trim: true, match: /^[a-z0-9-]{2,30}$/ },
    topic: { type: String, maxlength: 200, default: "" },
  },
  { timestamps: true, toJSON }
);

// A channel name is unique inside one group ("general" exists in every group).
schema.index({ group: 1, name: 1 }, { unique: true });

export const Channel = model("Channel", schema);
