import { CheckCircle2, CircleSlash, Info } from "lucide-react";
import { actionLabel, describeDetails } from "../lib/labels";
import { formatDateTime, formatRelative } from "../lib/format";

/** Compact list of audit events (granted, denied or informational). */
export default function ActivityList({ events, empty = "No activity yet." }) {
  if (!events.length) return <p className="muted text-sm" style={{ padding: "16px 20px" }}>{empty}</p>;
  return (
    <ul className="list">
      {events.map((event) => {
        const denied = event.access_decision === "denied";
        const granted = event.access_decision === "granted";
        const Icon = denied ? CircleSlash : granted ? CheckCircle2 : Info;
        const detail = event.rejection_reason || describeDetails(event);
        return (
          <li className="list-item" key={event.id}>
            <span className={`list-icon${denied ? " list-icon--danger" : granted ? " list-icon--success" : ""}`}>
              <Icon size={16} aria-hidden="true" />
            </span>
            <div className="list-item-main">
              <span className="cell-primary">
                {actionLabel(event.action)}
                {event.record_name ? ` · ${event.record_name}` : event.record_id ? ` · record #${event.record_id}` : ""}
                <span className="sr-only">{denied ? " (denied)" : granted ? " (granted)" : ""}</span>
              </span>
              {detail && <span className="cell-meta cell-clamp">{detail}</span>}
            </div>
            <time className="subtle" dateTime={event.created_at} title={formatDateTime(event.created_at)} style={{ whiteSpace: "nowrap" }}>
              {formatRelative(event.created_at)}
            </time>
          </li>
        );
      })}
    </ul>
  );
}
