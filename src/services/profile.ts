import { Group } from "../models/Group";
import { User } from "../models/User";

const person = (u) => (u ? { id: String(u._id), name: u.name, email: u.email, role: u.role, jobTitle: u.jobTitle } : null);

// The signed-in user plus "who is my admin?": their group, the group head and the system admin.
//   member / manager / designer / developer -> reports to the group head
//   group head                              -> reports to the system admin
//   system admin                            -> reports to nobody
export async function profileView(user) {
  const [group, systemAdmin] = await Promise.all([
    user.group ? Group.findById(user.group).populate("head", "name email role jobTitle") : null,
    User.findOne({ role: "admin" }).select("name email role jobTitle"),
  ]);
  const head = group?.head as any;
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
