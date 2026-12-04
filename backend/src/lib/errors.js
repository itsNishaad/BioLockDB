export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const badRequest = (message, code) => new HttpError(400, message, code);
export const forbidden = (message, code) => new HttpError(403, message, code);
export const notFound = (message = "Not found.", code) => new HttpError(404, message, code);
export const conflict = (message, code) => new HttpError(409, message, code);

// Custom SQLSTATEs raised by the schema's guard triggers and functions (see 007 migration).
const SCHEMA_CODES = { BL400: 400, BL403: 403, BL404: 404, BL409: 409 };

/** Converts PostgreSQL errors into safe HTTP errors; returns null for unknown errors. */
export function fromDatabaseError(error) {
  if (!error?.code) return null;
  if (SCHEMA_CODES[error.code]) return new HttpError(SCHEMA_CODES[error.code], error.message);
  switch (error.code) {
    case "23505":
      return conflict("That value is already in use.");
    case "23503":
      return badRequest("The referenced record or user does not exist.");
    case "23514":
    case "23502":
    case "22001":
      return badRequest("One or more values are not allowed.");
    case "22P02":
    case "22003":
      return badRequest("A value has an invalid format.");
    case "42501":
      return forbidden("This action is not permitted by database policy.", "POLICY_DENIED");
    default:
      return null;
  }
}
