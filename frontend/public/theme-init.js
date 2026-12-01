// Runs before first paint so the page never flashes the wrong theme.
// Lives in its own file (not inline) so the CSP can forbid inline scripts.
(function () {
  try {
    var saved = localStorage.getItem("gf-theme");
    var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  } catch {
    document.documentElement.dataset.theme = "light";
  }
})();
