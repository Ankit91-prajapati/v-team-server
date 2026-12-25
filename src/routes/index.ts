// The whole API on one page: URL -> (middleware) -> controller function.
import { Router } from "express";
import mongoose from "mongoose";
import { authenticate, blockViewerWrites, requireRole } from "../middleware/auth";
import { limiter } from "../middleware/rateLimit";
import * as admin from "../controllers/adminController";
import * as approvals from "../controllers/approvalController";
import * as auth from "../controllers/authController";
import * as chat from "../controllers/chatController";
import * as checkins from "../controllers/checkinController";
import * as copilot from "../controllers/copilotController";
import * as dashboard from "../controllers/dashboardController";
import * as groups from "../controllers/groupController";
import * as docs from "../controllers/docController";
import * as integrations from "../controllers/integrationController";
import * as meetings from "../controllers/meetingController";
import * as notifications from "../controllers/notificationController";
import * as projects from "../controllers/projectController";
import * as search from "../controllers/searchController";
import * as tasks from "../controllers/taskController";
import * as users from "../controllers/userController";

const api = Router();
// Roles (top to bottom): admin = Super Admin, head = Organization Admin, dept_head = Department Head,
// manager = Team Leader, member = Team Member, viewer = read-only.
const adminOnly = requireRole("admin");
const headOrAdmin = requireRole("admin", "head");
const leads = requireRole("admin", "head", "dept_head", "manager");

// ---------- Public (no token needed) ----------
api.get("/health", (_req, res) => {
  const dbUp = mongoose.connection.readyState === 1;
  res.status(dbUp ? 200 : 503).json({ status: dbUp ? "ok" : "degraded", db: dbUp ? "up" : "down", uptime: Math.round(process.uptime()) });
});
api.post("/auth/register", limiter(30, 15), auth.register);
api.post("/auth/login", limiter(30, 15), auth.login);
api.post("/auth/forgot-password", limiter(5, 15), auth.forgotPassword);
api.post("/auth/verify-otp", limiter(20, 15), auth.verifyOtp);
api.post("/auth/reset-password", limiter(10, 15), auth.resetPassword);

// ---------- Everything below needs a valid token ----------
api.use(authenticate);
api.use(blockViewerWrites);

// Account
api.get("/auth/me", auth.me);
api.patch("/auth/me", auth.updateMe);
api.post("/auth/change-password", auth.changePassword);

// Users
api.get("/users", users.list);
api.post("/users", headOrAdmin, users.create); // a head can only add people to their own group
api.patch("/users/:id", headOrAdmin, users.update);
api.delete("/users/:id", headOrAdmin, users.remove);

// Groups (anyone can create one by signing up; the system admin can edit or delete any group)
api.get("/groups", groups.list);
api.post("/groups", adminOnly, groups.create);
api.patch("/groups/:id", headOrAdmin, groups.update); // a head may only edit their own group
api.delete("/groups/:id", adminOnly, groups.remove);

// Home page
api.get("/dashboard", dashboard.getDashboard);

// Projects
api.get("/projects", projects.list);
api.post("/projects", leads, projects.create); // group head / manager start projects
api.get("/projects/:id", projects.show);
api.patch("/projects/:id", projects.update);
api.delete("/projects/:id", projects.remove);

// Tasks  (/tasks/board must come before /tasks/:id)
api.get("/tasks/board", tasks.board);
api.get("/tasks", tasks.list);
api.post("/tasks", tasks.create);
api.get("/tasks/:id", tasks.show);
api.patch("/tasks/:id", tasks.update);
api.patch("/tasks/:id/status", tasks.updateStatus);
api.delete("/tasks/:id", tasks.remove);

// Meetings
api.get("/meetings", meetings.list);
api.post("/meetings", meetings.create);
api.get("/meetings/:id", meetings.show);
api.patch("/meetings/:id", meetings.update);
api.delete("/meetings/:id", meetings.remove);

// Daily check-ins, team availability and project risk
api.get("/checkins/today", checkins.mine);
api.put("/checkins/today", checkins.saveMine);
api.get("/checkins", checkins.list);
api.get("/availability", checkins.availability);
api.get("/risks", checkins.risks);

// Chat
api.get("/messages", chat.listMessages);
api.post("/messages", chat.sendMessage);
api.delete("/messages/:id", chat.deleteMessage);
api.get("/channels", chat.listChannels);
api.post("/channels", leads, chat.createChannel);
api.delete("/channels/:id", headOrAdmin, chat.deleteChannel);

// Knowledge base
api.get("/docs", docs.list);
api.post("/docs/reindex", headOrAdmin, docs.reindex);
api.post("/docs", docs.create);
api.get("/docs/:id", docs.show);
api.patch("/docs/:id", docs.update);
api.delete("/docs/:id", docs.remove);
api.get("/search", search.search);

// Approvals
api.get("/approvals", approvals.list);
api.post("/approvals", approvals.create);
api.patch("/approvals/:id/decision", leads, approvals.decide);

// Integrations
api.get("/integrations/providers", integrations.providers); // must come before /integrations/:id
api.get("/integrations", integrations.list);
api.post("/integrations", leads, integrations.create);
api.patch("/integrations/:id", leads, integrations.update);
api.post("/integrations/:id/test", leads, integrations.test);
api.post("/integrations/:id/sync", leads, limiter(20, 1), integrations.sync);
api.delete("/integrations/:id", leads, integrations.remove);

// Notifications
api.get("/notifications", notifications.list);
api.get("/notifications/unread-count", notifications.unreadCount);
api.patch("/notifications/read-all", notifications.markAllRead);
api.patch("/notifications/:id/read", notifications.markRead);
api.delete("/notifications/:id", notifications.remove);

// AI copilot
api.get("/copilot/insights", copilot.insights);
api.get("/copilot/status", copilot.status);
api.post("/copilot/chat", limiter(20, 1), copilot.chat);
api.post("/copilot/chat/stream", limiter(20, 1), copilot.chatStream);

// Admin console
api.get("/admin/overview", headOrAdmin, admin.overview); // head: own group only
api.get("/audit-logs", headOrAdmin, admin.auditLogs);

export default api;