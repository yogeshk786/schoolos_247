import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { openDb } from "./db.js";
import { createService, ApiError } from "./service.js";

const file = (name, type) => ({ type, body: readFileSync(new URL(`../public/${name}`, import.meta.url)) });
const STATIC = {
  "/": file("index.html", "text/html; charset=utf-8"),
  "/app.js": file("app.js", "text/javascript; charset=utf-8"),
  "/styles.css": file("styles.css", "text/css; charset=utf-8"),
};

const digest = (s) => createHash("sha256").update(s).digest();

function authorized(req, password) {
  if (!password) return true;
  const [scheme, encoded = ""] = (req.headers.authorization || "").split(" ");
  const given = Buffer.from(encoded, "base64").toString();
  const pass = given.slice(given.indexOf(":") + 1);
  return scheme === "Basic" && timingSafeEqual(digest(pass), digest(password));
}

async function readJson(req) {
  // Requiring JSON stops other websites from posting here with a plain form.
  if (!/^application\/json\b/.test(req.headers["content-type"] || "")) throw new ApiError(415, "Send JSON.");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new ApiError(413, "Request is too large.");
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
    if (body && typeof body === "object") return body;
  } catch {
    // fall through to the error below
  }
  throw new ApiError(400, "Invalid JSON.");
}

export function createApp({ db, password }) {
  const service = createService(db);
  const routes = [
    ["GET", /^\/api\/state$/, () => service.state()],
    ["PUT", /^\/api\/school$/, (body) => service.updateSchool(body)],
    ["POST", /^\/api\/students\/import$/, (body) => service.importStudents(body)],
    ["POST", /^\/api\/students\/(\d+)\/payments$/, (body, id) => service.recordPayment(id, body)],
    ["POST", /^\/api\/messages\/preview$/, (body) => service.previewMessages(body)],
    ["POST", /^\/api\/messages$/, (body) => service.sendMessages(body)],
    ["POST", /^\/api\/attendance$/, (body) => service.saveAttendance(body)],
    ["POST", /^\/api\/leads$/, (body) => service.addLead(body)],
    ["POST", /^\/api\/leads\/(\d+)\/advance$/, (_body, id) => service.advanceLead(id)],
    ["POST", /^\/api\/reset$/, () => service.reset()],
  ];

  return createServer(async (req, res) => {
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, {
        "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
        ...extra,
      });
      res.end(body);
    };
    const json = (status, data) => send(status, "application/json; charset=utf-8", JSON.stringify(data));

    try {
      const path = req.url.split("?")[0];
      if (path === "/health") return json(200, { ok: true });
      if (!authorized(req, password)) {
        return send(401, "text/plain", "Password required.", { "WWW-Authenticate": 'Basic realm="School247 demo"' });
      }
      if (req.method === "GET" && Object.hasOwn(STATIC, path)) return send(200, STATIC[path].type, STATIC[path].body);
      for (const [method, pattern, handler] of routes) {
        const match = req.method === method && pattern.exec(path);
        if (!match) continue;
        const body = method === "GET" ? {} : await readJson(req);
        return json(200, handler(body, ...match.slice(1)) ?? { ok: true });
      }
      json(404, { error: "Not found." });
    } catch (err) {
      if (err instanceof ApiError) return json(err.status, { error: err.message });
      console.error(err);
      json(500, { error: "Something went wrong." });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT || 4247);
  const password = process.env.DEMO_PASSWORD || "";
  if (!password && !["127.0.0.1", "localhost", "::1"].includes(host)) {
    console.error("Set DEMO_PASSWORD before listening on a public address. Student data must not be open to anyone.");
    process.exit(1);
  }
  const db = openDb(process.env.DB_PATH || fileURLToPath(new URL("../data/demo.db", import.meta.url)));
  createApp({ db, password }).listen(port, host, () => console.log(`School247 demo on http://${host}:${port}`));
}
