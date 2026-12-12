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

// Token -> user. Loads from the DB every time, so disabling an account works immediately.
export async function userFromToken(token) {
  const { sub } = jwt.verify(token, env.JWT_SECRET) as { sub: string };
  const user = await User.findById(sub);
  if (!user || user.status !== "active") throw new ApiError(401, "Invalid or disabled account");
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

// The owner of an item, or a lead (system admin, group head, manager), may change it. Otherwise: 403.
// The item itself was already loaded through the group filter, so a lead only ever reaches their own group.
export function checkOwner(user, ...ownerIds) {
  const isBoss = user.role === "admin" || user.role === "head" || user.role === "manager";
  const isOwner = ownerIds.some((id) => id && String(id) === String(user._id));
  if (!isBoss && !isOwner) throw new ApiError(403, "You do not have permission to change this");
}
