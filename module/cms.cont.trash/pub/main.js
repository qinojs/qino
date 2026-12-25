import { api } from "@qino/pub/api.js";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("cont.trash", (el) => {

  const dialog = el.querySelector('.-preview');
  if (!dialog) return;
  const iframe = dialog.querySelector('iframe');

  dialog.addEventListener('click', e => e.target === dialog && dialog.close());
  iframe.addEventListener('load', () => {
    try {
      iframe.contentDocument.addEventListener('keydown', e => e.key === 'Escape' && dialog.close());
    } catch { /* cross-origin */ }
  });

  /** Dims the card while `action` runs; it stays usable if that fails. */
  const dim = async (item, action) => {
    item.style.opacity = '.4';
    try { return await action(api.cms.node(Number(item.dataset.id))); }
    catch (e) { item.style.opacity = ''; throw e; }
  };
  const remove = async (item) => { await dim(item, (node) => node.delete()); item.remove(); };

  el.querySelector('.-list').addEventListener('click', async e => {
    const item = e.target.closest('.-item');
    if (!item) return;
    if (e.target.closest('.-remove')) {
      await remove(item);
    } else if (e.target.closest('.-restore')) {
      const { url } = await dim(item, (node) => node.restore.post());
      location.href = url;
    } else {
      iframe.src = item.dataset.url;
      dialog.showModal();
    }
  });

  el.querySelector('.-removeAll')?.addEventListener('click', async function () {
    this.disabled = true;
    try { for (const item of el.querySelectorAll('.-item')) await remove(item); }
    finally { this.disabled = false; }
  });

});
