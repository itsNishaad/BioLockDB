// Database security test suite.
//
// Runs every check inside ONE transaction that is always rolled back, so it is safe to run
// against a live database: fixtures, test users and audit rows never persist.
// Requires DATABASE_ADMIN_URL (schema owner). Checks run as the restricted biolock_app role.
//
//   npm run test:db                                   # test the current schema
//   npm run test:db -- --apply-migration database/007_security_hardening.sql
//                                                     # dry-run a migration, then test it
import "dotenv/config";
import { readFile } from "node:fs/promises";
import pg from "pg";

const url = process.env.DATABASE_ADMIN_URL;
if (!url) throw new Error("Set DATABASE_ADMIN_URL (schema owner) to run database tests.");
const migrationArg = process.argv.indexOf("--apply-migration");
const migrationFile = migrationArg > -1 ? process.argv[migrationArg + 1] : null;

const client = new pg.Client({ connectionString: url });
let passed = 0;
let failed = 0;
const results = [];

function record(ok, name, detail = "") {
  if (ok) passed += 1;
  else failed += 1;
  results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
}

let savepoint = 0;
/** Runs fn as biolock_app with the given trusted context; errors are returned, not thrown. */
async function as(ctx, fn) {
  const sp = `sp_${(savepoint += 1)}`;
  await client.query(`SAVEPOINT ${sp}`);
  try {
    await client.query("SET LOCAL ROLE biolock_app");
    await client.query(
      "SELECT set_config('app.user_id',$1,true), set_config('app.user_role',$2,true), set_config('app.authorization_hash','',true)",
      [ctx ? String(ctx.id) : "", ctx ? ctx.role : ""],
    );
    const value = await fn();
    await client.query("RESET ROLE");
    await client.query(`RELEASE SAVEPOINT ${sp}`);
    return { value };
  } catch (error) {
    await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
    await client.query("RESET ROLE");
    return { error };
  }
}
const q = (sql, params) => client.query(sql, params);
const one = async (sql, params) => (await q(sql, params)).rows[0];

async function expectError(name, ctx, fn, codes) {
  const { error } = await as(ctx, fn);
  record(Boolean(error) && codes.includes(error.code), name,
    error ? `${error.code}: ${error.message}` : "no error raised");
}
async function expectValue(name, ctx, fn, check) {
  const { value, error } = await as(ctx, fn);
  if (error) return record(false, name, `${error.code}: ${error.message}`);
  const ok = check(value);
  record(ok, name, ok ? "" : `got ${JSON.stringify(value)}`);
}
const hash = (n) => n.toString(16).padStart(64, "0");

