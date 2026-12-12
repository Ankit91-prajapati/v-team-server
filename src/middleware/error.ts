import mongoose from "mongoose";
import { env } from "../config/env";
import { ApiError } from "../utils/helpers";

export function notFound(req, _res, next) {
  next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
}

// Every error ends up here and is sent as { message: "..." }.
export function errorHandler(err, _req, res, _next) {
  let status = err.status || 500; // ApiError (and bad-JSON errors) already carry a status
  let message = err.message;

  if (err instanceof mongoose.Error.ValidationError) {
    status = 400; // e.g. a required field is missing
  } else if (err instanceof mongoose.Error.CastError) {
    status = 400; // e.g. an id that is not a valid id
    message = `Invalid ${err.path === "_id" ? "id" : err.path}`;
  } else if (err.code === 11000) {
    status = 409; // duplicate value in a unique field (e.g. email)
    message = `That ${Object.keys(err.keyPattern || {})[0] || "value"} already exists`;
  } else if (err.name === "JsonWebTokenError" || err.name === "TokenExpiredError") {
    status = 401;
    message = "Invalid or expired token";
  }

  if (status === 500) {
    console.error(err);
    if (env.isProd) message = "Internal server error";
  }
  res.status(status).json({ message });
}
