import { Approval } from "../models/Approval";
import { AuditLog } from "../models/AuditLog";
import { Channel } from "../models/Channel";
import { Connection } from "../models/Connection";
import { Doc } from "../models/Doc";
import { invalidateUser } from "../middleware/auth";
import { Group } from "../models/Group";
import { Meeting } from "../models/Meeting";
import { Message } from "../models/Message";
import { Notification } from "../models/Notification";
import { Task } from "../models/Task";
import { Project } from "../models/Project";
import { User } from "../models/User";
import { audit } from "../services/audit";
import { ensureGeneralChannel } from "../services/bootstrap";
import { ApiError, asyncHandler, found, pick } from "../utils/helpers";
import { isAdmin } from "../utils/scope";

const groupView = (g, members = 0, projects = 0) => ({
  id: String(g._id),
  name: g.name,
  description: g.description,
  head: g.head?._id ? { id: String(g.head._id), name: g.head.name, email: g.head.email } : null,
  members,
  projects,
  createdAt: g.createdAt,
});

const counts = async (ids) => {
  const [users, projects] = await Promise.all([
    User.aggregate([{ $match: { group: { $in: ids } } }, { $group: { _id: "$group", n: { $sum: 1 } } }]),
    Project.aggregate([{ $match: { group: { $in: ids } } }, { $group: { _id: "$group", n: { $sum: 1 } } }]),
  ]);
  const byId = (rows): Map<string, number> => new Map(rows.map((r) => [String(r._id), r.n]));
  return { users: byId(users), projects: byId(projects) };
};

// GET /groups - the system admin sees every group; everyone else sees only their own.
export const list = asyncHandler(async (req, res) => {
  const filter = isAdmin(req.user) ? {} : req.user.group ? { _id: req.user.group } : { _id: null };
  const groups = await Group.find(filter).populate("head", "name email").sort({ name: 1 });
  const n = await counts(groups.map((g) => g._id));
  res.json(groups.map((g) => groupView(g, n.users.get(String(g._id)) ?? 0, n.projects.get(String(g._id)) ?? 0)));
});

// POST /groups  { name, description?, head?: { name, email, password, jobTitle? } }  (system admin only)
export const create = asyncHandler(async (req, res) => {
  const group = await Group.create({ ...pick(req.body, ["name", "description"]), createdBy: req.user._id });
  await ensureGeneralChannel(group._id);

  const h = req.body.head;
  if (h?.email) {
    try {
      const head = await User.create({ name: h.name, email: h.email, password: h.password, jobTitle: h.jobTitle || "Organization admin", role: "head", group: group._id });
      group.head = head._id;
      await group.save();
    } catch (err) {
      await group.deleteOne(); // do not leave a half-created group behind
      throw err;
    }
  }
  audit(req, "Created group", group.name, "Success", group._id);
  await group.populate("head", "name email");
  res.status(201).json(groupView(group));
});

// PATCH /groups/:id  { name?, description?, headId? }
// System admin: any group, and may change the head. A group head: only their own group's name/description.
export const update = asyncHandler(async (req, res) => {
  const group = found(await Group.findById(req.params.id), "Group");
  if (!isAdmin(req.user) && String(req.user.group) !== String(group._id)) throw new ApiError(403, "You can only edit your own group");
  if (!isAdmin(req.user) && req.body.headId !== undefined) throw new ApiError(403, "Only the system admin can change the group head");
  Object.assign(group, pick(req.body, ["name", "description"]));
  if (req.body.name && (await Group.exists({ _id: { $ne: group._id }, name: group.name }))) throw new ApiError(409, "A team with this name already exists");

  if (req.body.headId !== undefined) {
    const next = req.body.headId ? found(await User.findOne({ _id: req.body.headId, group: group._id }), "User in this group") : null;
    if (next && next.role === "admin") throw new ApiError(400, "The system admin cannot be a group head");
    if (group.head && String(group.head) !== String(next?._id)) await User.updateOne({ _id: group.head }, { role: "manager" }); // old head steps down
    if (next) await User.updateOne({ _id: next._id }, { role: "head" });
    invalidateUser(); // roles changed: drop cached users
    group.head = next?._id ?? null;
  }
  await group.save();
  if (req.body.name) await Project.updateMany({ group: group._id }, { team: group.name });
  audit(req, "Updated group", group.name, "Success", group._id);
  await group.populate("head", "name email");
  const n = await counts([group._id]);
  res.json(groupView(group, n.users.get(String(group._id)) ?? 0, n.projects.get(String(group._id)) ?? 0));
});

// DELETE /groups/:id  (system admin only)
// Deletes the group AND everything inside it: people, projects, tickets, meetings, docs, chat, integrations.
export const remove = asyncHandler(async (req, res) => {
  const group = found(await Group.findById(req.params.id), "Group");
  const g = group._id;
  const userIds = (await User.find({ group: g }).select("_id")).map((u) => u._id);
  await Promise.all([
    Task.deleteMany({ group: g }), Project.deleteMany({ group: g }), Meeting.deleteMany({ group: g }), Doc.deleteMany({ group: g }),
    Approval.deleteMany({ group: g }), Connection.deleteMany({ group: g }), Message.deleteMany({ group: g }), Channel.deleteMany({ group: g }),
    Notification.deleteMany({ user: { $in: userIds } }),
  ]);
  await User.deleteMany({ group: g, role: { $ne: "admin" } });
  invalidateUser();
  await group.deleteOne();
  audit(req, "Deleted group", `${group.name} (and everything in it)`);
  res.status(204).end();
});
