import { useState } from "react";
import { Code2, LayoutList } from "lucide-react";
import { formatCurrency, formatNumber, humanize } from "../lib/format";
import { KeyValue } from "../Components/ui";

const yesNo = (value) => (value === 1 || value === true || value === "1" ? "Yes" : value === 0 || value === false || value === "0" ? "No" : value);
const currency = (value) => formatCurrency(value);

// Layout for the banking transaction dataset (see backend/scripts/import-banking-csv.js).
const SECTIONS = [
  {
    title: "Transaction",
    fields: [
      ["transaction_id", "Transaction ID"],
      ["transaction_date", "Date"],
      ["transaction_time", "Time"],
      ["transaction_type", "Type"],
      ["transaction_direction", "Direction"],
      ["transaction_amount", "Amount", currency],
      ["transaction_status", "Status"],
      ["channel", "Channel", (value) => String(value).replace(/_/g, " ")],
      ["merchant_category", "Merchant category"],
    ],
  },
  {
    title: "Account",
    fields: [
      ["customer_id", "Customer ID"],
      ["account_type", "Account type"],
      ["account_balance", "Balance after transaction", currency],
      ["state", "State"],
      ["kyc_status", "KYC status"],
    ],
  },
  {
    title: "Credit",
    fields: [
      ["credit_score", "Credit score", formatNumber],
      ["has_loan", "Active loan", yesNo],
      ["loan_type", "Loan type"],
      ["emi_amount", "EMI amount", currency],
    ],
  },
  {
    title: "Risk",
    fields: [["is_fraud", "Flagged as fraud", yesNo]],
  },
];
const KNOWN = new Set(SECTIONS.flatMap((section) => section.fields.map(([key]) => key)).concat("transaction_hour"));

const display = (value) =>
  value === null || value === undefined || value === ""
    ? "—"
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);

/** Renders a record's payload as labelled fields, with an optional raw JSON view. */
export default function RecordContent({ data }) {
  const [raw, setRaw] = useState(false);
  const payload = data && typeof data === "object" ? data : {};
  const isBanking = "transaction_id" in payload || "transaction_amount" in payload;
  const extra = Object.keys(payload).filter((key) => !isBanking || !KNOWN.has(key));

  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <div className="segmented" role="group" aria-label="Record view">
          <button type="button" aria-pressed={!raw} onClick={() => setRaw(false)}>
            <LayoutList size={14} aria-hidden="true" /> Fields
          </button>
          <button type="button" aria-pressed={raw} onClick={() => setRaw(true)}>
            <Code2 size={14} aria-hidden="true" /> JSON
          </button>
        </div>
      </div>
      {raw ? (
        <pre className="code-block">{JSON.stringify(payload, null, 2)}</pre>
      ) : (
        <div className="data-sections">
          {isBanking &&
            SECTIONS.map((section) => {
              const items = section.fields
                .filter(([key]) => key in payload)
                .map(([key, label, format]) => [label, payload[key] == null ? "—" : format ? format(payload[key]) : display(payload[key])]);
              return items.length ? (
                <section className="data-section" key={section.title}>
                  <h4>{section.title}</h4>
                  <KeyValue items={items} />
                </section>
              ) : null;
            })}
          {extra.length > 0 && (
            <section className="data-section">
              <h4>{isBanking ? "Other fields" : "Fields"}</h4>
              <KeyValue items={extra.map((key) => [humanize(key), display(payload[key])])} />
            </section>
          )}
          {!Object.keys(payload).length && <p className="muted text-sm">This record has no stored fields.</p>}
        </div>
      )}
    </div>
  );
}
