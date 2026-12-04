// Operator password reset, for example to rotate a password that has been exposed.
//
//   npm run user:reset-password -- <username or email>
//
// The new password is read from a hidden prompt (or the first line of piped stdin), never from
// command-line arguments, so it does not end up in shell history or process listings. It must
// meet the same rules as sign-up and differ from the current password. The change is written to
// the audit log as 'password_reset'. Uses DATABASE_ADMIN_URL (owner connection), like db:setup.
//
// Sessions that are already signed in stay valid until their token expires (JWT_EXPIRES_IN,
// default 2 hours). To end them at once, disable and re-enable the account in Admin → Users.
import "dotenv/config";
import readline from "node:readline";
import bcrypt from "bcrypt";
import pg from "pg";
import { newPassword } from "../src/lib/validate.js";

const identity = process.argv[2];
if (!identity) {
  console.error("Usage: npm run user:reset-password -- <username or email>");
  process.exit(1);
}
if (!process.env.DATABASE_ADMIN_URL) {
  console.error("Set DATABASE_ADMIN_URL in backend/.env (see backend/.env.example).");
  process.exit(1);
}

/** Reads one line without echoing it on a terminal; reads the first stdin line when piped. */
function readSecret(prompt) {
  if (!process.stdin.isTTY) {
    return new Promise((resolve) => {
      let data = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => (data += chunk));
      process.stdin.on("end", () => resolve(data.split(/\r?\n/)[0]));
    });
  }
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let prompted = false;
    rl._writeToOutput = (text) => {
      if (!prompted) {
        rl.output.write(text);
        prompted = true;
      }
    };
    rl.question(prompt, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

const client = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await client.connect();
try {
  const { rows } = await client.query(
    "SELECT id, username, password_hash FROM users WHERE lower(username) = lower($1) OR lower(email) = lower($1)",
    [identity],
  );
  const user = rows[0];
  if (!user) throw new Error(`No user with username or email "${identity}".`);

  const password = await readSecret(`New password for ${user.username}: `);
  if (process.stdin.isTTY && (await readSecret("Repeat the new password: ")) !== password)
    throw new Error("The passwords do not match. Nothing was changed.");
  try {
    newPassword(password, { usernameValue: user.username });
  } catch (error) {
    throw new Error(`${error.message} Nothing was changed.`);
  }
  if (await bcrypt.compare(password, user.password_hash))
    throw new Error("Choose a password different from the current one. Nothing was changed.");

  const hash = await bcrypt.hash(password, 12);
  await client.query("BEGIN");
  await client.query("UPDATE users SET password_hash = $1 WHERE id = $2", [hash, user.id]);
  await client.query(
    `INSERT INTO access_logs (user_id, target_user_id, action, verification_status, access_decision, details)
     VALUES (NULL, $1, 'password_reset', 'not_required', 'granted', '{"source": "operator script"}')`,
    [user.id],
  );
  await client.query("COMMIT");
  console.log(`Password for ${user.username} changed and audited. Existing sessions end when their token expires.`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
