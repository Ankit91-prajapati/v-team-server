// "Views": the exact JSON shapes the frontend pages render.
// Controllers load data with the models, then call these functions to shape the reply.
import { fmtDateTime, fmtLongDate, fmtShortDate, fmtTime, fmtWhen, timeAgo } from "../utils/dates";

export const messageView = (m) => ({
  id: String(m._id),
  user: m.authorName,
  text: m.text,
  time: fmtTime(m.createdAt),
  channel: m.channel,
  createdAt: m.createdAt,
});

export const taskView = (t) => ({
  id: String(t._id),
  title: t.title,
  project: t.project?.name ?? "",
  projectId: t.project ? String(t.project._id ?? t.project) : null,
  priority: t.priority,
  date: t.dueDate ? fmtShortDate(t.dueDate) : "",
  dueDate: t.dueDate,
  status: t.status,
  description: t.description,
  completedAt: t.completedAt ?? null,
  externalUrl: t.external?.url || null,
  externalKey: t.external?.key || null,
  createdBy: t.createdBy ? String(t.createdBy._id ?? t.createdBy) : null,
  assignee: t.assignee ? { id: String(t.assignee._id ?? t.assignee), name: t.assignee.name } : null,
});

export const meetingView = (m) => ({
  id: String(m._id),
  title: m.title,
  time: fmtWhen(m.startsAt),
  people: m.attendees.length,
  startsAt: m.startsAt,
  durationMins: m.durationMins,
  location: m.location,
  notes: m.notes,
  attendees: m.attendees.map((a) => ({ id: String(a._id ?? a), name: a.name })),
});

export const docView = (d) => ({
  id: String(d._id),
  title: d.title,
  type: d.type,
  updated: fmtLongDate(d.updatedAt),
  content: d.content,
  tags: d.tags,
  updatedAt: d.updatedAt,
});

export const approvalView = (a) => ({
  id: String(a._id),
  title: a.title,
  agent: a.agent,
  details: a.details,
  status: a.status,
  time: fmtDateTime(a.createdAt),
});

export const auditView = (l) => ({
  id: String(l._id),
  actor: l.actorName,
  action: l.action,
  target: l.target,
  time: fmtDateTime(l.createdAt),
  status: l.status,
  ip: l.ip,
});

export const notificationView = (n) => ({
  id: String(n._id),
  title: n.title,
  text: n.text,
  link: n.link,
  read: n.read,
  time: timeAgo(n.createdAt),
});


export const searchView = (type, title, item) => ({
  id: String(item._id),
  title,
  type,
  updated: fmtLongDate(item.updatedAt),
});

// A project with its LIVE progress (calculated from tickets, see services/progress.ts).
export const projectView = (p, stats) => ({
  ...p.toJSON(),
  group: p.group?._id ? { id: String(p.group._id), name: p.group.name } : p.group ? { id: String(p.group), name: p.team } : null,
  progress: stats.progress,
  taskStats: { todo: stats.todo, in_progress: stats.in_progress, done: stats.done, total: stats.total, overdue: stats.overdue },
});

// A connection as the UI sees it. The secret itself is never included - only a "••••1234" hint.
export const connectionView = (c) => ({
  id: String(c._id),
  provider: c.provider,
  name: c.name,
  team: c.team,
  groupId: String(c.group?._id ?? c.group ?? ""),
  groupName: c.group?.name ?? c.team ?? "",
  config: c.config ?? {},
  secretHint: c.secretHint,
  projects: (c.projects ?? []).map((p) => ({ id: String(p._id ?? p), name: p.name ?? "" })),
  notifyEvents: c.notifyEvents,
  status: c.status,
  statusMessage: c.statusMessage,
  account: c.account,
  lastCheckedAt: c.lastCheckedAt,
  lastSyncAt: c.lastSyncAt,
});

// One daily check-in (the "stand-up" a person fills once a day).
export const checkInView = (c:any) => ({
  id: String(c._id),
  user: c.user ? { id: String(c.user._id ?? c.user), name: c.user.name ?? "", role: c.user.role ?? "member", jobTitle: c.user.jobTitle ?? "" } : null,
  day: c.day,
  yesterday: c.yesterday,
  today: c.today,
  blockers: c.blockers,
  status: c.status,
  hoursAvailable: c.hoursAvailable,
  updatedAt: c.updatedAt,
  ago: timeAgo(c.updatedAt),
});
