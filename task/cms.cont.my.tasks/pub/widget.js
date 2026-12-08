/* Panel widget: which task the block shows the tasks below of, or a new one for it. */
import { html } from "@qino/pub/html.js";
import { api } from "@qino/pub/api.js";
import { t as translate } from "@qino/pub/t.js";
import { cms } from "@qino/m/cms/pub/js/cms.js";

const t = translate.in("cms.cont.my.tasks");

export default async function (widget, { node, signal }) {
  const ref = api.cms.node(node.id);
  const [settings, list] = await Promise.all([ref.settings.get({}, { signal }), api.task.get({}, { signal })]);
  const now = Number(settings.task ?? 0);
  // to choose from: the open tasks one sees that have tasks below, as a tree, the one set even if it isn't among them;
  // mostly a page gets a branch of its own, so making one comes first
  const below = Map.groupBy(list, (task) => list.some((up) => up.id === task.parent_id) ? task.parent_id : 0);
  const options = [], current = list.find((task) => task.id === now);
  const walk = (parent, depth) => {
    for (const task of below.get(parent) ?? []) {
      if (below.has(task.id) || task.id === now) options.push([task.id, "\u2003".repeat(depth) + task.title]);
      walk(task.id, depth + 1);
    }
  };
  walk(0, 0);
  if (now && !options.some(([id]) => id === now)) options.push([now, `#${now}`]);

  await widget.html`<div>
    ${now ? "" : html.async`<button type=button data-create>${t`New task for this page`}</button>`}
    ${options.length ? html.async`<label>${t`Show the tasks below`}
      <select data-task>
        <option value=0>${t`All of one's tasks`}</option>
        ${options.map(([id, title]) => html`<option value=${id} ${id === now ? "selected" : ""}>${title}</option>`)}
      </select>
    </label>` : ""}
    ${current ? html.async`<label>${t`Title of the task`} <input data-title required value="${current.title}"></label>` : ""}
  </div>`;
  const show = async () => {
    widget.reload();
    await cms.reloadNode(node.id);
  };
  widget.on("change", "[data-task]", async (select) => {
    await ref.settings.task.put({ value: Number(select.value) }, { signal });
    await show();
  });
  widget.on("change", "[data-title]", async (input) => {
    const title = input.value.trim();
    if (!title) return void (input.value = current.title); // a task keeps a title
    await api.task[now].patch({ title }, { signal });
    await show();
  });
  widget.on("click", "[data-create]", async () => {
    await ref.api.post({ create: true }, { signal });
    await show();
  });
}
