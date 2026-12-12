import { checkOwner } from "../middleware/auth";
import { Project } from "../models/Project";
import { Task } from "../models/Task";
import { User } from "../models/User";
import { audit } from "../services/audit";
import { notify } from "../services/notify";
import { emitEvent } from "../services/events";
import { syncProjects } from "../services/progress";
import { taskView } from "../views";
import { ApiError, asyncHandler, found, pick } from "../utils/helpers";
import { groupForCreate, scope, scopeOne } from "../utils/scope";

const STATUSES = ["todo", "in_progress", "done"];
const FIELDS = ["title", "description", "project", "assignee", "status", "priority", "dueDate"];
// Empty strings from forms ("no project", "unassigned") must become null, or MongoDB throws a CastError (500).
const REFERENCE_FIELDS = ["project", "assignee", "dueDate"];
function cleanBody(body) {
  const data = pick(body, FIELDS);
  for (const field of REFERENCE_FIELDS) if (data[field] === "") data[field] = null;
  if (data.status !== undefined && !STATUSES.includes(data.status)) throw new ApiError(400, `status must be one of: ${STATUSES.join(", ")}`);
  return data;
}

// Keeps completedAt / completedBy in step with the status, so we always know who closed a ticket and when.
function trackCompletion(task, user, previousStatus) {
  if (task.status === "done" && previousStatus !== "done") {
    task.completedAt = new Date();
    task.completedBy = user._id;
  } else if (task.status !== "done") {
    task.completedAt = null;
    task.completedBy = null;
  }
}

// When somebody else closes a ticket, tell the person who created it.
async function notifyCompletion(req, task, previousStatus) {
  const creator = String(task.createdBy ?? "");
  if (task.status === "done" && previousStatus !== "done" && creator && creator !== String(req.user._id)) {
    await notify([creator], "Ticket completed", `${req.user.name} marked "${task.title}" as done.`, "/dashboard/tasks");
  }
}

// Tells the team's Slack / Teams / webhook connections that a ticket was completed.
function announceCompletion(req, task, previousStatus) {
  if (task.status === "done" && previousStatus !== "done") {
    const where = task.project?.name ? ` in ${task.project.name}` : "";
    emitEvent({
      type: "ticket.completed",
      text: `✅ ${req.user.name} completed "${task.title}"${where}`,
      group: task.group,
      projectId: task.project?._id ?? task.project,
      data: { ticket: task.title, project: task.project?.name ?? null, completedBy: req.user.name },
    });
  }
}

const populate = [
  { path: "project", select: "name" },
  { path: "assignee", select: "name" },
];

// Builds the database filter from ?project=&status=&assignee=&mine=true
function filterFrom(req) {
  const { project, status, assignee, mine } = req.query;
  const filter: any = scope(req); // this group only
  if (project) filter.project = String(project);
  if (status) filter.status = String(status);
  if (assignee) filter.assignee = String(assignee);
  if (mine === "true") filter.assignee = req.user._id;
  return filter;
}

// Tells the assignee about a newly assigned task (but not if they assigned it to themselves).
async function notifyAssignee(req, task, previousAssignee = "") {
  const assignee = String(task.assignee ?? "");
  if (assignee && assignee !== previousAssignee && assignee !== String(req.user._id)) {
    await notify([assignee], "Task assigned", `${req.user.name} assigned you "${task.title}".`, "/dashboard/tasks");
  }
}

// Finds a task and checks that the current user is allowed to change it.
async function findEditable(req) {
  const task = found(await Task.findOne({ _id: req.params.id, ...scopeOne(req) }), "Task");
  checkOwner(req.user, task.createdBy, task.assignee);
  return task;
}

// A ticket belongs to the group of its project, and can only be given to people in that same group.
async function resolveGroup(req, data, current?) {
  let groupId = current?.group;
  if (data.project) {
    const project = found(await Project.findOne({ _id: data.project, ...scopeOne(req) }).select("group"), "Project");
    if (current && String(project.group) !== String(current.group)) throw new ApiError(400, "A ticket cannot move to another group's project");
    groupId = project.group;
  }
  if (!groupId) groupId = await groupForCreate(req);
  if (data.assignee && !(await User.exists({ _id: data.assignee, group: groupId, status: "active" }))) {
    throw new ApiError(400, "The assignee must be an active member of the same group");
  }
  return groupId;
}

// Kanban board: [{ title: "To do", status: "todo", items: [...] }, ...]
export const board = asyncHandler(async (req, res) => {
  const filter = filterFrom(req);
  delete filter.status;
  const tasks = await Task.find(filter).sort({ dueDate: 1, createdAt: -1 }).populate(populate);
  const columns = [
    { status: "todo", title: "To do" },
    { status: "in_progress", title: "In progress" },
    { status: "done", title: "Done" },
  ];
  res.json(columns.map((col) => ({ ...col, items: tasks.filter((t) => t.status === col.status).map(taskView) })));
});

export const list = asyncHandler(async (req, res) => {
  const tasks = await Task.find(filterFrom(req)).sort({ createdAt: -1 }).limit(500).populate(populate);
  res.json(tasks.map(taskView));
});

export const show = asyncHandler(async (req, res) => {
  res.json(taskView(found(await Task.findOne({ _id: req.params.id, ...scopeOne(req) }).populate(populate), "Task")));
});

export const create = asyncHandler(async (req, res) => {
  const data = cleanBody(req.body);
  const group = await resolveGroup(req, data);
  const task = new Task({ ...data, group, createdBy: req.user._id });
  trackCompletion(task, req.user, "todo");
  await task.save();
  await syncProjects(task.project);
  audit(req, "Created task", task.title, "Success", task.group);
  await notifyAssignee(req, task);
  await task.populate(populate);
  res.status(201).json(taskView(task));
});

export const update = asyncHandler(async (req, res) => {
  const task = await findEditable(req);
  const previousAssignee = String(task.assignee ?? "");
  const previousProject = task.project;
  const previousStatus = task.status;
  const data = cleanBody(req.body);
  await resolveGroup(req, data, task);
  Object.assign(task, data);
  trackCompletion(task, req.user, previousStatus);
  await task.save();
  await syncProjects(previousProject, task.project); // a ticket moved between projects changes both percentages
  audit(req, "Updated task", task.title);
  await notifyAssignee(req, task, previousAssignee);
  await notifyCompletion(req, task, previousStatus);
  await task.populate(populate);
  announceCompletion(req, task, previousStatus);
  res.json(taskView(task));
});

// Called when a card is dragged to another kanban column.
export const updateStatus = asyncHandler(async (req, res) => {
  const task = await findEditable(req);
  if (!STATUSES.includes(req.body.status)) throw new ApiError(400, `status must be one of: ${STATUSES.join(", ")}`);
  const previousStatus = task.status;
  task.status = req.body.status;
  trackCompletion(task, req.user, previousStatus);
  await task.save();
  await syncProjects(task.project); // <- this line is what makes the project percentage move
  audit(req, task.status === "done" ? "Completed task" : `Moved task to ${task.status}`, task.title);
  await notifyCompletion(req, task, previousStatus);
  await task.populate(populate);
  announceCompletion(req, task, previousStatus);
  res.json(taskView(task));
});

export const remove = asyncHandler(async (req, res) => {
  const task = await findEditable(req);
  await task.deleteOne();
  await syncProjects(task.project);
  audit(req, "Deleted task", task.title);
  res.status(204).end();
});
