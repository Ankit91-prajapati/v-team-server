// Project progress is NEVER typed in by hand. It is calculated from the project's tickets (tasks):
//
//   progress % = tickets marked "done" / all tickets of the project x 100
//
// Every time a ticket is created, edited, moved, re-assigned to another project or deleted,
// `syncProject` re-calculates the number and saves it. When the last open ticket is closed
// the project is automatically marked "Completed" (and re-opened if a new ticket appears).
import { Project } from "../models/Project";
import { Task } from "../models/Task";
import { emitEvent } from "./events";
import { notify } from "./notify";

export type ProjectStats = {
  todo: number;
  in_progress: number;
  done: number;
  total: number;
  overdue: number; // open tickets whose due date has passed
  progress: number; // 0-100
};

export const emptyStats = (): ProjectStats => ({ todo: 0, in_progress: 0, done: 0, total: 0, overdue: 0, progress: 0 });

export const percent = (done: number, total: number) => (total ? Math.round((done / total) * 100) : 0);

// Ticket counts for the given projects (or for every project when no ids are passed), in ONE query.
export async function taskStatsFor(projectIds?: unknown[]) {
  const now = new Date();
  const rows = await Task.aggregate([
    { $match: { project: projectIds ? { $in: projectIds } : { $ne: null } } },
    {
      $group: {
        _id: { project: "$project", status: "$status" },
        n: { $sum: 1 },
        overdue: { $sum: { $cond: [{ $and: [{ $ne: ["$status", "done"] }, { $gt: ["$dueDate", null] }, { $lt: ["$dueDate", now] }] }, 1, 0] } },
      },
    },
  ]);

  const stats = new Map<string, ProjectStats>();
  for (const row of rows) {
    const key = String(row._id.project);
    const s = stats.get(key) ?? emptyStats();
    if (row._id.status in s) s[row._id.status] += row.n;
    s.total += row.n;
    s.overdue += row.overdue;
    stats.set(key, s);
  }
  for (const s of stats.values()) s.progress = percent(s.done, s.total);
  return stats;
}

// Re-calculates one project's progress + status and saves it. Safe to call with an empty id.
export async function syncProject(projectId) {
  if (!projectId) return null;
  const project = await Project.findById(projectId);
  if (!project) return null;

  const stats = (await taskStatsFor([project._id])).get(String(project._id)) ?? emptyStats();
  const allDone = stats.total > 0 && stats.done === stats.total;
  let justCompleted = false;

  project.progress = stats.progress;
  if (allDone && project.status !== "Completed") {
    project.status = "Completed";
    justCompleted = true;
  } else if (!allDone && project.status === "Completed") {
    project.status = "On track"; // a new / re-opened ticket brings the project back to life
  }
  await project.save();

  if (justCompleted && project.owner) {
    await notify([project.owner], "Project completed", `${project.name} reached 100% - every ticket is done.`, "/dashboard/projects");
  }
  if (justCompleted) emitEvent({ type: "project.completed", text: `🎉 ${project.name} is complete - all ${stats.total} tickets are done.`, group: project.group, projectId: project._id, data: { project: project.name, tickets: stats.total } });
  return { project, stats };
}

// Several projects at once (e.g. the old and the new project of a moved ticket).
export async function syncProjects(...ids: unknown[]) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  for (const id of unique) await syncProject(id);
}

// Heals old data on start-up (projects that still carry a hand-typed percentage).
export async function syncAllProjects() {
  const projects = await Project.find().select("_id");
  for (const p of projects) await syncProject(p._id);
}
