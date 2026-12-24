import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import api from "./nodeApi.ts";
import { formLine, formOfVars, forms, list } from "./render.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, {
    en: "Form entries",
    de: "Formular-Einträge",
    fr: "Entrées de formulaire",
    it: "Voci dei moduli",
  });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

/* Entries of the site's forms. Forms are found by their module, so new ones appear automatically.
   Visibility follows the form's access rights. */
async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const app = node.app, { t } = app;
  vars = { ...ctx.req.query, ...vars }; // ?form=… picks a form, so it can be linked to
  const all = await forms(app);
  if (!all.length) {
    return html.async`<div class=u2-card>
      <div class=-head>${t`Form entries`}</div>
      <div>${t`This site has no form yet.`}</div>
    </div>`;
  }
  vars.form ||= all[0].id;
  const [self, active] = await Promise.all([node.page().then((p) => p.url()), formOfVars(app, vars)]);

  return html.async`<div class=u2-flex>
    <div class=u2-card>
        <div class=-head>${t`Forms`}</div>
        <table class=u2-table>
          <tr><th>${t`Form`}<th>${t`Entries`}<th>
          ${all.map((form) => formLine(app, form, form.id === active?.id, self))}
        </table>
    </div>

    <div class=u2-card>
        <div class=-head>${t`Entries`}</div>
        <div class=u2-flex style="align-items:baseline">
            <input type=search data-search placeholder="${t`Search`}…">
            <label><input type=checkbox data-spam> ${t`Show spam`}</label>
            <u2-menubutton>
              <button type=button>${t`Export`} ▾</button>
              <menu>
                <li><button data-export=xlsx>Excel</button>
                <li><button data-export=csv>CSV</button>
              </menu>
            </u2-menubutton>
        </div>
        <table class=u2-table cms-part=list>${list(node, { vars })}</table>
    </div>
</div>`;
}

export const cms = {
  node: {
    access: 1,
    js: ["pub/main.js"],
    css: ["pub/main.css"],
    render,
    parts: { list },
    api,
  },
};
