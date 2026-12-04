import { Moon, Sun } from "lucide-react";
import { useTheme } from "../hooks/useTheme";

/** Switches between light and dark. The full choice, including "System", is under Profile. */
export default function ThemeToggle({ className = "icon-button" }) {
  const { theme, setPreference } = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  const label = `Switch to ${next} theme`;
  return (
    <button type="button" className={className} aria-label={label} title={label} onClick={() => setPreference(next)}>
      {theme === "dark" ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
    </button>
  );
}
