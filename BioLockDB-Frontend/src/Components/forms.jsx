import { useId, useState } from "react";
import { Check, Eye, EyeOff } from "lucide-react";
import { passwordChecks } from "../lib/password";

/** Labelled form control. Pass `as="select"` or `as="textarea"` for other controls. */
export function Field({ label, hint, error, optional, as: Control = "input", className = "", children, ...props }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const controlClass = Control === "select" ? "select" : Control === "textarea" ? "textarea" : "input";
  return (
    <div className={`field ${className}`}>
      <label className="field-label" htmlFor={id}>
        {label}
        {optional && <span className="optional">Optional</span>}
      </label>
      <Control
        id={id}
        className={controlClass}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(" ") || undefined}
        {...props}
      >
        {children}
      </Control>
      {hint && !error && (
        <span className="field-hint" id={hintId}>
          {hint}
        </span>
      )}
      {error && (
        <span className="field-error" id={errorId}>
          {error}
        </span>
      )}
    </div>
  );
}

export function PasswordField({ label = "Password", hint, error, ...props }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="input-group">
        <input
          id={id}
          className="input"
          type={visible ? "text" : "password"}
          aria-invalid={error ? true : undefined}
          {...props}
        />
        <button
          type="button"
          className="input-addon"
          onClick={() => setVisible((value) => !value)}
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
        >
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>
      {hint && !error && <span className="field-hint">{hint}</span>}
      {error && <span className="field-error">{error}</span>}
    </div>
  );
}

export function PasswordRules({ password, username }) {
  return (
    <ul className="password-rules" aria-label="Password requirements">
      {passwordChecks(password, username).map((rule) => (
        <li key={rule.label} className={rule.met ? "met" : ""}>
          <Check size={13} aria-hidden="true" />
          {rule.label}
          <span className="sr-only">{rule.met ? " (met)" : " (not met)"}</span>
        </li>
      ))}
    </ul>
  );
}
