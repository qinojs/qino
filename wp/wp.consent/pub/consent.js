const dataEl = document.getElementById("qino-data");
const data = dataEl ? JSON.parse(dataEl.textContent || "{}") : {};
const cfg = data.wpConsent;
const csrf = data.qino?.csrfToken || "";

if (cfg) {
  /** Activate blocked <script type="text/plain" data-wp-consent="..."> tags after consent. */
  const activateScripts = (all) => {
    document.documentElement.dataset.wpConsent = all ? "necessary analytics marketing external" : "necessary";
    if (!all) return;
    for (const el of document.querySelectorAll('script[type="text/plain"][data-wp-consent]')) {
      const run = document.createElement("script");
      for (const a of el.attributes) if (a.name !== "type" && a.name !== "data-wp-consent") run.setAttribute(a.name, a.value);
      run.textContent = el.textContent;
      el.replaceWith(run);
    }
  };

  const record = (accepted) => {
    activateScripts(accepted);
    if (!cfg.logUrl) return;
    fetch(cfg.logUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({
        version: cfg.version,
        choices: { necessary: true, analytics: accepted, marketing: accepted, external: accepted },
      }),
    }).catch(() => {});
  };

  const banner = document.querySelector("u2-cookiebanner");
  if (banner) {
    banner.addEventListener("u2-cookiebanner-accept", () => record(true));
    banner.addEventListener("u2-cookiebanner-decline", () => record(false));
  }

  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-wp-consent-open]")) return;
    e.preventDefault();
    localStorage.removeItem("u2-cookiebanner");
    location.reload();
  });
}
