import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

const schema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    type: { type: String, enum: ["Project", "Docs", "Meeting"], default: "Docs" },
    content: { type: String, maxlength: 200_000, default: "" },
    tags: [{ type: String, trim: true, maxlength: 40 }],
    group: { type: Schema.Types.ObjectId, ref: "Group", index: true }, // which group owns this
    author: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, toJSON }
);

export const Doc = model("Doc", schema);
