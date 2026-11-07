import logo from "../assets/BioLockDB Biometric Logo.png";

export default function Brand({ compact = false }) {
  return (
    <div className={`brand${compact ? " brand-compact" : ""}`}>
      <img
        className="brand-logo"
        src={logo}
        alt="BioLockDB — Biometric-Gated Row-Level Access"
      />
    </div>
  );
}
