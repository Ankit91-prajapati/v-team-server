// Demo data that mirrors client-side/src/data/*. Run: npm run seed   (or npm run seed:reset to wipe first)
import mongoose from "mongoose";
import { Model } from "mongoose";
import { connectDb } from "./config/db";
import { Approval } from "./models/Approval";
import { AuditLog } from "./models/AuditLog";
import { Channel } from "./models/Channel";
import { Doc } from "./models/Doc";
import { Meeting } from "./models/Meeting";
import { Message } from "./models/Message";
import { Notification } from "./models/Notification";
import { Project } from "./models/Project";
import { Task } from "./models/Task";
import { User } from "./models/User";
import { Connection } from "./models/Connection";
import { Group } from "./models/Group";
import { ensureDefaults, ensureGeneralChannel } from "./services/bootstrap";
import { syncAllProjects } from "./services/progress";

const DEMO_PASSWORD = "Password123!";
const day = 86_400_000;
const inDays = (n, hour = 10) => {
  const d = new Date(Date.now() + n * day);
  d.setUTCHours(hour, 0, 0, 0);
  return d;
};

async function main() {
  await connectDb();

  if (process.argv.includes("--reset")) {
    console.log("Resetting collections...");
    await Promise.all(
      (
        [
          Approval,
          AuditLog,
          Channel,
          Doc,
          Meeting,
          Message,
          Notification,
          Project,
          Task,
          Connection,
          Group,
        ] as Model<any>[]
      ).map((m) => m.deleteMany({}))
    );
    await User.deleteMany({ email: { $regex: /@demo\.veloryn$/ } });
  } else if (await Project.exists({})) {
    console.log(
      "Data already present. Use `npm run seed:reset` to start over."
    );
    return mongoose.disconnect();
  }

  await ensureDefaults(); // admin + integrations + #general

  // Two independent groups, each with its own head. People in one group never see the other's data.
  const [product, marketing] = await Promise.all([
    Group.findOneAndUpdate(
      { name: "Product & Engineering" },
      {
        $setOnInsert: {
          name: "Product & Engineering",
          description: "Mobile app, backend and design",
        },
      },
      { upsert: true, new: true }
    ),
    Group.findOneAndUpdate(
      { name: "Marketing" },
      {
        $setOnInsert: { name: "Marketing", description: "Campaigns and brand" },
      },
      { upsert: true, new: true }
    ),
  ]);
  await Promise.all([
    ensureGeneralChannel(product._id),
    ensureGeneralChannel(marketing._id),
  ]);

  const people = [
    ["Sarah Johnson", "Group Head, Product & Engineering", "head", product],
    ["Alice Chen", "Developer", "developer", product],
    ["Priya Sharma", "Developer", "developer", product],
    ["James Miller", "DevOps", "developer", product],
    ["Daniel Kim", "Designer", "designer", product],
    ["Lisa Wong", "Group Head, Marketing", "head", marketing],
    ["Omar Ali", "Marketing Manager", "manager", marketing],
  ];
  const users: any = {};
  for (const [name, jobTitle, role, group] of people as any[]) {
    const email = name.toLowerCase().replace(" ", ".") + "@demo.veloryn";
    users[name] =
      (await User.findOne({ email })) ??
      (await User.create({
        name,
        email,
        password: DEMO_PASSWORD,
        jobTitle,
        role,
        group: group._id,
      }));
  }
  await Group.updateOne(
    { _id: product._id },
    { head: users["Sarah Johnson"]._id }
  );
  await Group.updateOne(
    { _id: marketing._id },
    { head: users["Lisa Wong"]._id }
  );
  const admin = await User.findOne({ role: "admin" });
  const sarah = users["Sarah Johnson"];
  const lisa = users["Lisa Wong"];
  const G = { P: product._id, M: marketing._id };

  await Channel.insertMany(
    [
      ...["project-updates", "design", "development"].map((name) => ({
        group: G.P,
        name,
        topic: "",
      })),
      { group: G.M, name: "campaigns", topic: "" },
    ],
    { ordered: false }
  ).catch(() => {});

  const projects = await Project.insertMany([
    {
      name: "Mobile App v2.0",
      group: G.P,
      team: product.name,
      color: "bg-emerald-400",
      status: "On track",
      dueDate: inDays(2),
      owner: sarah._id,
    },
    {
      name: "Backend API",
      group: G.P,
      team: product.name,
      color: "bg-blue-400",
      status: "At risk",
      dueDate: inDays(10),
      owner: sarah._id,
    },
    {
      name: "Design System",
      group: G.P,
      team: product.name,
      color: "bg-violet-400",
      status: "On track",
      dueDate: inDays(18),
      owner: sarah._id,
    },
    {
      name: "Marketing Campaign",
      group: G.M,
      team: marketing.name,
      color: "bg-orange-400",
      status: "Blocked",
      dueDate: inDays(25),
      owner: lisa._id,
    },
  ]);
  const pid = (name) => projects.find((p) => p.name === name)._id;

  await Task.insertMany(
    [
      {
        title: "Design login flow",
        project: pid("Mobile App v2.0"),
        status: "todo",
        priority: "High",
        dueDate: inDays(1),
        assignee: users["Daniel Kim"]._id,
      },
      {
        title: "Write API documentation",
        project: pid("Backend API"),
        status: "todo",
        priority: "Medium",
        dueDate: inDays(6),
        assignee: users["Alice Chen"]._id,
      },
      {
        title: "Create onboarding",
        project: pid("Mobile App v2.0"),
        status: "todo",
        priority: "Medium",
        dueDate: inDays(8),
        assignee: users["Priya Sharma"]._id,
      },
      {
        title: "Implement authentication",
        project: pid("Backend API"),
        status: "in_progress",
        priority: "High",
        dueDate: inDays(3),
        assignee: users["Alice Chen"]._id,
      },
      {
        title: "Refine landing page",
        project: pid("Marketing Campaign"),
        status: "in_progress",
        priority: "Medium",
        dueDate: inDays(4),
        assignee: users["Lisa Wong"]._id,
      },
      {
        title: "Create wireframes",
        project: pid("Design System"),
        status: "todo",
        priority: "Low",
        dueDate: inDays(7),
        assignee: users["Daniel Kim"]._id,
      },
      {
        title: "Setup project",
        project: pid("Backend API"),
        status: "done",
        priority: "Low",
        assignee: users["James Miller"]._id,
      },
      {
        title: "Initial design",
        project: pid("Design System"),
        status: "done",
        priority: "Low",
        assignee: users["Daniel Kim"]._id,
      },
      {
        title: "Set up CI pipeline",
        project: pid("Mobile App v2.0"),
        status: "done",
        priority: "Medium",
        assignee: users["James Miller"]._id,
      },
      {
        title: "Build navigation shell",
        project: pid("Mobile App v2.0"),
        status: "done",
        priority: "High",
        assignee: users["Priya Sharma"]._id,
      },
      {
        title: "Push notifications",
        project: pid("Mobile App v2.0"),
        status: "in_progress",
        priority: "Medium",
        dueDate: inDays(2),
        assignee: users["Priya Sharma"]._id,
      },
      {
        title: "Database schema",
        project: pid("Backend API"),
        status: "done",
        priority: "High",
        assignee: users["Alice Chen"]._id,
      },
      {
        title: "Colour tokens",
        project: pid("Design System"),
        status: "done",
        priority: "Low",
        assignee: users["Daniel Kim"]._id,
      },
      {
        title: "Campaign brief",
        project: pid("Marketing Campaign"),
        status: "done",
        priority: "Medium",
        assignee: users["Lisa Wong"]._id,
      },
    ].map((t: any) => ({
      ...t,
      group: projects.find((p) => String(p._id) === String(t.project)).group,
      createdBy:
        t.project && String(t.project) === String(pid("Marketing Campaign"))
          ? lisa._id
          : sarah._id,
    }))
  );

  await syncAllProjects(); // progress % comes from the tickets above - never typed by hand

  const everyone = [
    "Sarah Johnson",
    "Alice Chen",
    "Priya Sharma",
    "James Miller",
    "Daniel Kim",
  ].map((n) => users[n]._id); // Product & Engineering
  await Meeting.insertMany(
    [
      {
        title: "Sprint Planning",
        startsAt: new Date(Date.now() + 2 * 3600_000),
        attendees: everyone.slice(0, 5),
      },
      { title: "Product Review", startsAt: inDays(1, 14), attendees: everyone },
      {
        title: "Engineering Sync",
        startsAt: inDays(2, 11),
        attendees: everyone.slice(0, 6),
      },
      {
        title: "Design Review",
        startsAt: inDays(3, 15),
        attendees: everyone.slice(0, 4),
      },
    ].map((m) => ({ ...m, group: G.P, createdBy: sarah._id }))
  );

  const t0 = Date.now() - 3600_000;
  await Message.insertMany([
    {
      group: G.P,
      channel: "general",
      user: users["Alice Chen"]._id,
      authorName: "Alice Chen",
      text: "Backend deployment is delayed by 2 days.",
      createdAt: new Date(t0),
    },
    {
      group: G.P,
      channel: "general",
      user: users["Priya Sharma"]._id,
      authorName: "Priya Sharma",
      text: "Thanks! I'll update the dependent tasks.",
      createdAt: new Date(t0 + 180_000),
    },
    {
      group: G.P,
      channel: "general",
      user: null,
      authorName: "Veloryn AI",
      text: "4 dependent tasks are affected. Create a mitigation plan?",
      createdAt: new Date(t0 + 360_000),
    },
  ]);

  await Doc.insertMany([
    {
      group: G.P,
      title: "Mobile App Architecture",
      type: "Project",
      content: "High level architecture of the v2.0 mobile app.",
      author: sarah._id,
    },
    {
      group: G.P,
      title: "API Documentation",
      type: "Docs",
      content: "REST endpoints, auth and error formats.",
      author: users["Alice Chen"]._id,
    },
    {
      group: G.P,
      title: "Design System Guidelines",
      type: "Docs",
      content: "Colors, typography, spacing and components.",
      author: users["Daniel Kim"]._id,
    },
    {
      group: G.P,
      title: "Sprint Planning Notes",
      type: "Meeting",
      content: "Goals, capacity and risks for the sprint.",
      author: sarah._id,
    },
  ]);

  await Approval.insertMany(
    [
      { title: "Deploy to production", agent: "Agent - Mobile App" },
      { title: "Update dependencies", agent: "Agent - Backend API" },
      { title: "Send notification", agent: "Agent - Marketing" },
      { title: "Modify config", agent: "Agent - Infrastructure" },
    ].map((a) => ({ ...a, group: G.P, requestedBy: sarah._id }))
  );

  if (admin) {
    await Notification.insertMany([
      {
        user: admin._id,
        title: "AI Alert",
        text: "Backend delivery is delayed by 2 days. Impacts 3 tasks.",
      },
      {
        user: admin._id,
        title: "Mention",
        text: "Priya mentioned you: please review the design updates.",
      },
      {
        user: admin._id,
        title: "Deadline Reminder",
        text: "Mobile App v2.0 is due in 2 days.",
      },
      {
        user: admin._id,
        title: "Agent Action",
        text: "Database backup completed successfully.",
      },
    ]);
  }
  await AuditLog.insertMany([
    {
      group: G.P,
      actorName: "Sarah Johnson",
      actor: sarah._id,
      action: "Created task",
      target: "Mobile App v2.0",
    },
    {
      group: G.P,
      actorName: "AI Agent",
      action: "Updated task",
      target: "Backend API",
    },
    {
      group: G.M,
      actorName: "Lisa Wong",
      actor: lisa._id,
      action: "Created project",
      target: "Marketing Campaign",
    },
    { actorName: "System", action: "Scheduled backup", target: "Database" },
  ]);

  console.log(
    `Seeded demo data. Demo users: <firstname.lastname>@demo.veloryn / ${DEMO_PASSWORD}  (heads: sarah.johnson, lisa.wong)`
  );
  await mongoose.disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await mongoose.disconnect();
  process.exit(1);
});
