import { checkOwner } from "../middleware/auth";
import { Meeting } from "../models/Meeting";
import { audit } from "../services/audit";
import { notify } from "../services/notify";
import { User } from "../models/User";
import { fmtWhen } from "../utils/dates";
import { groupForCreate, scope, scopeOne } from "../utils/scope";
import { asyncHandler, found, pick } from "../utils/helpers";
import { meetingView } from "../views";

const FIELDS = ["title", "startsAt", "durationMins", "attendees", "location", "notes"];
const populate = { path: "attendees", select: "name" }; // so the reply contains attendee names

// Only people of the meeting's own group can be invited.
const groupAttendees = async (ids, group) => (Array.isArray(ids) && ids.length ? (await User.find({ _id: { $in: ids.map(String) }, group, status: "active" }).select("_id")).map((u) => u._id) : []);

// GET /meetings?scope=upcoming|past|all
export const list = asyncHandler(async (req, res) => {
  const scopeName = String(req.query.scope ?? "upcoming");
  const cutoff = new Date(Date.now() - 2 * 60 * 60 * 1000); // meetings that started <2h ago still count as "upcoming"
  const when = scopeName === "all" ? {} : scopeName === "past" ? { startsAt: { $lt: cutoff } } : { startsAt: { $gte: cutoff } };
  const filter = { ...scope(req), ...when };
  const meetings = await Meeting.find(filter).sort({ startsAt: scopeName === "past" ? -1 : 1 }).limit(200);
  res.json(meetings.map(meetingView));
});

export const show = asyncHandler(async (req, res) => {
  const meeting = found(await Meeting.findOne({ _id: req.params.id, ...scopeOne(req) }).populate(populate), "Meeting");
  res.json(meetingView(meeting));
});

export const create = asyncHandler(async (req, res) => {
  const group = await groupForCreate(req);
  const meeting = await Meeting.create({ ...pick(req.body, FIELDS), attendees: await groupAttendees(req.body.attendees, group), group, createdBy: req.user._id });
  audit(req, "Scheduled meeting", meeting.title, "Success", group);

  const invited = meeting.attendees.filter((id) => String(id) !== String(req.user._id));
  await notify(invited, "Meeting invite", `${req.user.name} invited you to "${meeting.title}" (${fmtWhen(meeting.startsAt)}).`, "/dashboard/meetings");
  await meeting.populate(populate);
  res.status(201).json(meetingView(meeting));
});

export const update = asyncHandler(async (req, res) => {
  const meeting = found(await Meeting.findOne({ _id: req.params.id, ...scopeOne(req) }), "Meeting");
  checkOwner(req.user, meeting.createdBy);
  const data = pick(req.body, FIELDS);
  if (data.attendees) data.attendees = await groupAttendees(data.attendees, meeting.group);
  Object.assign(meeting, data);
  await meeting.save();
  audit(req, "Updated meeting", meeting.title);
  await meeting.populate(populate);
  res.json(meetingView(meeting));
});

export const remove = asyncHandler(async (req, res) => {
  const meeting = found(await Meeting.findOne({ _id: req.params.id, ...scopeOne(req) }), "Meeting");
  checkOwner(req.user, meeting.createdBy);
  await meeting.deleteOne();
  audit(req, "Deleted meeting", meeting.title);
  res.status(204).end();
});
