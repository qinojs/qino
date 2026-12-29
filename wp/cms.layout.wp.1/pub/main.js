// Multi-level navigation enhancement: touch/keyboard submenu toggles, Escape / outside-click close, viewport flip.
const navRoot = document.getElementById("head-nav");

if (navRoot) {
  const CHEVRON = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';

  const flipIfNeeded = (li) => {
    const sub = li.querySelector(":scope > ul");
    if (!sub) return;
    li.removeAttribute("data-flip");
    const rect = sub.getBoundingClientRect();
    if (rect.width && (rect.right > innerWidth - 8 || rect.left < 8)) li.setAttribute("data-flip", "");
  };

  const desktop = matchMedia("(width >= 48rem)");
  const setOpen = (btn, open) => {
    btn.setAttribute("aria-expanded", String(open));
    if (open && desktop.matches) flipIfNeeded(btn.parentElement);
  };

  const closeWithin = (scope, except) => {
    for (const btn of scope.querySelectorAll('.-sub-toggle[aria-expanded=true]')) {
      if (!btn.parentElement.contains(except)) setOpen(btn, false);
    }
  };

  for (const li of navRoot.querySelectorAll("li.cmsHasSub")) {
    const link = li.querySelector(":scope > a");
    if (!link || !li.querySelector(":scope > ul") || li.querySelector(":scope > .-sub-toggle")) continue;
    const btn = Object.assign(document.createElement("button"), {
      type: "button",
      className: "u2-unstyle -sub-toggle",
      innerHTML: CHEVRON,
    });
    btn.setAttribute("aria-label", link.textContent.trim());
    link.after(btn);
    setOpen(btn, !desktop.matches && li.classList.contains("cmsInside"));

    btn.addEventListener("click", () => {
      const open = btn.getAttribute("aria-expanded") !== "true";
      closeWithin(li.parentElement, open ? btn : null);
      if (open) setOpen(btn, true);
    });
    link.addEventListener("pointerenter", (e) => {
      if (!desktop.matches || e.pointerType !== "mouse") return;
      closeWithin(li.parentElement, btn);
      setOpen(btn, true);
    });
    li.addEventListener("pointerleave", () => {
      if (desktop.matches && !li.contains(document.activeElement)) closeWithin(li);
    });
  }

  navRoot.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const open = e.target.closest("li:has(> .-sub-toggle[aria-expanded=true])");
    if (!open) return;
    e.preventDefault();
    closeWithin(open);
    open.querySelector(":scope > .-sub-toggle").focus();
  });

  navRoot.addEventListener("focusout", (e) => {
    if (e.relatedTarget) closeWithin(navRoot, e.relatedTarget);
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[popovertarget=head-nav]")) closeWithin(navRoot, e.target);
  });
  navRoot.addEventListener("beforetoggle", (e) => {
    if (e.newState === "closed") closeWithin(navRoot);
  });
}
