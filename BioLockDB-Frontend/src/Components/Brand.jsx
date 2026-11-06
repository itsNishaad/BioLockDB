import { ShieldCheck } from "lucide-react";
export default function Brand({ compact = false }) {
  return (
    <div className="brand">
      <span className="brand-mark">
        <ShieldCheck size={20} />
      </span>
      {!compact && (
        <span>
          BioLock<span className="brand-light">DB</span>
        </span>
      )}
    </div>
  );
}
