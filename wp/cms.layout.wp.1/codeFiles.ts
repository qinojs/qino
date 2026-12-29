import { fileURLToPath } from "node:url";
import { fs } from "@qino/qino";
import { moduleTemplate } from "@qino/qino/cms.templateParser";

import type { Node } from "@qino/qino/cms";

const INITIAL_CSS = `/* Site styles. Identity and Customizer supply colors, font, width and radius until overridden here. */
html {
  /* --color: #1e3a5f; */
  /* --font-1: system-ui, sans-serif; */
  /* --width: 75rem; */
}
#container.wp-layout {
  #head {}
  #body {}
  #foot {}
}
`;

const read = (source: URL) => source.protocol === "file:" ? fs.text(fileURLToPath(source)) : fetch(source).then((r) => {
  if (!r.ok) throw new Error(`Cannot read ${source}: ${r.status}`);
  return r.text();
});

/** The app-wide layout files: shared by every page using cms.layout.wp.1. */
export function codeFiles(node: Node) {
  const template = moduleTemplate(node.module!);
  return {
    html: template.file,
    css: template.css,

    /** The site's copy once, on first edit; a file deleted later stays deleted and falls back. */
    create: () => template.create(INITIAL_CSS),

    /** The site's file, else its starting point. */
    async read(key: "html" | "css") {
      if (await fs.isFile(this[key])) return fs.text(this[key]);
      return key === "css" ? INITIAL_CSS : read(template.shipped);
    },

    /** Opening a missing file in the editor writes its starting point first. */
    async open(key: "html" | "css") {
      if (await fs.isFile(this[key], { ttl: 0 })) return;
      await fs.mkdir(this[key].replace(/[^/]+$/, ""));
      await fs.write(this[key], await this.read(key), { createNew: true }).catch((e) => { if (e.code !== "EEXIST") throw e; });
    },
  };
}
