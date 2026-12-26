import { randomBytes, randomInt, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const bad = (message) => new ApiError(400, message);

export function text(value, label, { max = 100, required = true } = {}) {
  const v = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
  if (required && !v) throw bad(`${label} is required.`);
  if (v.length > max) throw bad(`${label} is too long.`);
  return v;
}
export function whole(value, label, { min = 0, max = 10_000_000 } = {}) {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${label} must be a whole number from ${min} to ${max}.`);
  return n;
}
export function oneOf(value, list, label) {
  if (!list.includes(value)) throw bad(`${label} must be one of: ${list.join(", ")}.`);
  return value;
}
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: process.env.SCHOOL_TZ || "Asia/Kolkata" }).format(new Date());
/* The time and weekday at the school. */
export function clock(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: process.env.SCHOOL_TZ || "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(now).map((p) => [p.type, p.value]));
  return { time: `${parts.hour}:${parts.minute}`, sunday: parts.weekday === "Sun" };
}
export const isDate = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || "")) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
export function date(value, label) {
  if (!isDate(value)) throw bad(`${label} must be a date (YYYY-MM-DD).`);
  return value;
}
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);

/* Indian mobile numbers: 10 digits, stored with the 91 country code. */
export function phone(value, { required = false } = {}) {
  let d = String(value ?? "").replace(/\D/g, "");
  if (!d && !required) return "";
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length === 10) d = "91" + d;
  if (d.length < 11 || d.length > 15) throw bad("Phone number must have 10 digits, or include the country code.");
  return d;
}

/* A password to read out to someone: no letters or digits that look alike. */
export const tempPassword = () => Array.from({ length: 10 }, () => "abcdefghjkmnpqrstuvwxyz23456789"[randomInt(31)]).join("");
export const token = () => randomBytes(18).toString("base64url");
export const sha = (s) => createHash("sha256").update(s).digest("hex");

const derive = promisify(scrypt);
export async function hashPassword(password) {
  if (typeof password !== "string" || password.length < 8 || password.length > 200) throw bad("Password needs at least 8 characters.");
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await derive(password, salt, 32)).toString("hex")}`;
}
export async function checkPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  return timingSafeEqual(await derive(String(password), Buffer.from(salt, "hex"), 32), Buffer.from(hash, "hex"));
}
