document.addEventListener("click", (e) => {
  const btn = e.target.closest(".wp-oembed > .-facade > .-load");
  if (!btn) return;
  const fig = btn.closest(".wp-oembed");
  const src = fig?.dataset.src;
  if (!src) return;
  const iframe = document.createElement("iframe");
  iframe.src = src;
  iframe.title = fig.dataset.title || "Embedded media";
  iframe.loading = "lazy";
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.allowFullscreen = true;
  fig.replaceChildren(iframe);
});
