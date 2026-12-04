import { useSyncExternalStore } from "react";

// Colour theme: the user's preference ("system", "light" or "dark") is kept in localStorage;
// "system" follows the device setting. public/theme-init.js applies the same rule before the
// first paint, so the page never flashes the wrong theme.
const STORAGE_KEY = "biolock-theme";
const PREFERENCES = ["system", "light", "dark"];
const THEME_COLOR = { dark: "#0b1220", light: "#f3f5f9" };
const media = window.matchMedia("(prefers-color-scheme: light)");
const listeners = new Set();

function storedPreference() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return PREFERENCES.includes(value) ? value : "system";
  } catch {
    return "system";
  }
}

const resolve = (preference) => ({
  preference,
  theme: preference === "system" ? (media.matches ? "light" : "dark") : preference,
});

let state = resolve(storedPreference());

function apply() {
  document.documentElement.dataset.theme = state.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[state.theme]);
}

function update(preference) {
  state = resolve(preference);
  apply();
  listeners.forEach((listener) => listener());
}

media.addEventListener("change", () => {
  if (state.preference === "system") update("system");
});
// Keep other open tabs in step.
window.addEventListener("storage", (event) => {
  if (event.key === STORAGE_KEY) update(storedPreference());
});
apply();

export function setThemePreference(preference) {
  if (!PREFERENCES.includes(preference)) return;
  try {
    if (preference === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, preference);
  } catch {
    // Storage unavailable (private mode): the choice still applies to this page.
  }
  update(preference);
}

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Returns { preference, theme, setPreference }; theme is the resolved "light" or "dark". */
export function useTheme() {
  const current = useSyncExternalStore(subscribe, () => state);
  return { ...current, setPreference: setThemePreference };
}
