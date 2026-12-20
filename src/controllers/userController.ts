import { invalidateUser } from "../middleware/auth";
import { Group } from "../models/Group";
import { User } from "../models/User";
import { audit } from "../services/audit";
import { ApiError, asyncHandler, found, pick } from "../utils/helpers";
import { groupForCreate, isAdmin, scope, scopeOne } from "../utils/scope";

// Roles an organization admin may hand out. Only the super admin can make an organization admin, and nobody can make a second super admin.
const HEAD_CAN_ASSIGN = ["dept_head", "manager", "member", "viewer"];
const ADMIN_CAN_ASSIGN = ["head", ...HEAD_CAN_ASSIGN];

// Directory: the system admin sees everyone (add ?group=<id> to narrow); everyone else sees their own group.
export const list = asyncHandler(async (req, res) => {
  const filter = isAdmin(req.user) || req.user.role === "head" ? scope(req) : { ...scope(req), status: "active" };
  res.json(await User.find(filter).populate("group", "name").sort({ createdAt: 1 }));
});

// ---- System admin and group heads only (see routes) ----
export const create = asyncHandler(async (req, res) => {
  const body = pick(req.body, ["name", "email", "password", "role", "jobTitle", "department"]);
  const role = body.role ?? "member";
  const allowed = isAdmin(req.user) ? ADMIN_CAN_ASSIGN : HEAD_CAN_ASSIGN;
  if (role === "admin") throw new ApiError(403, "There is only one system admin");
  if (!allowed.includes(role)) throw new ApiError(403, "You cannot give people that role");

  const groupId = await groupForCreate(req); // a head creates inside their own group only
  const group = found(await Group.findById(groupId), "Group");
  if (role === "head" && group.head) throw new ApiError(400, `${group.name} already has a head`);

  const user = await User.create({ ...body, role, group: groupId });
  if (role === "head") await Group.updateOne({ _id: groupId }, { head: user._id });
  audit(req, "Created user", `${user.email} (${role}) in ${group.name}`, "Success", groupId);
  res.status(201).json(user);
});

export const update = asyncHandler(async (req, res) => {
  const user = found(await User.findOne({ _id: req.params.id, ...scopeOne(req) }), "User"); // a head only reaches their own group
  const body = pick(req.body, ["name", "jobTitle", "department", "role", "status", "password"]);
  const actorIsAdmin = isAdmin(req.user);

  if (user.role === "admin") {
    if (body.role && body.role !== "admin") throw new ApiError(400, "The system admin role cannot be changed");
    if (body.status === "disabled") throw new ApiError(400, "The system admin cannot be disabled");
  } else if (!actorIsAdmin && user.role === "head") {
    throw new ApiError(403, "Only the system admin can change a group head");
  }
  if (String(user._id) === String(req.user._id)) {
    if (body.role && body.role !== user.role) throw new ApiError(400, "You cannot change your own role");
    if (body.status === "disabled") throw new ApiError(400, "You cannot disable your own account");
  }

  if (body.role && body.role !== user.role) {
    if (body.role === "admin") throw new ApiError(403, "There is only one system admin");
    if (!(actorIsAdmin ? ADMIN_CAN_ASSIGN : HEAD_CAN_ASSIGN).includes(body.role)) throw new ApiError(403, "You cannot give people that role");
    if (body.role === "head") {
      const group = found(await Group.findById(user.group), "Group");
      if (group.head && String(group.head) !== String(user._id)) throw new ApiError(400, `${group.name} already has a head. Change the current head first.`);
      await Group.updateOne({ _id: group._id }, { head: user._id });
    } else if (user.role === "head") {
      await Group.updateOne({ _id: user.group, head: user._id }, { head: null });
    }
  }

  Object.assign(user, body);
  await user.save();
  invalidateUser(user._id);
  audit(req, "Updated user", user.email, "Success", user.group);
  res.json(user);
});

export const remove = asyncHandler(async (req, res) => {
  if (req.params.id === String(req.user._id)) throw new ApiError(400, "You cannot delete your own account");
  const user = found(await User.findOne({ _id: req.params.id, ...scopeOne(req) }), "User");
  if (user.role === "admin") throw new ApiError(400, "The system admin cannot be deleted");
  if (user.role === "head" && !isAdmin(req.user)) throw new ApiError(403, "Only the system admin can remove a group head");
  if (user.role === "head") await Group.updateOne({ _id: user.group, head: user._id }, { head: null });
  await user.deleteOne();
  invalidateUser(user._id);
  audit(req, "Deleted user", user.email, "Success", user.group);
  res.status(204).end();
});
