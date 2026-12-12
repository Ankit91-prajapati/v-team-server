import { model, Schema } from "mongoose";
import { toJSON } from "./toJSON";

// One connection = one account on one platform, owned by one team.
// A workspace can have MANY of them for the same provider (e.g. three different GitHub organisations).
const schema = new Schema(
  {
    group: { type: Schema.Types.ObjectId, ref: "Group", index: true }, // which group owns this
    provider: { type: String, required: true, index: true }, // "github", "slack", ... (see services/providers.ts)
    name: { type: String, required: true, trim: true, maxlength: 80 }, // "Payments - GitHub"
    team: { type: String, trim: true, maxlength: 60, default: "" }, // which team uses it
    config: { type: Schema.Types.Mixed, default: {} }, // non-secret settings: owner, repo, site URL...
    secret: { type: String, select: false, default: "" }, // ENCRYPTED token / webhook URL (never sent to the UI)
    secretHint: { type: String, default: "" }, // "••••1234"
    projects: [{ type: Schema.Types.ObjectId, ref: "Project" }], // empty = whole workspace
    notifyEvents: { type: Boolean, default: true }, // post "ticket completed" etc. to Slack / Teams / webhooks
    status: { type: String, enum: ["connected", "error"], default: "connected" },
    statusMessage: { type: String, default: "" },
    account: { type: String, default: "" }, // who the token belongs to, as reported by the platform
    lastCheckedAt: { type: Date, default: null },
    lastSyncAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, toJSON }
);

export const Connection = model("Connection", schema);
