import { Approval } from "../models/Approval";
import { AuditLog } from "../models/AuditLog";
import { Project } from "../models/Project";
import { Task } from "../models/Task";
import { User } from "../models/User";
import { emptyStats, percent, taskStatsFor } from "../services/progress";
import { fmtLongDate } from "../utils/dates";
import { asyncHandler } from "../utils/helpers";
import { scope } from "../utils/scope";

// One call that feeds the whole Home page: KPI cards, project health, deadlines, activity.
export const getDashboard = asyncHandler(async (req, res) => {
  const now = new Date();
  const s = scope(req); // group head / member: their group only. System admin: every group (or ?group=)
  const [byStatus, tasksInProgress, members, projects, tasks, recent, pendingApprovals] = await Promise.all([
    Project.aggregate([{ $match: s }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
    Task.countDocuments({ ...s, status: "in_progress" }),
    User.countDocuments({ ...s, status: "active", role: { $ne: "admin" } }),
    Project.find({ ...s, status: { $ne: "Completed" }, dueDate: { $gte: now } }).sort({ dueDate: 1 }).limit(5),
    Task.find({ ...s, status: { $ne: "done" }, dueDate: { $gte: now } }).sort({ dueDate: 1 }).limit(5),
    AuditLog.find(s).sort({ createdAt: -1 }).limit(8),
    Approval.countDocuments({ ...s, status: "pending" }),
  ]);

  // Live delivery progress for every project, calculated from tickets.
  const allProjects = await Project.find(s).sort({ createdAt: 1 });
  const stats = await taskStatsFor(allProjects.map((p) => p._id));
  const projectProgress = allProjects.map((p) => {
    const s = stats.get(String(p._id)) ?? emptyStats();
    return { id: String(p._id), name: p.name, team: p.team, status: p.status, color: p.color, progress: s.progress, done: s.done, total: s.total, overdue: s.overdue };
  });
  const totals = projectProgress.reduce((a, p) => ({ done: a.done + p.done, total: a.total + p.total, overdue: a.overdue + p.overdue }), { done: 0, total: 0, overdue: 0 });

  const count = (status) => byStatus.find((row) => row._id === status)?.n ?? 0;
  const onTrack = count("On track");
  const atRisk = count("At risk");
  const blocked = count("Blocked");
  const completed = count("Completed");
  const total = onTrack + atRisk + blocked + completed;

  // Merge project and task deadlines, soonest first, keep 5.
  const dueSoon = (date) => (date.getTime() - now.getTime() < 7 * 86_400_000 ? "High" : "Medium");
  const deadlines = [
    ...projects.map((p) => ({ title: p.name, date: p.dueDate!, priority: dueSoon(p.dueDate!) })),
    ...tasks.map((t) => ({ title: t.title, date: t.dueDate!, priority: t.priority })),
  ]
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .slice(0, 5)
    .map((d) => ({ title: d.title, date: fmtLongDate(d.date), priority: d.priority }));

  res.json({
    stats: [
      { label: "Active projects", value: total - completed },
      { label: "Tasks in progress", value: tasksInProgress },
      { label: "At risk", value: atRisk },
      { label: "Team members", value: members },
    ],
    projectHealth: { onTrack, atRisk, blocked, completed, total, percent: total ? Math.round((onTrack / total) * 100) : 0 },
    delivery: { percent: percent(totals.done, totals.total), done: totals.done, total: totals.total, overdue: totals.overdue },
    projectProgress,
    deadlines,
    pendingApprovals,
    activity: recent.map((log) => `${log.actorName} ${log.action.toLowerCase()}${log.target ? ` ${log.target}` : ""}`),
  });
});
