// API test: protected record actions with invalid, expired and valid device authorizations,
// and the verification status each one writes to the audit log.
//
// Starts the API (src/server.js) on TEST_API_PORT (default 4101) against the configured
// database, creates its own temporary users, records and authorizations (prefix zz_authz /
// ZZAUTHZ-), and deletes them afterwards. Audit rows written during the run stay: the audit
// log is append-only by design. Requires DATABASE_ADMIN_URL, DATABASE_URL and JWT_SECRET.
//
//   npm run test:api
import "dotenv/config";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import pg from "pg";

const port = Number(process.env.TEST_API_PORT || 4101);
const base = `http://127.0.0.1:${port}/api`;
const db = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
const tag = randomBytes(3).toString("hex");
const results = [];
let passed = 0;
let failed = 0;

const check = (ok, name, detail = "") => {
  ok ? (passed += 1) : (failed += 1);
  results.push(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? `  — ${detail}` : ""}`);
};
const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const rawToken = () => randomBytes(32).toString("base64url");
const sha = (raw) => createHash("sha256").update(raw).digest("hex");

async function startServer() {
  const server = spawn(process.execPath, ["src/server.js"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`API did not start:\n${output}`)), 15000);
    const onData = (chunk) => {
      output += chunk;
      if (/listening/i.test(output)) {
        clearTimeout(timer);
        resolve();
      }
    };
    server.stdout.on("data", onData);
    server.stderr.on("data", onData);
    server.on("exit", (code) => reject(new Error(`API exited (${code}):\n${output}`)));
  });
  return server;
}

async function main() {
  await db.connect();
  const ids = {};
  let server;
  try {
    // ---------- fixtures (owner connection; removed in finally) ----------
    const mkUser = async (name, role) =>
      one(
        "INSERT INTO users(full_name,username,email,password_hash,role) VALUES($1,$2,$3,'x',$4) RETURNING id, username, role",
        [`Authz ${name}`, `zz_authz_${name}_${tag}`, `zz_authz_${name}_${tag}@test.invalid`, role],
      );
    const user = await mkUser("user", "user");
    const other = await mkUser("other", "user");
    const admin = await mkUser("admin", "admin");
    const customer = `ZZAUTHZ-${tag}`.toUpperCase();
    await db.query("INSERT INTO customer_accounts(customer_id,user_id) VALUES($1,$2)", [customer, user.id]);
    const mkRecord = async (name) =>
      (await one(
        "INSERT INTO records(record_name,category,sensitivity_level,record_data,customer_id) VALUES($1,'TEST','sensitive','{\"secret\":7}',$2) RETURNING id",
        [`ZZAUTHZ-${name}-${tag}`, customer],
      )).id;
    ids.approved = await mkRecord("APPROVED"); // user has an approval
    ids.unapproved = await mkRecord("UNAPPROVED"); // user has no approval
    ids.adminTarget = await mkRecord("ADMIN");
    await db.query(
      "INSERT INTO access_requests(user_id,record_id,request_reason,request_status,decided_by,decided_at) VALUES($1,$2,'authorization audit test','approved',$3,now())",
      [user.id, ids.approved, admin.id],
    );
    const mkCred = async (u) =>
      (await one("INSERT INTO webauthn_credentials(user_id,credential_id,public_key) VALUES($1,$2,'\\x00') RETURNING id",
        [u.id, `zz-authz-${u.username}`])).id;
    const creds = { user: await mkCred(user), other: await mkCred(other), admin: await mkCred(admin) };
    const mkToken = async (u, credential, recordId, { expired = false, used = false } = {}) => {
      const raw = rawToken();
      await db.query(
        `INSERT INTO biometric_tokens(user_id,record_id,credential_id,token_hash,expires_at,used_at)
         VALUES($1,$2,$3,$4, now() + $5::interval, $6)`,
        [u.id, recordId, credential, sha(raw), expired ? "-1 second" : "60 seconds", used ? new Date() : null],
      );
      return raw;
    };

    server = await startServer();
    const bearer = (u) =>
      jwt.sign({ sub: String(u.id), username: u.username }, process.env.JWT_SECRET, {
        issuer: "biolockdb", algorithm: "HS256", expiresIn: "10m",
      });

    /** Calls the API and returns the HTTP status plus the newest audit row it produced. */
    const call = async (u, method, path, token, body) => {
      const { max } = await one("SELECT coalesce(max(id),0) AS max FROM access_logs");
      const headers = { Authorization: `Bearer ${bearer(u)}`, "Content-Type": "application/json" };
      if (token !== undefined) headers["X-Biometric-Authorization"] = token;
      const res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
      const json = res.status === 204 ? null : await res.json().catch(() => null);
      const log = await one(
        `SELECT action, verification_status, access_decision, rejection_reason FROM access_logs
         WHERE id > $1 AND user_id = $2 ORDER BY id DESC LIMIT 1`,
        [max, u.id],
      );
      return { status: res.status, json, log };
    };
    const expectAudit = (name, r, status, verification, decision) =>
      check(
        r.status === status && r.log?.verification_status === verification && r.log?.access_decision === decision,
        name,
        `HTTP ${r.status}, audit ${r.log ? `${r.log.action}/${r.log.verification_status}/${r.log.access_decision}` : "none"}: ${r.json?.error ?? r.log?.rejection_reason ?? ""}`,
      );

    // ---------- protected read: invalid ----------
    const read = (u, id, token) => call(u, "POST", `/records/${id}/access`, token);
    expectAudit("read: no authorization → 403, audited failed", await read(user, ids.approved), 403, "failed", "denied");
    expectAudit("read: malformed authorization → 403, audited failed", await read(user, ids.approved, "not-a-token"), 403, "failed", "denied");
    const forged = await read(user, ids.approved, rawToken());
    expectAudit("read: forged authorization → 403, audited failed (not expired)", forged, 403, "failed", "denied");
    check(/not valid/i.test(forged.json?.error ?? ""), "read: forged authorization message says it is not valid", forged.json?.error);
    const stolen = await mkToken(other, creds.other, ids.approved);
    expectAudit("read: another user's authorization → 403, audited failed", await read(user, ids.approved, stolen), 403, "failed", "denied");
    const otherRecord = await mkToken(user, creds.user, ids.unapproved);
    const wrong = await read(user, ids.approved, otherRecord);
    expectAudit("read: authorization for a different record → 403, audited failed", wrong, 403, "failed", "denied");
    check(/different record/i.test(wrong.json?.error ?? ""), "read: wrong-record message names the cause", wrong.json?.error);
    const used = await mkToken(user, creds.user, ids.approved, { used: true });
    const replay = await read(user, ids.approved, used);
    expectAudit("read: already-used authorization → 403, audited failed", replay, 403, "failed", "denied");
    check(/already used/i.test(replay.json?.error ?? ""), "read: replay message says already used", replay.json?.error);

    // ---------- protected read: expired ----------
    const expired = await read(user, ids.approved, await mkToken(user, creds.user, ids.approved, { expired: true }));
    expectAudit("read: expired authorization → 403, audited expired", expired, 403, "expired", "denied");
    check(/expired/i.test(expired.json?.error ?? ""), "read: expired message says expired", expired.json?.error);

    // ---------- protected read: valid ----------
    const valid = await mkToken(user, creds.user, ids.approved);
    const ok = await read(user, ids.approved, valid);
    expectAudit("read: valid authorization → 200, audited verified/granted", ok, 200, "verified", "granted");
    check(ok.json?.record?.record_data?.secret === 7 && ok.json?.verified === true, "read: valid authorization returns the protected data");
    check((await one("SELECT used_at IS NOT NULL AS used FROM biometric_tokens WHERE token_hash=$1", [sha(valid)])).used,
      "read: valid authorization is consumed");
    expectAudit("read: replaying the consumed authorization → 403, audited failed", await read(user, ids.approved, valid), 403, "failed", "denied");

    // ---------- verified, then refused by the record policy ----------
    const noApproval = await mkToken(user, creds.user, ids.unapproved);
    expectAudit("read: valid authorization without approval → 403, audited verified/denied",
      await read(user, ids.unapproved, noApproval), 403, "verified", "denied");
    check((await one("SELECT used_at IS NULL AS unused FROM biometric_tokens WHERE token_hash=$1", [sha(noApproval)])).unused,
      "read: refused read does not consume the authorization (rolled back)");

    // ---------- admin update / delete ----------
    const path = `/records/${ids.adminTarget}`;
    const edit = {
      record_name: `ZZAUTHZ-ADMIN-${tag}`, category: "TEST", sensitivity_level: "sensitive", customer_id: customer,
      record_data: { secret: 8 },
    };
    expectAudit("update: protected data without authorization → 403, audited failed",
      await call(admin, "PUT", path, undefined, edit), 403, "failed", "denied");
    expectAudit("update: expired authorization → 403, audited expired",
      await call(admin, "PUT", path, await mkToken(admin, creds.admin, ids.adminTarget, { expired: true }), edit), 403, "expired", "denied");
    expectAudit("delete: forged authorization → 403, audited failed",
      await call(admin, "DELETE", path, rawToken()), 403, "failed", "denied");
    expectAudit("delete: no authorization → 403, audited failed",
      await call(admin, "DELETE", path), 403, "failed", "denied");
    const updated = await call(admin, "PUT", path, await mkToken(admin, creds.admin, ids.adminTarget), edit);
    check(updated.status === 200, "update: valid authorization → 200", `HTTP ${updated.status}`);
    check((await one("SELECT record_data->>'secret' AS s FROM records WHERE id=$1", [ids.adminTarget])).s === "8",
      "update: protected data changed in PostgreSQL");
    const deleted = await call(admin, "DELETE", path, await mkToken(admin, creds.admin, ids.adminTarget));
    check(deleted.status === 204, "delete: valid authorization → 204", `HTTP ${deleted.status}`);
    check(!(await one("SELECT 1 AS x FROM records WHERE id=$1", [ids.adminTarget])), "delete: record removed from PostgreSQL");
    const deletionLog = await one(
      "SELECT verification_status, access_decision FROM access_logs WHERE record_id=$1 AND user_id=$2 AND access_decision='granted' ORDER BY id DESC LIMIT 1",
      [ids.adminTarget, admin.id],
    );
    check(deletionLog?.verification_status === "verified", "delete: verified deletion audited as verified", JSON.stringify(deletionLog));

    // ---------- audit log integrity ----------
    const tamper = await db.query("UPDATE access_logs SET access_decision='granted' WHERE id=(SELECT max(id) FROM access_logs)")
      .then(() => null, (error) => error);
    check(tamper?.code === "BL403", "audit: log rows remain append-only", tamper?.message ?? "update accepted");
    const leaked = await one(
      "SELECT count(*)::int AS n FROM access_logs WHERE user_id = ANY($1) AND (details::text LIKE '%secret%' OR rejection_reason LIKE '%secret%')",
      [[user.id, other.id, admin.id]],
    );
    check(leaked.n === 0, "audit: no record contents written to the log", `${leaked.n} rows`);
  } finally {
    if (server) server.kill();
    await db.query("DELETE FROM records WHERE customer_id = $1 OR record_name LIKE $2", [`ZZAUTHZ-${tag}`.toUpperCase(), `ZZAUTHZ-%-${tag}`]);
    await db.query("DELETE FROM customer_accounts WHERE customer_id = $1", [`ZZAUTHZ-${tag}`.toUpperCase()]);
    await db.query("DELETE FROM users WHERE username LIKE $1", [`zz\\_authz\\_%\\_${tag}`]);
    await db.end();
  }
  console.log(results.join("\n"));
  console.log(`\n${passed} passed, ${failed} failed. Temporary users and records removed; audit rows kept (append-only).`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => {
  console.error("Test run aborted:", error.message);
  process.exitCode = 1;
});
