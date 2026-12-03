const dataEl = document.getElementById("qino-data");
const data = dataEl ? JSON.parse(dataEl.textContent || "{}") : {};
const cfg = data.wpLock;
const csrf = data.qino?.csrfToken || "";

if (cfg) {
  let banner = null;
  const ping = async (takeover = false) => {
    const res = await fetch(cfg.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({ pageId: cfg.pageId, takeover }),
    }).then((r) => r.json()).catch(() => null);
    if (!res) return;
    if (res.locked) {
      if (!banner) {
        banner = document.createElement("div");
        banner.setAttribute("role", "alert");
        banner.style.cssText = "position:fixed;bottom:1rem;right:1rem;z-index:9999;padding:.75rem 1rem;background:#fff3cd;color:#664d03;border:1px solid #ffecb5;border-radius:.375rem;display:flex;gap:.75rem;align-items:center";
        document.body.append(banner);
      }
      banner.innerHTML = "";
      const span = document.createElement("span");
      span.textContent = `Currently being edited by ${res.username}.`;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "Take over";
      btn.addEventListener("click", () => ping(true));
      banner.append(span, btn);
    } else if (banner) {
      banner.remove();
      banner = null;
    }
  };
  ping();
  const timer = setInterval(() => ping(), 45_000);
  globalThis.addEventListener("beforeunload", () => {
    clearInterval(timer);
    fetch(cfg.endpoint, {
      method: "DELETE",
      keepalive: true,
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({ pageId: cfg.pageId }),
    }).catch(() => {});
  });
}
