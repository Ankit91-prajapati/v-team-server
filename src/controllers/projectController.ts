import { checkOwner } from "../middleware/auth";
import { Group } from "../models/Group";
import { Project } from "../models/Project";
import { Task } from "../models/Task";
import { audit } from "../services/audit";
import { emptyStats, taskStatsFor } from "../services/progress";
import { projectView } from "../views";
import { ApiError, asyncHandler, escapeRegex, found, pick } from "../utils/helpers";
import { groupForCreate, scope, scopeOne } from "../utils/scope";

// NOTE: "progress" is deliberately NOT editable. It is calculated from the project's tickets.
const FIELDS = ["name", "color", "status", "description", "dueDate"];

// GET /projects?status=At risk&q=mobile
export const list = asyncHandler(async (req, res) => {
  const filter: any = scope(req); // only this group's projects (system admin: all, or ?group=)
  if (req.query.status) filter.status = String(req.query.status);
  if (req.query.q) filter.name = new RegExp(escapeRegex(String(req.query.q).slice(0, 100)), "i");
  const projects = await Project.find(filter).populate("group", "name").sort({ createdAt: 1 });
  const stats = await taskStatsFor(projects.map((p) => p._id)); // one query for all projects
  res.json(projects.map((p) => projectView(p, stats.get(String(p._id)) ?? emptyStats())));
});

// One project plus how many of its tickets are todo / in_progress / done, and the live percentage.
export const show = asyncHandler(async (req, res) => {
  const project = found(await Project.findOne({ _id: req.params.id, ...scopeOne(req) }).populate("group", "name"), "Project");
  const stats = (await taskStatsFor([project._id])).get(String(project._id)) ?? emptyStats();
  res.json(projectView(project, stats));
});

export const create = asyncHandler(async (req, res) => {
  const groupId = await groupForCreate(req); // the head's own group (system admin names one)
  const group = found(await Group.findById(groupId), "Group");
  const project = await Project.create({ ...pick(req.body, FIELDS), group: groupId, team: group.name, owner: req.user._id });
  await project.populate("group", "name");
  audit(req, "Created project", project.name, "Success", groupId);
  res.status(201).json(projectView(project, emptyStats()));
});

export const update = asyncHandler(async (req, res) => {
  const project = found(await Project.findOne({ _id: req.params.id, ...scopeOne(req) }), "Project");
  checkOwner(req.user, project.owner);
  const data = pick(req.body, FIELDS);
  const stats = (await taskStatsFor([project._id])).get(String(project._id)) ?? emptyStats();
  // A project can only be "Completed" when every ticket is done (that status is automatic).
  if (data.status === "Completed" && (stats.total === 0 || stats.done < stats.total)) {
    throw new ApiError(400, stats.total === 0 ? "Add tickets first - a project completes when all its tickets are done" : `${stats.total - stats.done} ticket(s) are still open`);
  }
  // Moving a "Completed" project back to an active state is allowed only if it has open tickets.
  Object.assign(project, data);
  await project.save();
  await project.populate("group", "name");
  audit(req, "Updated project", project.name, "Success", project.group?._id);
  res.json(projectView(project, stats));
});

export const remove = asyncHandler(async (req, res) => {
  const project = found(await Project.findOne({ _id: req.params.id, ...scopeOne(req) }), "Project");
  checkOwner(req.user, project.owner);
  await Task.deleteMany({ project: project._id }); // a project's tasks go with it
  await project.deleteOne();
  audit(req, "Deleted project", project.name, "Success", project.group);
  res.status(204).end();
});
