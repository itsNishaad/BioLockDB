import logo from "../assets/biolockdb-logo.png";
import mark from "../assets/biolockdb-mark.png";

/** The BioLockDB logo (cleaned and resized from the repository's original logo asset). */
export default function Brand({ size = "md", markOnly = false }) {
  return (
    <span className={`brand${size !== "md" ? ` brand--${size}` : ""}`}>
      <img src={markOnly ? mark : logo} alt="BioLockDB" />
    </span>
  );
}
