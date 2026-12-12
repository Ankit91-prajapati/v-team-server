import { Approval } from "../models/Approval";
import { AuditLog } from "../models/AuditLog";
import { Doc } from "../models/Doc";
import { Meeting } from "../models/Meeting";
import { Message } from "../models/Message";
import { Project } from "../models/Project";
import { Task } from "../models/Task";
import { User } from "../models/User";
import { Group } from "../models/Group";
import { asyncHandler, escapeRegex } from "../utils/helpers";
import { isAdmin, scope } from "../utils/scope";
import { auditView } from "../views";

// [{ _id: "admin", n: 1 }, ...]  ->  { admin: 1, ... }
const toMap = (rows) => Object.fromEntries(rows.map((row) => [row._id, row.n]));

// Admin console: totals, breakdowns and the latest activity.
// System admin: whole system. Group head: their own group only.
export const overview = asyncHandler(async (req, res) => {
  const s = scope(req);
  const [groups, users, disabledUsers, usersByRole, projects, tasks, tasksByStatus, meetings, docs, messages, pendingApprovals, recent] = await Promise.all([
    isAdmin(req.user) ? Group.countDocuments() : 1,
    User.countDocuments(s),
    User.countDocuments({ ...s, status: "disabled" }),
    User.aggregate([{ $match: s }, { $group: { _id: "$role", n: { $sum: 1 } } }]),
    Project.countDocuments(s),
    Task.countDocuments(s),
    Task.aggregate([{ $match: s }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
    Meeting.countDocuments(s),
    Doc.countDocuments(s),
    Message.countDocuments(s),
    Approval.countDocuments({ ...s, status: "pending" }),
    AuditLog.find(s).sort({ createdAt: -1 }).limit(10),
  ]);

  res.json({
    totals: { groups, users, disabledUsers, projects, tasks, meetings, docs, messages, pendingApprovals },
    usersByRole: toMap(usersByRole),
    tasksByStatus: toMap(tasksByStatus),
    recentActivity: recent.map(auditView),
  });
});

// GET /audit-logs?page=1&limit=50&actor=sarah&action=created&status=Failed
// Replies with an array; the total count is in the X-Total-Count header.
export const auditLogs = asyncHandler(async (req, res) => {
  const page = Math.max(Number(req.query.page) || 1, 1);
  const limit = Math.min(Number(req.query.limit) || 50, 200);

  const filter: any = scope(req); // a group head reads only their own group's trail
  if (req.query.actor) filter.actorName = new RegExp(escapeRegex(String(req.query.actor).slice(0, 80)), "i");
  if (req.query.action) filter.action = new RegExp(escapeRegex(String(req.query.action).slice(0, 80)), "i");
  if (req.query.status) filter.status = String(req.query.status);

  const [rows, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    AuditLog.countDocuments(filter),
  ]);
  res.setHeader("X-Total-Count", String(total));
  res.json(rows.map(auditView));
});
