import { env } from "../config/env";
import { Approval } from "../models/Approval";
import { AuditLog } from "../models/AuditLog";
import { Channel } from "../models/Channel";
import { Connection } from "../models/Connection";
import { Doc } from "../models/Doc";
import { Group } from "../models/Group";
import { Meeting } from "../models/Meeting";
import { Message } from "../models/Message";
import { Project } from "../models/Project";
import { Task } from "../models/Task";
import { User } from "../models/User";
import { syncAllProjects } from "./progress";

// One-time upgrade of data created before groups existed: everything moves into "Default Group",
// the oldest manager becomes its head, and any extra admins are demoted (there is only ONE system admin).
// Safe to repeat: it does nothing once a group exists.
async function migrateToGroups() {
  if (await Group.exists({})) return;
  const legacy = (await Project.exists({})) || (await User.exists({ role: { $ne: "admin" } }));
  if (!legacy) return;

  const group = await Group.create({ name: "Default Group", description: "Created automatically from your existing data" });

  const admins = await User.find({ role: "admin" }).sort({ createdAt: 1 });
  for (const extra of admins.slice(1)) await User.updateOne({ _id: extra._id }, { role: "manager" });

  await User.updateMany({ role: { $ne: "admin" }, group: null }, { group: group._id });
  const head = (await User.findOne({ group: group._id, role: "manager" }).sort({ createdAt: 1 })) ?? (await User.findOne({ group: group._id }).sort({ createdAt: 1 }));
  if (head) {
    await User.updateOne({ _id: head._id }, { role: "head" });
    group.head = head._id;
    await group.save();
  }

  const orphan = { $or: [{ group: null }, { group: { $exists: false } }] };
  for (const model of [Project, Task, Meeting, Doc, Approval, Connection, AuditLog, Message] as any[]) {
    await model.updateMany(orphan, { group: group._id });
  }
  await Project.updateMany({ group: group._id }, { team: group.name });
  console.log(`Moved existing data into "${group.name}"`);
}

export const ensureGeneralChannel = (groupId) =>
  Channel.updateOne({ group: groupId, name: "general" }, { $setOnInsert: { group: groupId, name: "general", topic: "Group-wide chat" } }, { upsert: true });

// Runs on every start-up. Safe to repeat: it only creates what is missing.
export async function ensureDefaults({ light = false } = {}) {
  // Old databases had a unique index on the channel name alone; names are now unique per group.
  if (await Channel.collection.indexExists("name_1").catch(() => false)) await Channel.collection.dropIndex("name_1").catch(() => {});

  if (!(await User.exists({ role: "admin" }))) {
    if (env.ADMIN_PASSWORD.length >= 8) {
      await User.create({ name: env.ADMIN_NAME, email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD, role: "admin", jobTitle: "System Administrator" });
      console.log(`Created the system admin: ${env.ADMIN_EMAIL}`);
    } else {
      console.warn("No system admin exists. Set ADMIN_PASSWORD in .env (min 8 characters) and restart to create one.");
    }
  }

  await migrateToGroups();

  // The role list changed: "designer" and "developer" are now plain team members (their job title keeps the detail).
  await User.updateMany({ role: { $in: ["designer", "developer"] } }, { role: "member" });

  // Every group gets its own #general channel: one bulk write instead of one query per group.
  const groups = await Group.find().select("_id").lean();
  if (groups.length) {
    await Channel.bulkWrite(groups.map((g) => ({
      updateOne: { filter: { group: g._id, name: "general" }, update: { $setOnInsert: { group: g._id, name: "general", topic: "Group-wide chat" } }, upsert: true },
    })));
  }

  if (!light) await syncAllProjects(); // re-calculate every project's % from its tickets
}
