import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { User } from "../models/User";
import { ApiError, asyncHandler } from "../utils/helpers";

// Tell TypeScript that `authenticate` adds `req.user`.
declare global {
  namespace Express {
    interface Request {
      user: any;
    }
  }
}

export const signToken = (user) => jwt.sign({ sub: String(user._id) }, env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN as any });

// Token -> user. The user is cached in memory for a few seconds so a page that fires 6 requests does 1 DB read, not 6.
// Anything that changes a user (role, status, password, delete) calls invalidateUser(), so disabling an account
// still takes effect at once on this server (and within USER_CACHE_MS on any other server instance).
const USER_CACHE_MS = 15_000;
const userCache = new Map<string, { exp: number; doc: any }>();
export const invalidateUser = (id?: unknown) => (id ? userCache.delete(String(id)) : userCache.clear());

export async function userFromToken(token) {
  const { sub, iat } = jwt.verify(token, env.JWT_SECRET) as { sub: string; iat: number };
  const hit = userCache.get(sub);
  if (hit && hit.exp > Date.now()) return checkIssuedAfterPasswordChange(User.hydrate(hit.doc), iat);

  const doc = await User.findById(sub).lean();
  if (!doc || doc.status !== "active") {
    userCache.delete(sub);
    throw new ApiError(401, "Invalid or disabled account");
  }
  if (userCache.size > 5000) userCache.clear();
  userCache.set(sub, { exp: Date.now() + USER_CACHE_MS, doc });
  return checkIssuedAfterPasswordChange(User.hydrate(doc), iat);
}

// After a password reset, every older login token is dead (someone who stole a session is signed out).
function checkIssuedAfterPasswordChange(user: any, iat: number) {
  const changed = user.passwordChangedAt ? Math.floor(new Date(user.passwordChangedAt).getTime() / 1000) : 0;
  if (iat < changed) throw new ApiError(401, "Your password was changed. Please sign in again.");
  return user;
}

// Runs before protected routes: checks the "Authorization: Bearer <token>" header.
export const authenticate = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) throw new ApiError(401, "Authentication required");
  req.user = await userFromToken(header.slice(7));
  next();
});

// Only lets the listed roles through, e.g. requireRole("admin", "manager").
export const requireRole = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.user.role)) throw new ApiError(403, "You do not have permission to do this");
  next();
};

// Viewers are read-only: every request that could change data is refused (they may still edit their own profile / password).
const VIEWER_ALLOWED = new Set(["/auth/me", "/auth/change-password"]);
export const blockViewerWrites = (req, _res, next) => {
  if (req.user?.role === "viewer" && !["GET", "HEAD", "OPTIONS"].includes(req.method) && !VIEWER_ALLOWED.has(req.path)) {
    throw new ApiError(403, "Viewers have read-only access");
  }
  next();
};

// The owner of an item, or a lead (super admin, organization admin, department head, team leader), may change it. Otherwise: 403.
// The item itself was already loaded through the group filter, so a lead only ever reaches their own group.
export function checkOwner(user, ...ownerIds) {
  const isBoss = ["admin", "head", "dept_head", "manager"].includes(user.role);
  const isOwner = ownerIds.some((id) => id && String(id) === String(user._id));
  if (!isBoss && !isOwner) throw new ApiError(403, "You do not have permission to change this");
}