async function main() {
  await client.connect();
  await q("BEGIN");
  try {
    if (migrationFile) {
      const sql = (await readFile(migrationFile, "utf8"))
        .replace(/^\s*BEGIN;\s*$/m, "")
        .replace(/^\s*COMMIT;\s*$/m, "");
      const started = Date.now();
      await q(sql);
      results.push(`INFO  applied ${migrationFile} inside the test transaction (${Date.now() - started} ms)`);
    }

    // ---------- fixtures (maintenance session; rolled back at the end) ----------
    const mk = async (username, role) =>
      one("INSERT INTO users(full_name,username,email,password_hash,role) VALUES($1,$2,$3,'x',$4) RETURNING id,role",
        [`Test ${username}`, username, `${username}@test.invalid`, role]);
    const alice = await mk("zz_test_alice", "user");
    const bob = await mk("zz_test_bob", "user");
    const admin = await mk("zz_test_admin", "admin");
    await q("INSERT INTO customer_accounts(customer_id,user_id) VALUES('ZZTEST-A',$1),('ZZTEST-B',$2)", [alice.id, bob.id]);
    const rec = async (name, level, customer) =>
      (await one("INSERT INTO records(record_name,category,sensitivity_level,record_data,customer_id) VALUES($1,'TEST',$2,'{\"secret\":42}',$3) RETURNING id",
        [name, level, customer])).id;
    const aNormal = await rec("ZZTEST-A-NORMAL", "normal", "ZZTEST-A");
    const aSens = await rec("ZZTEST-A-SENS", "sensitive", "ZZTEST-A");
    const aHigh = await rec("ZZTEST-A-HIGH", "highly_sensitive", "ZZTEST-A");
    const bSens = await rec("ZZTEST-B-SENS", "sensitive", "ZZTEST-B");
    const bSens2 = await rec("ZZTEST-B-SENS2", "sensitive", "ZZTEST-B");
    const cred = async (userId, n) =>
      (await one("INSERT INTO webauthn_credentials(user_id,credential_id,public_key) VALUES($1,$2,'\\x00') RETURNING id",
        [userId, `zz-test-cred-${n}`])).id;
    const aliceCred = await cred(alice.id, 1);
    const bobCred = await cred(bob.id, 2);
    const adminCred = await cred(admin.id, 3);

    // ---------- metadata catalog scoping ----------
    await expectValue("catalog: user sees only assigned customers' metadata", alice,
      async () => (await one("SELECT count(*)::int n, count(*) FILTER (WHERE customer_id='ZZTEST-A')::int a FROM record_catalog")),
      (v) => v.n === 3 && v.a === 3);
    await expectValue("catalog: admin sees all metadata", admin,
      async () => (await one("SELECT count(*)::int n FROM record_catalog")).n, (n) => n >= 4);
    await expectValue("catalog: no context sees nothing", null,
      async () => (await one("SELECT count(*)::int n FROM record_catalog")).n, (n) => n === 0);

    // ---------- tiered record reads ----------
    await expectValue("records: owner reads normal record directly", alice,
      async () => (await q("SELECT record_data FROM records WHERE id=$1", [aNormal])).rowCount, (n) => n === 1);
    await expectValue("records: owner cannot read sensitive record without approval+token", alice,
      async () => (await q("SELECT 1 FROM records WHERE id=$1", [aSens])).rowCount, (n) => n === 0);
    await expectValue("records: other user cannot read normal record of another customer", bob,
      async () => (await q("SELECT 1 FROM records WHERE id=$1", [aNormal])).rowCount, (n) => n === 0);
    await expectValue("records: admin reads normal record", admin,
      async () => (await q("SELECT 1 FROM records WHERE id=$1", [aNormal])).rowCount, (n) => n === 1);
    await expectValue("records: admin cannot read sensitive payload without own token", admin,
      async () => (await q("SELECT 1 FROM records WHERE id=$1", [aSens])).rowCount, (n) => n === 0);

    // ---------- privilege escalation ----------
    await expectError("users: user cannot promote self to admin", alice,
      () => q("UPDATE users SET role='admin' WHERE id=$1", [alice.id]), ["BL403"]);
    await expectError("users: user cannot re-enable/disable self", alice,
      () => q("UPDATE users SET account_status='disabled' WHERE id=$1", [alice.id]), ["BL403"]);
    await expectValue("users: user can update own profile name", alice,
      async () => (await q("UPDATE users SET full_name='Alice Renamed' WHERE id=$1", [alice.id])).rowCount, (n) => n === 1);
    await expectValue("users: user cannot update another user's profile", alice,
      async () => (await q("UPDATE users SET full_name='Hacked' WHERE id=$1", [bob.id])).rowCount, (n) => n === 0);
    await expectError("users: admin cannot change own role", admin,
      () => q("UPDATE users SET role='user' WHERE id=$1", [admin.id]), ["BL403"]);
    await expectValue("users: admin can disable another user", admin,
      async () => (await q("UPDATE users SET account_status='disabled' WHERE id=$1", [bob.id])).rowCount, (n) => n === 1);
    {
      const sp = "sp_last_admin";
      await q(`SAVEPOINT ${sp}`);
      let err = null;
      try { await q("UPDATE users SET account_status='disabled' WHERE role='admin'"); } catch (e) { err = e; }
      await q(`ROLLBACK TO SAVEPOINT ${sp}`);
      record(err?.code === "BL409", "users: the last active administrator cannot be removed (even by owner)", err ? err.message : "no error");
    }
    {
      const sp = "sp_ci";
      await q(`SAVEPOINT ${sp}`);
      let err = null;
      try { await mk("ZZ_TEST_ALICE", "user"); } catch (e) { err = e; }
      await q(`ROLLBACK TO SAVEPOINT ${sp}`);
      record(err?.code === "23505", "users: usernames are unique case-insensitively", err ? err.message : "duplicate accepted");
    }

    // ---------- access requests ----------
    let reqSens;
    await expectValue("requests: user insert of 'approved' is forced to pending", alice, async () => {
      const r = await one("INSERT INTO access_requests(user_id,record_id,request_reason,request_status) VALUES($1,$2,'test','approved') RETURNING id,request_status", [alice.id, aSens]);
      reqSens = r.id;
      return r.request_status;
    }, (s) => s === "pending");
    await expectError("requests: duplicate pending request rejected", alice,
      () => q("INSERT INTO access_requests(user_id,record_id,request_reason) VALUES($1,$2,'again')", [alice.id, aSens]), ["23505"]);
    await expectError("requests: cannot request another customer's record", alice,
      () => q("INSERT INTO access_requests(user_id,record_id,request_reason) VALUES($1,$2,'x')", [alice.id, bSens]), ["42501"]);
    await expectError("requests: cannot request a normal record", alice,
      () => q("INSERT INTO access_requests(user_id,record_id,request_reason) VALUES($1,$2,'x')", [alice.id, aNormal]), ["42501"]);
    await expectError("requests: cannot file a request as another user", alice,
      () => q("INSERT INTO access_requests(user_id,record_id,request_reason) VALUES($1,$2,'x')", [bob.id, bSens]), ["42501"]);
    await expectError("requests: user cannot approve own request", alice,
      () => q("UPDATE access_requests SET request_status='approved' WHERE id=$1", [reqSens]), ["BL403", "42501"]);
    await expectError("tokens: user cannot issue token without approval", alice,
      () => q("SELECT issue_record_authorization($1,$2,$3)", [aSens, aliceCred, hash(1)]), ["BL403"]);
    await expectValue("requests: admin approves; decision metadata recorded", admin, async () => {
      await q("UPDATE access_requests SET request_status='approved' WHERE id=$1", [reqSens]);
      return one("SELECT decided_by::int, decided_at IS NOT NULL decided, expires_at FROM access_requests WHERE id=$1", [reqSens]);
    }, (v) => v.decided_by === Number(admin.id) && v.decided && v.expires_at === null);
    await expectError("requests: decided request cannot be re-decided", admin,
      () => q("UPDATE access_requests SET request_status='rejected' WHERE id=$1", [reqSens]), ["BL409"]);

    // ---------- tokens ----------
    await expectError("tokens: direct token insert is denied", alice,
      () => q("INSERT INTO biometric_tokens(user_id,record_id,token_hash,expires_at,credential_id) VALUES($1,$2,$3,now()+interval '1 hour',$4)", [alice.id, aSens, hash(2), aliceCred]), ["42501"]);
    await expectError("tokens: cannot issue with another user's authenticator", alice,
      () => q("SELECT issue_record_authorization($1,$2,$3)", [aSens, bobCred, hash(3)]), ["BL403"]);
    await expectValue("tokens: approved user + own authenticator → single read granted", alice, async () => {
      await q("SELECT issue_record_authorization($1,$2,$3,60)", [aSens, aliceCred, hash(4)]);
      const consumed = (await one("SELECT consume_record_authorization($1,$2) ok", [aSens, hash(4)])).ok;
      await q("SELECT set_config('app.authorization_hash',$1,true)", [hash(4)]);
      const rows = (await q("SELECT record_data FROM records WHERE id=$1", [aSens])).rowCount;
      const reuse = (await one("SELECT consume_record_authorization($1,$2) ok", [aSens, hash(4)])).ok;
      return { consumed, rows, reuse };
    }, (v) => v.consumed === true && v.rows === 1 && v.reuse === false);
    await expectValue("tokens: token is scoped to one record", alice, async () => {
      await q("SELECT issue_record_authorization($1,$2,$3,60)", [aSens, aliceCred, hash(5)]);
      return (await one("SELECT consume_record_authorization($1,$2) ok", [aNormal, hash(5)])).ok;
    }, (ok) => ok === false);
    await expectValue("tokens: another user cannot consume a stolen token", bob,
      async () => (await one("SELECT consume_record_authorization($1,$2) ok", [aSens, hash(5)])).ok, (ok) => ok === false);
    await q("INSERT INTO biometric_tokens(user_id,record_id,credential_id,token_hash,expires_at) VALUES($1,$2,$3,$4,now()-interval '1 second')",
      [alice.id, aSens, aliceCred, hash(6)]);
    await expectValue("tokens: expired token is rejected", alice,
      async () => (await one("SELECT consume_record_authorization($1,$2) ok", [aSens, hash(6)])).ok, (ok) => ok === false);

    // ---------- refusal classification (audit verification status) ----------
    // State here: hash(4) used, hash(5) valid for aSens, hash(6) expired; all Alice's.
    const expectStatus = async (name, ctx, recordId, h, expected) =>
      expectValue(name, ctx, async () => (await one("SELECT record_authorization_status($1,$2) s", [recordId, h])).s,
        (s) => s === expected);
    await expectStatus("token status: forged value → unknown", alice, aSens, hash(99), "unknown");
    await expectStatus("token status: another user's token → unknown (nothing revealed)", bob, aSens, hash(5), "unknown");
    await expectStatus("token status: token for a different record → wrong_record", alice, aNormal, hash(5), "wrong_record");
    await expectStatus("token status: replayed token → used", alice, aSens, hash(4), "used");
    await expectStatus("token status: expired token → expired", alice, aSens, hash(6), "expired");
    await expectStatus("token status: unused, in-time token → valid", alice, aSens, hash(5), "valid");
    await expectStatus("token status: empty token → missing", alice, aSens, "", "missing");
    await expectStatus("token status: no user context → missing", null, aSens, hash(5), "missing");
    await expectValue("token status: classification does not consume the token", alice,
      async () => (await one("SELECT used_at IS NULL unused FROM biometric_tokens WHERE record_id=$1 AND expires_at > now() AND used_at IS NULL", [aSens]))?.unused,
      (unused) => unused === true);
    await expectError("token status: app role still cannot read token hashes", alice,
      () => q("SELECT token_hash FROM biometric_tokens"), ["42501"]);
    await expectValue("tokens: removing an authenticator deletes its outstanding tokens", alice, async () => {
      await q("SELECT issue_record_authorization($1,$2,$3,60)", [aSens, aliceCred, hash(7)]);
      await q("DELETE FROM webauthn_credentials WHERE id=$1", [aliceCred]);
      return (await one("SELECT count(*)::int n FROM biometric_tokens WHERE credential_id=$1", [aliceCred])).n;
    }, (n) => n === 0);
    const aliceCred2 = await cred(alice.id, 4);
    await expectError("tokens: user cannot tamper with token rows", alice,
      () => q("UPDATE biometric_tokens SET expires_at=now()+interval '1 day' WHERE user_id=$1", [alice.id]), ["42501"]);

    // ---------- highly sensitive ----------
    let reqHigh;
    await as(alice, async () => {
      reqHigh = (await one("INSERT INTO access_requests(user_id,record_id,request_reason) VALUES($1,$2,'high') RETURNING id", [alice.id, aHigh])).id;
    });
    await expectValue("highly sensitive: approval gets an expiry of at most 24h", admin, async () => {
      await q("UPDATE access_requests SET request_status='approved', expires_at=now()+interval '7 days' WHERE id=$1", [reqHigh]);
      return one("SELECT expires_at <= now()+interval '24 hours' AND expires_at > now() ok FROM access_requests WHERE id=$1", [reqHigh]);
    }, (v) => v.ok === true);
    await expectValue("highly sensitive: first verified read succeeds and consumes approval", alice, async () => {
      await q("SELECT issue_record_authorization($1,$2,$3,60)", [aHigh, aliceCred2, hash(8)]);
      await one("SELECT consume_record_authorization($1,$2)", [aHigh, hash(8)]);
      await q("SELECT set_config('app.authorization_hash',$1,true)", [hash(8)]);
      const rows = (await q("SELECT 1 FROM records WHERE id=$1", [aHigh])).rowCount;
      const consumed = (await one("SELECT consumed_at IS NOT NULL c FROM access_requests WHERE id=$1", [reqHigh])).c;
      return { rows, consumed };
    }, (v) => v.rows === 1 && v.consumed === true);
    // Simulate a later transaction: the approval was consumed in the past.
    await q("UPDATE access_requests SET consumed_at=now()-interval '1 minute' WHERE id=$1", [reqHigh]);
    await expectError("highly sensitive: a consumed approval cannot authorize a second read", alice,
      () => q("SELECT issue_record_authorization($1,$2,$3)", [aHigh, aliceCred2, hash(9)]), ["BL403"]);
    await expectValue("sensitive: approval does not expire when admin set none", alice,
      async () => (await one("SELECT app_has_valid_approval($1,'sensitive') ok", [aSens])).ok, (ok) => ok === true);

    // ---------- admin step-up and writes ----------
    await expectValue("admin: own token allows reading sensitive payload", admin, async () => {
      await q("SELECT issue_record_authorization($1,$2,$3,60)", [aSens, adminCred, hash(10)]);
      await one("SELECT consume_record_authorization($1,$2)", [aSens, hash(10)]);
      await q("SELECT set_config('app.authorization_hash',$1,true)", [hash(10)]);
      return (await q("SELECT 1 FROM records WHERE id=$1", [aSens])).rowCount;
    }, (n) => n === 1);
    await expectValue("admin: cannot edit a sensitive record without a token", admin,
      async () => (await q("UPDATE records SET category='X' WHERE id=$1", [bSens])).rowCount, (n) => n === 0);
    await expectValue("admin: can raise a normal record to sensitive without verification", admin, async () => {
      await q("SELECT admin_update_record_metadata($1,'ZZTEST-A-NORMAL','TEST','ZZTEST-A','sensitive')", [aNormal]);
      return (await one("SELECT sensitivity_level FROM record_catalog WHERE id=$1", [aNormal])).sensitivity_level;
    }, (level) => level === "sensitive");
    await expectError("admin: lowering a protected classification needs fresh verification", admin,
      () => q("SELECT admin_update_record_metadata($1,'ZZTEST-B-SENS','TEST','ZZTEST-B','normal')", [bSens]), ["BL403"]);
    await expectError("admin: metadata function refuses non-admins", alice,
      () => q("SELECT admin_update_record_metadata($1,'x','TEST','ZZTEST-A','normal')", [aSens]), ["BL403"]);
    await expectValue("admin: lowering with own fresh token is allowed", admin, async () => {
      await q("SELECT issue_record_authorization($1,$2,$3,60)", [bSens, adminCred, hash(11)]);
      await one("SELECT consume_record_authorization($1,$2)", [bSens, hash(11)]);
      await q("SELECT set_config('app.authorization_hash',$1,true)", [hash(11)]);
      await q("SELECT admin_update_record_metadata($1,'ZZTEST-B-SENS','TEST','ZZTEST-B','normal')", [bSens]);
      return (await one("SELECT sensitivity_level FROM record_catalog WHERE id=$1", [bSens])).sensitivity_level;
    }, (level) => level === "normal");
    await expectValue("admin: payload edit of a protected record with own token", admin, async () => {
      await q("SELECT issue_record_authorization($1,$2,$3,60)", [aHigh, adminCred, hash(12)]);
      await one("SELECT consume_record_authorization($1,$2)", [aHigh, hash(12)]);
      await q("SELECT set_config('app.authorization_hash',$1,true)", [hash(12)]);
      return (await q("UPDATE records SET record_data='{\"secret\":43}' WHERE id=$1", [aHigh])).rowCount;
    }, (n) => n === 1);
    await expectValue("admin: create sensitive record without RETURNING, id via currval", admin, async () => {
      await q("INSERT INTO records(record_name,category,sensitivity_level,record_data,customer_id) VALUES('ZZTEST-NEW','TEST','sensitive','{}','ZZTEST-A')");
      return (await one("SELECT currval(pg_get_serial_sequence('public.records','id'))::int id")).id;
    }, (id) => id > 0);
    await expectError("admin: INSERT … RETURNING of a protected record is refused by RLS", admin,
      () => q("INSERT INTO records(record_name,category,sensitivity_level,record_data) VALUES('ZZTEST-NEW2','TEST','sensitive','{}') RETURNING id"), ["42501"]);
    await expectValue("classification: user cannot change sensitivity", alice,
      async () => (await q("UPDATE records SET sensitivity_level='normal' WHERE id=$1", [aSens])).rowCount, (n) => n === 0);

    // ---------- audit log ----------
    await expectValue("audit: admin decision logged with requester as target", admin, async () =>
      one("SELECT count(*)::int n FROM access_logs WHERE action='access_request_approved' AND target_user_id=$1 AND user_id=$2", [alice.id, admin.id]),
    (v) => v.n >= 1);
    await expectValue("audit: role/status change and record classification are logged", admin, async () =>
      one("SELECT count(*) FILTER (WHERE action='user_status_changed')::int s, count(*) FILTER (WHERE action='record_classification_changed')::int c FROM access_logs WHERE created_at = now()"),
    (v) => v.s >= 1 && v.c >= 1);
    await expectValue("audit: authenticator removal logged", alice, async () =>
      one("SELECT count(*)::int n FROM access_logs WHERE action='authenticator_removed' AND target_user_id=$1", [alice.id]),
    (v) => v.n === 1);
    await expectValue("audit: user sees only own/targeted events", alice, async () =>
      one("SELECT count(*) FILTER (WHERE user_id IS DISTINCT FROM $1 AND target_user_id IS DISTINCT FROM $1)::int foreign FROM access_logs", [alice.id]),
    (v) => v.foreign === 0);
    await expectError("audit: app role cannot update logs", admin,
      () => q("UPDATE access_logs SET access_decision='granted'"), ["42501"]);
    {
      await q("SAVEPOINT sp_audit");
      let err = null;
      try { await q("DELETE FROM access_logs WHERE id = (SELECT max(id) FROM access_logs)"); } catch (e) { err = e; }
      await q("ROLLBACK TO SAVEPOINT sp_audit");
      record(err?.code === "BL403", "audit: owner session cannot delete log rows (trigger)", err ? err.message : "deleted");
    }
    await expectError("audit: user cannot forge a log row for another user", alice,
      () => q("INSERT INTO access_logs(user_id,action,verification_status,access_decision) VALUES($1,'x','verified','granted')", [bob.id]), ["42501"]);

    // ---------- request cancellation ----------
    let reqCancel;
    await as(bob, async () => {
      reqCancel = (await one("INSERT INTO access_requests(user_id,record_id,request_reason) VALUES($1,$2,'c') RETURNING id", [bob.id, bSens2])).id;
    });
    await expectValue("requests: other user cannot cancel someone's request", alice,
      async () => (await q("UPDATE access_requests SET request_status='cancelled' WHERE id=$1", [reqCancel])).rowCount, (n) => n === 0);
    await expectValue("requests: requester can cancel pending request", bob,
      async () => (await q("UPDATE access_requests SET request_status='cancelled' WHERE id=$1", [reqCancel])).rowCount, (n) => n === 1);
    await expectError("requests: cancelled request cannot be approved", admin,
      () => q("UPDATE access_requests SET request_status='approved' WHERE id=$1", [reqCancel]), ["BL409"]);

    // ---------- query performance on real data volume ----------
    const timed = async (label, ctx, sql, params) => {
      await as(ctx, () => q(sql, params)); // warm the cache; report the second run
      const started = Date.now();
      const { error } = await as(ctx, () => q(sql, params));
      results.push(`TIME  ${label}: ${Date.now() - started} ms${error ? ` (error ${error.message})` : ""}`);
    };
    const list = "SELECT id,record_name,category,sensitivity_level,created_at FROM record_catalog r WHERE ($1::text[] IS NULL OR r.customer_id = ANY($1)) AND ($2 = '' OR starts_with(r.record_name,$2) OR starts_with(r.customer_id,$2)) ORDER BY r.created_at DESC, r.id DESC LIMIT 25 OFFSET $3";
    await timed("admin list page 1", admin, list, [null, "", 0]);
    await timed("admin list offset 10000", admin, list, [null, "", 10000]);
    await timed("admin prefix search TXN00012", admin, list, [null, "TXN00012", 0]);
    await timed("admin prefix search CUST0157", admin, list, [null, "CUST0157", 0]);
    const search = "WITH m AS MATERIALIZED (SELECT id,record_name,category,sensitivity_level,created_at FROM record_catalog r WHERE r.record_name LIKE $1 OR r.customer_id LIKE $1) SELECT *, (SELECT count(*) FROM (SELECT 1 FROM m LIMIT 10001) c) total FROM m ORDER BY created_at DESC, id DESC LIMIT 25";
    await timed("admin search via materialized CTE TXN00012%", admin, search, ["TXN00012%"]);
    await timed("admin search via materialized CTE CUST0157%", admin, search, ["CUST0157%"]);
    await timed("admin capped count (10,001)", admin, "SELECT count(*) FROM (SELECT 1 FROM record_catalog LIMIT 10001) c", []);
    await timed("admin exact count", admin, "SELECT count(*) FROM record_catalog", []);
    await timed("user list page 1", alice, list, [["ZZTEST-A"], "", 0]);
  } finally {
    await q("ROLLBACK");
    await client.end();
  }
  console.log(results.join("\n"));
  console.log(`\n${passed} passed, ${failed} failed. All changes rolled back.`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => {
  console.error("Test run aborted:", error.message);
  process.exitCode = 1;
});
