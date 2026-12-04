import { useEffect } from "react";
import { DatabaseZap, Fingerprint, ScrollText } from "lucide-react";
import Brand from "../Components/Brand";
import ThemeToggle from "../Components/ThemeToggle";

const POINTS = [
  {
    icon: DatabaseZap,
    title: "Enforced in the database",
    text: "PostgreSQL row-level security decides which records each account can see, not the browser.",
  },
  {
    icon: Fingerprint,
    title: "Verified on your own device",
    text: "Protected records open only after a fresh passkey or security-key check on a device registered to your account. Biometrics never leave that device.",
  },
  {
    icon: ScrollText,
    title: "Every access is recorded",
    text: "Granted and denied attempts are written to an append-only audit log.",
  },
];

export default function AuthLayout({ title, wide = false, children }) {
  useEffect(() => {
    document.title = `${title} · BioLockDB`;
  }, [title]);
  return (
    <div className="auth">
      <aside className="auth-aside">
        <Brand size="lg" />
        <div className="stack-lg">
          <div className="auth-headline">
            <h1>Your data. Under your control.</h1>
            <p>Biometric-gated, row-level access control for sensitive records.</p>
          </div>
          <ul className="auth-points">
            {POINTS.map(({ icon: Icon, title: pointTitle, text }) => (
              <li key={pointTitle}>
                <span className="list-icon">
                  <Icon size={18} aria-hidden="true" />
                </span>
                <span>
                  <strong>{pointTitle}</strong>
                  {text}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="auth-foot">BioLockDB · Biometric-Gated Row-Level Access Control System</p>
      </aside>
      <main className="auth-main">
        <ThemeToggle className="icon-button auth-theme-toggle" />
        <div className={`auth-card${wide ? " auth-card--wide" : ""}`}>
          <div className="auth-mobile-brand">
            <Brand />
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
