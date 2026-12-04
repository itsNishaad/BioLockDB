import { badRequest, notFound } from "./errors.js";

export const SENSITIVITY_LEVELS = ["public", "normal", "sensitive", "highly_sensitive"];
export const PROTECTED_LEVELS = ["sensitive", "highly_sensitive"];
export const isProtected = (level) => PROTECTED_LEVELS.includes(level);

/** Parses a numeric path id; malformed ids are treated as not found. */
export function parseId(value, label = "Record") {
  const text = String(value ?? "");
  if (!/^[1-9]\d{0,17}$/.test(text)) throw notFound(`${label} not found.`);
  return text;
}

export function text(value, { label, min = 1, max = 200, pattern, patternMessage, optional = false }) {
  if (value === undefined || value === null || (optional && String(value).trim() === "")) {
    if (optional) return null;
    throw badRequest(`${label} is required.`);
  }
  if (typeof value !== "string") throw badRequest(`${label} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length < min)
    throw badRequest(min <= 1 ? `${label} is required.` : `${label} must be at least ${min} characters.`);
  if (trimmed.length > max) throw badRequest(`${label} must be at most ${max} characters.`);
  if (pattern && !pattern.test(trimmed)) throw badRequest(patternMessage || `${label} has an invalid format.`);
  return trimmed;
}

export function oneOf(value, options, label) {
  if (!options.includes(value)) throw badRequest(`${label} must be one of: ${options.join(", ")}.`);
  return value;
}

export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,40}$/;
export const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

export function email(value) {
  return text(value, {
    label: "Email address",
    max: 254,
    pattern: EMAIL_PATTERN,
    patternMessage: "Enter a valid email address.",
  }).toLowerCase();
}

export function username(value) {
  return text(value, {
    label: "Username",
    min: 3,
    max: 40,
    pattern: USERNAME_PATTERN,
    patternMessage: "Usernames use 3–40 letters, numbers, dots, dashes or underscores.",
  });
}

/** Password policy shared with the registration form. */
export function newPassword(value, { usernameValue } = {}) {
  if (typeof value !== "string" || !value) throw badRequest("Password is required.");
  if (value.length < 10) throw badRequest("Use a password with at least 10 characters.");
  if (value.length > 128) throw badRequest("Use a password with at most 128 characters.");
  if (!/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/\d/.test(value))
    throw badRequest("Use upper- and lowercase letters and at least one number.");
  if (usernameValue && value.toLowerCase().includes(usernameValue.toLowerCase()))
    throw badRequest("Your password must not contain your username.");
  return value;
}

export function pagination(query, { defaultSize = 25, maxSize = 100 } = {}) {
  const page = Math.max(Number.parseInt(query.page, 10) || 1, 1);
  const pageSize = Math.min(Math.max(Number.parseInt(query.page_size, 10) || defaultSize, 1), maxSize);
  return { page, pageSize, offset: (page - 1) * pageSize };
}

/** Escapes LIKE wildcards in user input (PostgreSQL's default escape character is backslash). */
export const likePrefix = (value) => `${value.replace(/[\\%_]/g, "\\$&")}%`;

export function isoDate(value, label) {
  if (!value) return null;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw badRequest(`${label} is not a valid date.`);
  return date.toISOString();
}

/** Builds positional SQL parameters without manual $n bookkeeping. */
export class SqlParams {
  values = [];
  add(value) {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

// Counting is capped so very large result sets (550k+ rows) stay fast.
export const COUNT_CAP = 10000;
