import { Request } from "express";
import { AuditLog } from "../models/AuditLog";

// Writes one line to the audit trail ("who did what"). Never blocks or breaks the request.
export function audit(req: Request, action: string, target = "", status: "Success" | "Failed" = "Success", group?: unknown) {
  AuditLog.create({
    actor: req.user?._id,
    group: group ?? req.user?.group ?? null, // a group head sees only their own group's trail
    actorName: req.user?.name ?? req.body?.email ?? "Anonymous",
    action,
    target,
    status,
    ip: req.ip,
  }).catch((err) => console.error("audit log failed:", err.message));
}
