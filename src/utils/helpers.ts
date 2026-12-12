// An error that carries an HTTP status code. The error middleware turns it into a JSON reply.
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Lets controllers be `async` – any thrown error is passed on to the error middleware.
export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// Copies only the allowed fields from the request body (stops users from setting e.g. `role`).
export function pick(source, fields) {
  const result: any = {};
  for (const field of fields) {
    if (source?.[field] !== undefined) result[field] = source[field];
  }
  return result;
}

// Returns the document, or throws a 404 if the database found nothing.
export function found(doc, name) {
  if (!doc) throw new ApiError(404, `${name} not found`);
  return doc;
}

// Makes user text safe to use inside a search RegExp.
export const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
