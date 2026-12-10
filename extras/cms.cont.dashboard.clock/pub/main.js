import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("cont.dashboard.clock", (el, { signal }) => {
  const timeEl = el.querySelector(".-time");
  const dateEl = el.querySelector(".-date");
  if (!timeEl || !dateEl) return;

  const seconds = el.hasAttribute("data-seconds");
  const locale = el.closest("[lang]")?.getAttribute("lang") || undefined;
  const timeZone = el.dataset.tz || undefined;
  const timeFmt = new Intl.DateTimeFormat(locale, {
    hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), timeZone,
  });
  const dateFmt = new Intl.DateTimeFormat(locale, {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone,
  });

  const step = seconds ? 1000 : 60_000;
  let timer;

  const tick = () => {
    const now = new Date();
    timeEl.textContent = timeFmt.format(now);
    timeEl.dateTime = now.toISOString();
    dateEl.textContent = dateFmt.format(now);
    clearTimeout(timer);
    timer = setTimeout(tick, step - (now.getTime() % step) + 20);
  };

  tick();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); }, { signal });
  signal.addEventListener("abort", () => clearTimeout(timer));
});
