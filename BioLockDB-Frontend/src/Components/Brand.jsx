import logo from "../assets/biolockdb-logo.png";
import mark from "../assets/biolockdb-mark.png";
import logoLight from "../assets/biolockdb-logo-light.png";
import markLight from "../assets/biolockdb-mark-light.png";

/**
 * The BioLockDB logo (cleaned and resized from the repository's original logo asset). The light
 * variant has dark lettering; CSS shows the one that matches the active theme.
 */
export default function Brand({ size = "md", markOnly = false }) {
  return (
    <span className={`brand${size !== "md" ? ` brand--${size}` : ""}`}>
      <img className="brand-on-dark" src={markOnly ? mark : logo} alt="BioLockDB" />
      <img className="brand-on-light" src={markOnly ? markLight : logoLight} alt="BioLockDB" />
    </span>
  );
}
