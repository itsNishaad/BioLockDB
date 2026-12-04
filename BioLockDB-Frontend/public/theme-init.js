// Applies the saved colour theme before the first paint (see src/hooks/useTheme.js).
(function () {
  var theme;
  try {
    var saved = localStorage.getItem("biolock-theme");
    theme =
      saved === "light" || saved === "dark"
        ? saved
        : window.matchMedia("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark";
  } catch {
    theme = "dark";
  }
  document.documentElement.setAttribute("data-theme", theme);
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "light" ? "#f3f5f9" : "#0b1220");
})();
