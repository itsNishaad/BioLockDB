import "dotenv/config";
import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import pg from "pg";

const { Client } = pg;
const csvPath = resolve(
  process.argv[2] || "../indian_banking_transactions.csv",
);
if (!process.env.DATABASE_ADMIN_URL)
  throw new Error(
    "Set DATABASE_ADMIN_URL to the PostgreSQL schema-owner connection.",
  );

function parseCsvLine(line) {
  const fields = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted && char === '"' && line[i + 1] === '"') {
      field += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      fields.push(field);
      field = "";
    } else {
      field += char;
    }
  }
  fields.push(field);
  if (quoted) throw new Error("CSV has an unterminated quoted field.");
  return fields;
}

const numericFields = new Set([
  "transaction_amount",
  "account_balance",
  "credit_score",
  "has_loan",
  "emi_amount",
  "is_fraud",
  "transaction_hour",
]);
const required = [
  "transaction_id",
  "customer_id",
  "transaction_date",
  "transaction_time",
  "transaction_type",
  "transaction_amount",
  "is_fraud",
];
const client = new Client({ connectionString: process.env.DATABASE_ADMIN_URL });
await client.connect();

let count = 0;
let batch = [];

async function flush() {
  if (!batch.length) return;
  const values = [];
  const tuples = batch.map((row, index) => {
    const start = index * 8;
    values.push(
      row.transaction_id,
      row.transaction_type,
      row.is_fraud === 1 ? "highly_sensitive" : "sensitive",
      JSON.stringify(row),
      row.customer_id,
      row.transaction_id,
      row.transaction_date,
      row.transaction_time,
    );
    return `($${start + 1},$${start + 2},$${start + 3},$${start + 4}::jsonb,$${start + 5},$${start + 6},($${start + 7}::date+$${start + 8}::time) AT TIME ZONE 'Asia/Kolkata')`;
  });
  await client.query("BEGIN");
  try {
    await client.query(
      `INSERT INTO records(record_name,category,sensitivity_level,record_data,customer_id,external_id,created_at) VALUES ${tuples.join(",")} ON CONFLICT(external_id) WHERE external_id IS NOT NULL DO UPDATE SET category=EXCLUDED.category,sensitivity_level=EXCLUDED.sensitivity_level,record_data=EXCLUDED.record_data,customer_id=EXCLUDED.customer_id,created_at=EXCLUDED.created_at,updated_at=now()`,
      values,
    );
    await client.query("COMMIT");
    count += batch.length;
    if (count % 10000 === 0) console.log(`Imported ${count} rows...`);
    batch = [];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

try {
  const lines = createInterface({
    input: createReadStream(csvPath, { encoding: "utf8" }),
    crlfDelay: Infinity,
  });
  let headers;
  for await (const line of lines) {
    if (!headers) {
      headers = parseCsvLine(line.replace(/^\uFEFF/, ""));
      const missing = required.filter((name) => !headers.includes(name));
      if (missing.length)
        throw new Error(
          `CSV is missing required columns: ${missing.join(", ")}`,
        );
      continue;
    }
    if (!line.trim()) continue;
    const cells = parseCsvLine(line);
    if (cells.length !== headers.length)
      throw new Error(
        `Malformed CSV row near imported row ${count + batch.length + 2}.`,
      );
    const row = Object.fromEntries(
      headers.map((name, index) => [name, cells[index]]),
    );
    for (const name of numericFields) {
      if (name in row) row[name] = row[name] === "" ? null : Number(row[name]);
    }
    if (
      !row.transaction_id ||
      !row.customer_id ||
      !Number.isFinite(row.is_fraud)
    )
      throw new Error(
        `Invalid transaction data near row ${count + batch.length + 2}.`,
      );
    batch.push(row);
    if (batch.length >= 1000) await flush();
  }
  await flush();
  console.log(`Import complete: ${count} CSV rows processed.`);
} finally {
  await client.end();
}
