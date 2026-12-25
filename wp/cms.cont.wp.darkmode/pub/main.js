const KEY = "wp_color_scheme";
const MODES = ["light dark", "dark", "light"];
const ICONS = {
  "light dark": '<svg width=16 height=16 viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=2><circle cx="12" cy="12" r="9"/><path d="M12 3v18a9 9 0 0 0 0-18Z" fill="currentColor"/></svg>',
  dark: '<svg width=16 height=16 viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=2><path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79Z"/></svg>',
  light: '<svg width=16 height=16 viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=2><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
};
const LABELS = { "light dark": "Auto", dark: "Dark", light: "Light" };

const apply = (mode) => {
  document.documentElement.style.colorScheme = mode;
  document.documentElement.dataset.theme = mode === "light dark" ? "auto" : mode;
  for (const btn of document.querySelectorAll(".wp-darkmode")) {
    btn.innerHTML = `${ICONS[mode]}<span class=-label>${LABELS[mode]}</span>`;
  }
};

let mode = MODES[0];
try { mode = localStorage.getItem(KEY) || mode; } catch { /* storage blocked: for this page only */ }
if (mode !== MODES[0] && MODES.includes(mode)) apply(mode);

document.addEventListener("click", (e) => {
  const btn = e.target.closest(".wp-darkmode");
  if (!btn) return;
  mode = MODES[(MODES.indexOf(mode) + 1) % MODES.length];
  apply(mode);
  try { localStorage.setItem(KEY, mode); } catch { /* as above */ }
});
