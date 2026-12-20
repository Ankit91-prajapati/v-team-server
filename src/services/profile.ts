import { Group } from "../models/Group";
import { User } from "../models/User";

// The system admin almost never changes, so remember them for a minute instead of querying on every login / refresh.
let adminCache: { exp: number; value: any } | null = null;
const getSystemAdmin = async () => {
  if (adminCache && adminCache.exp > Date.now()) return adminCache.value;
  const value = await User.findOne({ role: "admin" }).select("name email role jobTitle").lean();
  adminCache = { exp: Date.now() + 60_000, value };
  return value;
};
export const forgetSystemAdmin = () => { adminCache = null; };

const person = (u) => (u ? { id: String(u._id), name: u.name, email: u.email, role: u.role, jobTitle: u.jobTitle } : null);

// The signed-in user plus "who is my admin?": their group, the group head and the system admin.
//   department head / team leader / member / viewer -> reports to the organization admin
//   organization admin                              -> reports to the super admin
//   super admin                                     -> reports to nobody
export async function profileView(user) {
  // Three independent lookups, run at the same time (they used to run one after another).
  const [group, head, systemAdmin] = await Promise.all([
    user.group ? Group.findById(user.group).lean() : null,
    user.group ? User.findOne({ group: user.group, role: "head" }).select("name email role jobTitle").lean() : null,
    getSystemAdmin(),
  ]);
  let myAdmin = null;
  if (user.role === "head") myAdmin = person(systemAdmin);
  else if (user.role !== "admin") myAdmin = person(head) ?? person(systemAdmin);

  return {
    ...user.toJSON(),
    group: group ? { id: String(group._id), name: group.name, description: group.description } : null,
    groupHead: person(head),
    systemAdmin: person(systemAdmin),
    myAdmin,
  };
}
