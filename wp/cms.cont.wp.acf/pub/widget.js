import { api } from "@qino/pub/api.js";
import { t } from "@qino/pub/t.js";

import { el } from "../../wp.acf/pub/controls.mjs";

export const lazy = true;

export default async function (widget, { node, signal }) {
  const ref = api.cms.node(node.id);
  const [groups, settings, select, localBlock, localPage, global, apply, saved, groupLabel, sourceLabel, title] = await Promise.all([
    ref.api.post({ do: "groups" }, { signal }),
    ref.settings.get({}, { signal }),
    t`Select a field group`, t`This block`, t`This page`, t`Global options`, t`Apply`, t`Changes saved`, t`Field Group`, t`Values from`, t`Custom Fields`,
  ]);
  widget.head = title;
  if (!groups.length) {
    await widget.html`<p>${t`Create a field group in Custom Fields (ACF) first.`}</p>`;
    return;
  }
  const group = el("select", { required: true });
  group.add(new Option(select, ""));
  for (const item of groups) group.add(new Option(item.title, item.key));
  group.value = settings.group || "";
  const source = el("select");
  const local = settings.block && !settings.usePostMeta ? localBlock : localPage;
  function sources() {
    const selected = groups.find(item => item.key === group.value);
    source.replaceChildren(new Option(local, ""));
    for (const page of selected?.options ?? []) source.add(new Option(page.title, page.post_id));
    if (!selected?.options.length) source.add(new Option(global, "options"));
    if (settings.options && group.value === settings.group) {
      const prefix = settings.post_id || "options";
      if (![...source.options].some(o => o.value === prefix)) source.add(new Option(prefix, prefix));
      source.value = prefix;
    } else if (group.value !== settings.group && selected?.optionsOnly && selected.options.length === 1) source.selectedIndex = 1;
  }
  sources();
  group.onchange = sources;
  const submit = el("button", {}, apply);
  const result = el("output");
  const form = el("form", { className: "u2-stack" },
    el("label", { className: "u2-stack" }, groupLabel, group),
    el("label", { className: "u2-stack" }, sourceLabel, source),
    el("div", { className: "u2-flex" }, submit, result));
  form.oninput = () => result.textContent = "";
  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      const next = { ...settings, group: group.value, options: !!source.value, post_id: source.value === "options" ? "" : source.value };
      await ref.settings.put({ value: next }, { signal });
      Object.assign(settings, next);
      result.textContent = saved;
    } catch (error) { result.textContent = error.message; }
    finally { submit.disabled = false; }
  };
  widget.replaceChildren(form);
}
