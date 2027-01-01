import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { t } from "@qino/pub/t.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.groups", (el) => {
  const nid = Number(cms.el.nid(el));
  const { node, alert } = nodePanel(el);
  const itemId = (target) => target.closest("[itemid]")?.getAttribute("itemid");

  const onMemberResult = async (r, onOk) => {
    if (r?.error) return alert(r.error);
    if (!r) return alert(await t`Action failed.`);
    await onOk?.();
  };

  el.addEventListener("click", (e) => {
    const del = e.target.closest(".-delete button");
    if (del) {
      const tr = del.closest("[itemid]");
      node.api.post({ delete: itemId(del) }).then((ok) => { if (ok) tr.remove(); });
      return;
    }
    const rm = e.target.closest(".-members .-remove");
    if (rm) {
      const tr = rm.closest("tr");
      node.api.post({ set_usr: itemId(rm), usr_id: rm.dataset.usr, add: 0 })
        .then((r) => onMemberResult(r, () => tr.remove()));
    }
  });

  // save the group's own fields on change, not those of the member form or a row widget
  el.addEventListener("change", (e) => {
    const field = e.target.closest(".-detail [name]");
    const id = field && itemId(field);
    if (!id) return;
    node.api.post({ save: id, name: field.name, value: field.type === "checkbox" ? field.checked : field.value });
  });

  // detail: add a member, found by name or known by the address
  const addForm = el.querySelector("[data-add-member]");
  addForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const grp = itemId(addForm), usr = addForm.usr.value;
    const r = await node.api.post(usr.includes("@") ? { add_email: grp, email: usr } : { set_usr: grp, usr_id: usr, add: 1 });
    await onMemberResult(r, () => cms.reloadNode(nid, { id: grp }));
  });
});
