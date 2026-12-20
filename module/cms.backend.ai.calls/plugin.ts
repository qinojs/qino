import { html } from "@qino/qino";
import { resting } from "@qino/qino/ai";
import * as u2 from "@qino/qino/u2";
import { backend } from "@qino/qino/cms.backend";

import manifest from "./manifest.json" with { type: "json" };

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;
const { uniqueColor, ageColor } = backend;
const LIMIT = 100;
const MESSAGE = 160; // characters of an error shown; all of it on hover
const number = (value: unknown) => Number(value ?? 0).toLocaleString("en-US");
const cost = (value: unknown) => value == null ? "–" : Number(value).toLocaleString("en-US", { maximumSignificantDigits: 4 });
/** A model or provider in its own color, the same everywhere, to find it again at a glance. */
const colored = (value: unknown) => html`<span style="color:${uniqueColor(value)}">${value}</span>`;
const success = (row: Record<string, unknown>) => {
  const calls = Number(row.calls), done = calls - Number(row.errors);
  return html`<progress value="${done}" max="${Math.max(1, calls)}"></progress> ${number(done)} / ${number(calls)}`;
};

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "AI calls", de: "KI-Aufrufe" });
}

async function render(node: Node) {
  const { db, t } = node.app, rest = resting(node.app);
  // skipped for now after overload or an empty account; ai tries it again when the time is up
  const [label, skipped] = await Promise.all([t`resting`, t`Skipped until`]);
  const rests = (key: number | string) => {
    const until = rest.get(key);
    return until ? html` <span class=u2-badge title="${skipped} ${new Date(until).toLocaleTimeString("en-GB")}">${label}</span>` : "";
  };
  const [usage, providers, errors] = await Promise.all([
    db.query`
    SELECT mp.id, m.name AS model, p.name AS provider, s.calls, s.errors, s.used_input, s.used_output,
      (s.used_input * mp.cost_input + s.used_output * mp.cost_output) / 1000000.0 AS estimated_cost
    FROM ai_model_provider mp
    JOIN ai_model m ON m.id = mp.model_id
    JOIN ai_provider p ON p.id = mp.provider_id
    JOIN ai_model_provider_stat s ON s.model_provider_id = mp.id
    ORDER BY s.errors DESC, m.name, p.name`,
    db.query`
    SELECT p.name AS provider, SUM(s.calls) AS calls, SUM(s.errors) AS errors, SUM(s.used_input) AS used_input, SUM(s.used_output) AS used_output,
      SUM((s.used_input * mp.cost_input + s.used_output * mp.cost_output) / 1000000.0) AS estimated_cost
    FROM ai_model_provider mp
    JOIN ai_provider p ON p.id = mp.provider_id
    JOIN ai_model_provider_stat s ON s.model_provider_id = mp.id
    GROUP BY p.name ORDER BY calls DESC, p.name`,
    db.query`
    SELECT e.time, m.name AS model, p.name AS provider, e.capability, e.message
    FROM ai_call_error e
    JOIN ai_model_provider mp ON mp.id = e.model_provider_id
    JOIN ai_model m ON m.id = mp.model_id
    JOIN ai_provider p ON p.id = mp.provider_id
    ORDER BY e.id DESC LIMIT ${LIMIT}`,
  ]);
  return html.async`<div class=u2-flex>
    <div class=u2-card>
      <div class=-head>${t`Providers`}</div>
      <table class=u2-table>
        <thead><tr>
          <th>${t`Provider`}
          <th>${t`Successful`}
          <th>${t`Errors`}
          <th>${t`Input`}
          <th>${t`Output`}
          <th>${t`Est. cost`}
        <tbody>${providers.length ? providers.map((row) => html`<tr>
          <th>${colored(row.provider)}${rests(String(row.provider))}
          <td>${success(row)}
          <td>${number(row.errors)}
          <td>${number(row.used_input)}
          <td>${number(row.used_output)}
          <td>${cost(row.estimated_cost)}`) : html.async`<tr><td colspan=6>${t`No calls yet`}`}</tbody>
      </table>
    </div>
    <div class=u2-card>
      <div class=-head>${t`Models`}</div>
      <table class=u2-table>
        <thead><tr>
          <th>${t`Model`}
          <th>${t`Provider`}
          <th>${t`Successful`}
          <th>${t`Errors`}
          <th>${t`Input`}
          <th>${t`Output`}
          <th>${t`Est. cost`}
        <tbody>${usage.length ? usage.map((row) => html`<tr>
          <th>${colored(row.model)}${rests(Number(row.id))}
          <td>${colored(row.provider)}${rests(String(row.provider))}
          <td>${success(row)}
          <td>${number(row.errors)}
          <td>${number(row.used_input)}
          <td>${number(row.used_output)}
          <td>${cost(row.estimated_cost)}`) : html.async`<tr><td colspan=7>${t`No calls yet`}`}</tbody>
      </table>
      <small>${t`Calls and errors count recent ones more (they halve daily); usage is the total. Cost is estimated from current prices and provider-reported units; not an invoice.`}</small>
    </div>
    <div class=u2-card>
      <div class=-head>${t`Recent errors`}</div>
      <table class=u2-table>
        <thead><tr>
          <th>${t`Time`}
          <th>${t`Model`}
          <th>${t`Error`}
        <tbody>${errors.length ? errors.map((row) => html`<tr>
          <td style="color:${ageColor(row.time)}; white-space:nowrap">${u2.el.time(row.time, { narrow: true })}
          <td>${colored(row.model)}<br><small>${colored(row.provider)} · ${row.capability}</small>
          <td title="${row.message}"><small>${String(row.message).length > MESSAGE ? String(row.message).slice(0, MESSAGE) + " …" : row.message}</small>`)
          : html.async`<tr><td colspan=3>${t`No errors yet`}`}</tbody>
      </table>
    </div>
  </div>`;
}

export const cms = { node: { access: 1, render } };
