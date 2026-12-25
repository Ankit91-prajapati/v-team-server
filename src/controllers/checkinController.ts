import { CheckIn } from "../models/CheckIn";
import { User } from "../models/User";
import { audit } from "../services/audit";
import { notify } from "../services/notify";
import { risksFor } from "../services/risk";
import { teamAvailability } from "../services/team";
import { cached, invalidate } from "../utils/cache";
import { dayKey } from "../utils/dates";
import { ApiError, asyncHandler, pick } from "../utils/helpers";
import { scope } from "../utils/scope";
import { checkInView } from "../views";

const FIELDS = ["yesterday", "today", "blockers", "status", "hoursAvailable"];
const whoPopulate = { path: "user", select: "name role jobTitle" };

// GET /checkins/today -> my check-in for today, or null if I have not done it yet
export const mine = asyncHandler(async (req, res) => {
  const c = await CheckIn.findOne({ user: req.user._id, day: dayKey() }).populate(whoPopulate);
  res.json(c ? checkInView(c) : null);
});

// PUT /checkins/today -> create today's check-in, or update it if I already did one
export const saveMine = asyncHandler(async (req, res) => {
  if (!req.user.group) throw new ApiError(403, "Join a group to check in.");
  const data: any = pick(req.body, FIELDS);
  data.hoursAvailable = Math.min(12, Math.max(0, Number(data.hoursAvailable ?? 8) || 0));

  const day = dayKey();
  const before = await CheckIn.findOne({ user: req.user._id, day }).select("blockers");
  const saved = await CheckIn.findOneAndUpdate(
    { user: req.user._id, day },
    { $set: { ...data, group: req.user.group } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
  ).populate(whoPopulate);

  // A NEW blocker is worth telling the leads about right away.
  const blockers = String(saved.blockers || "");
  if (blockers && blockers !== (before?.blockers ?? "")) {
    const leads = await User.find({ group: req.user.group, role: { $in: ["head", "dept_head", "manager"] }, status: "active", _id: { $ne: req.user._id } }).select("_id");
    await notify(leads.map((l) => l._id), "Blocker reported", `${req.user.name} is blocked: ${blockers.slice(0, 140)}`, "/dashboard/check-in");
  }
  await invalidate(`availability:{"group":"${req.user.group}"`);
  await invalidate(`risks:{"group":"${req.user.group}"`);
  audit(req, "Daily check-in", day, "Success", req.user.group);
  res.json(checkInView(saved));
});

// GET /checkins?days=1..7 -> the whole group's check-ins, newest first
export const list = asyncHandler(async (req, res) => {
  const days = Math.min(7, Math.max(1, Number(req.query.days) || 1));
  const from = dayKey(new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000));
  const rows = await CheckIn.find({ ...scope(req), day: { $gte: from } }).sort({ day: -1, updatedAt: -1 }).limit(300).populate(whoPopulate);
  res.json(rows.map(checkInView));
});

// GET /availability -> who is around today, how loaded they are, who has a blocker
export const availability = asyncHandler(async (req, res) => {
  const sc = scope(req);
  res.json(await cached(`availability:${JSON.stringify(sc)}`, 20, () => teamAvailability(sc)));
});

// GET /risks -> active projects with a risk level and the reasons
export const risks = asyncHandler(async (req, res) => {
  const sc = scope(req);
  res.json(await cached(`risks:${JSON.stringify(sc)}`, 30, () => risksFor(sc)));
});