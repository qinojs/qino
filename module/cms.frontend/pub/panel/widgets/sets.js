/* The node's settings, through the generic settings editor. */
import '@qino/pub/SettingsEditor.mjs';

import { root } from '../../js/root.js';

root.customElementRegistry.define('settings-editor', customElements.get('settings-editor')); // the panel's registry is its own

export const lazy = true;

export default async function (widget, { node }) {
  await widget.html`<settings-editor source="/api/cms/node/${node.id}/settings"></settings-editor>`;
}
