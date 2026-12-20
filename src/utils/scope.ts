// Group isolation lives here. EVERY query on group data goes through these helpers, so a person can
// only ever read or change what belongs to their own group. The system admin is the only exception.
import mongoose from "mongoose";
import { Group } from "../models/Group";
import { ApiError } from "./helpers";

const oid = (value: unknown) => new mongoose.Types.ObjectId(String(value));
const validId = (value: unknown) => mongoose.isValidObjectId(String(value ?? "")) && String(value).length === 24;

export const isAdmin = (user:any) => user?.role === "admin";
export const isHead = (user:any) => user?.role === "head";
export const isLead = (user:any) => ["admin", "head", "dept_head", "manager"].includes(user?.role);
// The database filter for "what may this person see?".
//  - system admin: everything, or one group when `group` is passed
//  - everybody else: their own group. Someone without a group matches NOTHING (`_id: null`), never everything.
export function scopeOf(user, group?: unknown) {
  if (isAdmin(user)) return validId(group) ? { group: oid(group) } : {};
  return user?.group ? { group: user.group } : { _id: null };
}
export const scope = (req) => scopeOf(req.user, req.query?.group); // list endpoints (admin may add ?group=)
export const scopeOne = (req) => scopeOf(req.user); // single documents: ?group= is ignored

// Where a new document goes: the person's own group, or (system admin only) the group they name.
export async function groupForCreate(req) {
  if (!isAdmin(req.user)) {
    if (!req.user.group) throw new ApiError(403, "You are not in a group yet. Ask your group head to add you.");
    return req.user.group;
  }
  const id = req.body?.group ?? req.query?.group;
  if (!validId(id) || !(await Group.exists({ _id: id }))) throw new ApiError(400, "Choose a group first");
  return oid(id);
}

// May this person act on something that belongs to `groupId`?
export const inGroup = (user, groupId) => isAdmin(user) || (!!user?.group && String(user.group) === String(groupId));
