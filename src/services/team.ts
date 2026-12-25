// Who is around today? Combines each person's daily check-in with how much work they carry.
import { CheckIn } from "../models/CheckIn";
import { Task } from "../models/Task";
import { User } from "../models/User";
import { dayKey } from "../utils/dates";

// "Heavy" means a lot of open work or several late tickets. Simple rules so a beginner can read them.
export const loadOf = (open: number, overdue: number) => (open >= 8 || overdue >= 3 ? "heavy" : open >= 3 ? "normal" : "light");

export async function teamAvailability(scope: Record<string, any>) {
  const day = dayKey();
  const [users, checkIns, work] = await Promise.all([
    // Viewers only read, and the system admin has no group: neither does ticket work, so neither is listed.
    User.find({ ...scope, status: "active", role: { $nin: ["admin", "viewer"] } }).select("name role jobTitle department").sort({ name: 1 }).limit(500),
    CheckIn.find({ ...scope, day }),
    Task.aggregate([
      { $match: { ...scope, status: { $ne: "done" }, assignee: { $ne: null } } },
      { $group: { _id: "$assignee", open: { $sum: 1 }, overdue: { $sum: { $cond: [{ $lt: ["$dueDate", new Date()] }, 1, 0] } } } },
    ]),
  ]);
  const checkInOf = new Map(checkIns.map((c) => [String(c.user), c]));
  const workOf = new Map(work.map((w) => [String(w._id), w]));

  const members = users.map((u) => {
    const c = checkInOf.get(String(u._id));
    const w = workOf.get(String(u._id));
    const open = w?.open ?? 0;
    const overdue = w?.overdue ?? 0;
    return {
      id: String(u._id), name: u.name, role: u.role, jobTitle: u.jobTitle || "", department: u.department || "",
      checkedIn: !!c, status: c ? c.status : "unknown", hoursAvailable: c ? c.hoursAvailable : null, blockers: c?.blockers ?? "",
      openTickets: open, overdueTickets: overdue, load: loadOf(open, overdue),
    };
  });

  const count = (status: string) => members.filter((m) => m.status === status).length;
  return {
    date: day,
    summary: {
      total: members.length, checkedIn: members.filter((m) => m.checkedIn).length,
      available: count("available"), busy: count("busy"), away: count("away"), leave: count("leave"),
      withBlockers: members.filter((m) => m.blockers).length,
    },
    members,
  };
}