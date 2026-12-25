// Project RISK, explained in plain numbers. No magic, no AI: every point added to the score has a reason
// that is shown to the person. The score goes from 0 (safe) to 100 (in trouble).
//
//   level:  0-24 low   |   25-49 medium   |   50+ high
import { Project } from "../models/Project";
import { Task } from "../models/Task";
import { CheckIn } from "../models/CheckIn";
import { emptyStats, taskStatsFor } from "./progress";
import { dayKey } from "../utils/dates";

const DAY = 24 * 60 * 60 * 1000;

export type RiskInput = {
  status: string; // the project's own status: On track / At risk / Blocked / Completed
  createdAt: Date;
  dueDate: Date | null;
  progress: number; // 0-100, done tickets / all tickets
  total: number; // all tickets
  open: number; // tickets not done
  overdue: number; // open tickets past their due date
  unassigned: number; // open tickets nobody owns
  peopleBlocked: number; // assignees who reported a blocker today
  peopleAway: number; // assignees who are away / on leave today
  now?: Date;
};

export type Risk = { score: number; level: "low" | "medium" | "high"; reasons: string[]; daysLeft: number | null; expectedProgress: number | null };

export function scoreProject(i: RiskInput): Risk {
  const now = i.now ?? new Date();
  const finished = i.status === "Completed" || (i.total > 0 && i.open === 0);
  const daysLeft = i.dueDate ? Math.ceil((i.dueDate.getTime() - now.getTime()) / DAY) : null;

  // If we know the start (created) and the end (due), how far along SHOULD the project be today? (a straight line)
  let expectedProgress: number | null = null;
  if (i.dueDate && i.dueDate.getTime() > i.createdAt.getTime()) {
    const spent = (now.getTime() - i.createdAt.getTime()) / (i.dueDate.getTime() - i.createdAt.getTime());
    expectedProgress = Math.round(Math.min(1, Math.max(0, spent)) * 100);
  }
  if (finished) return { score: 0, level: "low", reasons: ["All work is done"], daysLeft, expectedProgress };

  const found: [number, string][] = []; // [points, reason]
  const add = (points: number, reason: string) => points > 0 && found.push([points, reason]);

  // TIME
  if (daysLeft !== null && daysLeft < 0) add(50, `The due date passed ${-daysLeft} day${daysLeft === -1 ? "" : "s"} ago`);
  else if (daysLeft !== null) {
    if (expectedProgress !== null) {
      const behind = expectedProgress - i.progress;
      if (behind >= 30) add(25, `Behind schedule: about ${expectedProgress}% should be done, only ${i.progress}% is`);
      else if (behind >= 15) add(12, `Slightly behind schedule: about ${expectedProgress}% should be done, ${i.progress}% is`);
    }
    if (daysLeft <= 3 && i.progress < 80) add(15, `Due in ${daysLeft} day${daysLeft === 1 ? "" : "s"} but only ${i.progress}% is done`);
    if (i.total === 0 && daysLeft <= 14) add(10, "No tickets are planned yet, but the due date is close");
  }

  // WORK
  add(Math.min(25, i.overdue * 5), `${i.overdue} ticket${i.overdue === 1 ? " is" : "s are"} overdue`);
  add(Math.min(10, i.unassigned * 2), `${i.unassigned} open ticket${i.unassigned === 1 ? " has" : "s have"} nobody assigned`);

  // PEOPLE (from today's check-ins)
  add(Math.min(20, i.peopleBlocked * 10), `${i.peopleBlocked} teammate${i.peopleBlocked === 1 ? "" : "s"} reported a blocker today`);
  add(Math.min(10, i.peopleAway * 5), `${i.peopleAway} assigned teammate${i.peopleAway === 1 ? " is" : "s are"} away or on leave today`);

  // WHAT THE TEAM SAYS
  if (i.status === "Blocked") add(30, "The project is marked as Blocked");
  else if (i.status === "At risk") add(15, "The project is marked as At risk");

  const score = Math.min(100, found.reduce((sum, [points]) => sum + points, 0));
  const reasons = found.sort((a, b) => b[0] - a[0]).slice(0, 4).map(([, reason]) => reason);
  return { score, level: score >= 50 ? "high" : score >= 25 ? "medium" : "low", reasons: reasons.length ? reasons : ["No problems found"], daysLeft, expectedProgress };
}

// Loads what scoreProject needs from the database for every active project in `scope` (see utils/scope.ts).
export async function risksFor(scope: Record<string, any>) {
  const projects = await Project.find({ ...scope, status: { $ne: "Completed" } }).limit(60);
  if (!projects.length) return [];
  const ids = projects.map((p) => p._id);
  const [stats, owners, checkIns] = await Promise.all([
    taskStatsFor(ids),
    // open tickets per (project, assignee): tells us who is working on what, and how many tickets have no owner
    Task.aggregate([{ $match: { project: { $in: ids }, status: { $ne: "done" } } }, { $group: { _id: { project: "$project", assignee: "$assignee" }, n: { $sum: 1 } } }]),
    CheckIn.find({ ...scope, day: dayKey() }).select("user blockers status"),
  ]);
  const blocked = new Set(checkIns.filter((c) => c.blockers).map((c) => String(c.user)));
  const away = new Set(checkIns.filter((c) => c.status === "away" || c.status === "leave").map((c) => String(c.user)));

  return projects
    .map((p) => {
      const s = stats.get(String(p._id)) ?? emptyStats();
      const rows = owners.filter((o) => String(o._id.project) === String(p._id));
      const people = new Set(rows.filter((o) => o._id.assignee).map((o) => String(o._id.assignee)));
      const unassigned = rows.filter((o) => !o._id.assignee).reduce((n, o) => n + o.n, 0);
      const peopleBlocked = [...people].filter((id) => blocked.has(id)).length;
      const peopleAway = [...people].filter((id) => away.has(id)).length;
      const risk = scoreProject({ status: p.status, createdAt: p.createdAt, dueDate: p.dueDate, progress: s.progress, total: s.total, open: s.todo + s.in_progress, overdue: s.overdue, unassigned, peopleBlocked, peopleAway });
      return {
        id: String(p._id), name: p.name, team: p.team, status: p.status, dueDate: p.dueDate,
        daysLeft: risk.daysLeft, progress: s.progress, expectedProgress: risk.expectedProgress,
        openTickets: s.todo + s.in_progress, overdueTickets: s.overdue, unassignedTickets: unassigned, peopleBlocked,
        level: risk.level, score: risk.score, reasons: risk.reasons,
      };
    })
    .sort((a, b) => b.score - a.score);
}