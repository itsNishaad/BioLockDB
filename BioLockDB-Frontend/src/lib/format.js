const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const dateOnly = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const number = new Intl.NumberFormat();
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });

const valid = (value) => value && !Number.isNaN(new Date(value).getTime());

export const formatDateTime = (value) => (valid(value) ? dateTime.format(new Date(value)) : "—");
export const formatDate = (value) => (valid(value) ? dateOnly.format(new Date(value)) : "—");
export const formatNumber = (value) => (value == null ? "—" : number.format(value));
export const formatCompact = (value) => (value == null ? "—" : value < 10000 ? number.format(value) : compact.format(value));
export const formatCurrency = (value) => (Number.isFinite(Number(value)) ? inr.format(Number(value)) : "—");

export function formatRelative(value) {
  if (!valid(value)) return "—";
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return seconds >= 0 ? "in a moment" : "just now";
  if (abs < 3600) return relative.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return relative.format(Math.round(seconds / 3600), "hour");
  if (abs < 86400 * 30) return relative.format(Math.round(seconds / 86400), "day");
  return formatDate(value);
}

export const initials = (name = "") =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("") || "U";

export function greeting(date = new Date()) {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** Turns snake_case or camelCase keys into readable labels. */
export const humanize = (value = "") =>
  String(value)
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^\w/, (c) => c.toUpperCase());
