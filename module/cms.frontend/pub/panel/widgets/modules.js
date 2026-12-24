/* Modules the user may assign. Fetched once per page and shared by both widgets (the settings
  * widget remounts on every node switch). No signal: one widget must not cancel it for the other. */
import { api } from '@qino/pub/api.js';
import { ctx } from '@qino/pub/qino.js';

let list;

export const modules = () => list ??= api.cms.modules.get().catch((err) => {
  list = undefined; // a failed load must not stick
  throw err;
});

/** What <use> shows for a module: its icon or the default one. */
export const iconUrl = (icon) => (icon ?? ctx.moduleUrl + 'cms.frontend/pub/img/module_default.svg') + '#main';

/** Shown name: "cms.cont.text" → "text", "cms.layout.deck.1" → "deck.1", "cms.backend.cms" → "backend.cms". */
export const shortName = (name) => name.replace(/^cms\.((cont|layout)\.)?/, '');
