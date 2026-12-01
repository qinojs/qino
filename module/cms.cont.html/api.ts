import { Access, ConflictError, NotFoundError, fs, s, unixTime } from "@qino/qino";
import { WRITE, cms } from "@qino/qino/cms";

import { codeFiles } from "./codeFiles.ts";

import type { ApiTree, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const content = s.object({ content: s.string().describe("Complete file content") });
const rendered = s.string().describe("Rendered HTML of the node after saving");
// editing the node edits its code: it runs in the app origin, so a site that does not trust a group
// with that lowers cms.cont.html for it (module rules, cms.accessRules)
const CODE_ACCESS = {
  access: Access.USER,
  guard: ({ node }: { node: Node }, ctx: Ctx) => node.access(ctx.user).then((access) => access >= WRITE),
};

const codeFile = (key: "src" | "css" | "js", label: string) => ({
  get: {
    description: `Open the ${label}, with examples for new nodes.`,
    ...CODE_ACCESS,
    output: content,
    execute: async ({ node }: { node: Node }) => {
      const files = codeFiles(node);
      await files.create(key);
      return { content: await fs.text(files[key]) };
    },
  },
  put: {
    description: `Save the ${label}. Open first to see the examples.`,
    ...CODE_ACCESS,
    input: content,
    output: rendered,
    execute: async ({ node, content }: { node: Node; content: string }, ctx: Ctx) => {
      const files = codeFiles(node);
      await files.create();
      await fs.write(files[key], content);
      ctx.app.assetRev = Math.max(unixTime(), ctx.app.assetRev + 1); // css/js live under pub/, so their url has to change
      return String(await node.html()); // tobi: does rendering node.html() for a CSS/JS file make sense, or does it only waste tokens?
    },
  },
});

export function nodeApi(module: string): ApiTree {
  return {
    node: {
      ":node": {
        paramSchema: s.number().describe(`ID of a node using the ${module} module`),
        resolve: async (id: number, ctx: Ctx) => {
          const node = await cms(ctx.app).node(id);
          if (!node.exists()) throw new NotFoundError(`Node ${id} not found`);
          if (node.vs.module !== module) throw new ConflictError(`Node ${id} does not use ${module}`);
          return node;
        },
        codefiles: {
          html: codeFile("src", "HTML template"),
          css: codeFile("css", "CSS"),
          js: codeFile("js", "JavaScript"),
        },
      },
    },
  };
}
