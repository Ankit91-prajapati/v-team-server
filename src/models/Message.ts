import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

const schema = new Schema(
  {
    group: { type: Schema.Types.ObjectId, ref: "Group", index: true },
    channel: { type: String, default: "general", index: true },
    user: { type: Schema.Types.ObjectId, ref: "User", default: null }, // null for bot/system messages
    authorName: { type: String, required: true },
    text: { type: String, required: true, maxlength: 4000 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, toJSON }
);

export const Message = model("Message", schema);
