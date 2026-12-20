import { Channel } from "../models/Channel";
import { Message } from "../models/Message";
import { audit } from "../services/audit";
import { broadcast } from "../services/socket";
import { ApiError, asyncHandler, found, pick } from "../utils/helpers";
import { groupForCreate, scope, scopeOne } from "../utils/scope";
import { messageView } from "../views";

// ---- Messages ----

// GET /messages?channel=general&limit=100&before=<date>  (oldest first)
export const listMessages = asyncHandler(async (req, res) => {
  const filter: any = { ...scope(req), channel: String(req.query.channel ?? "general").toLowerCase() };
  if (req.query.before) filter.createdAt = { $lt: new Date(String(req.query.before)) };
  const limit = Math.min(Number(req.query.limit) || 100, 200);

  const rows = await Message.find(filter).sort({ createdAt: -1 }).limit(limit);
  res.json(rows.reverse().map(messageView));
});

export const sendMessage = asyncHandler(async (req, res) => {
  const text = String(req.body.text ?? "").trim();
  const channel = String(req.body.channel ?? "general").toLowerCase();
  if (!text) throw new ApiError(400, "Message text is required");
  const group = await groupForCreate(req);
  if (!(await Channel.exists({ group, name: channel }))) throw new ApiError(404, "Channel not found");

  const message = messageView(await Message.create({ group, channel, text, user: req.user._id, authorName: req.user.name }));
  broadcast({ type: "chat", message }, String(req.user._id), group); // show it live to this group only
  res.status(201).json(message);
});

export const deleteMessage = asyncHandler(async (req, res) => {
  const message = found(await Message.findOne({ _id: req.params.id, ...scopeOne(req) }), "Message");
  const isOwner = String(message.user) === String(req.user._id);
  if (!isOwner && !["admin", "head", "dept_head"].includes(req.user.role)) throw new ApiError(403, "You can only delete your own messages");
  await message.deleteOne();
  audit(req, "Deleted message", message.channel);
  res.status(204).end();
});

// ---- Channels ----

export const listChannels = asyncHandler(async (req, res) => {
  res.json(await Channel.find(scope(req)).populate("group", "name").sort({ createdAt: 1 }));
});

export const createChannel = asyncHandler(async (req, res) => {
  const channel = await Channel.create({ ...pick(req.body, ["name", "topic"]), group: await groupForCreate(req) });
  audit(req, "Created channel", channel.name);
  res.status(201).json(channel);
});

export const deleteChannel = asyncHandler(async (req, res) => {
  const channel = found(await Channel.findOne({ _id: req.params.id, ...scopeOne(req) }), "Channel");
  if (channel.name === "general") throw new ApiError(400, "The general channel cannot be deleted");
  await Message.deleteMany({ group: channel.group, channel: channel.name });
  await channel.deleteOne();
  audit(req, "Deleted channel", channel.name);
  res.status(204).end();
});
