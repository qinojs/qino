import { html } from "@qino/qino";
import { status } from "@qino/qino/cron";
import * as u2 from "@qino/qino/u2";

import type { App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

type JobStatus = Awaited<ReturnType<typeof status>>[number];

/** active / running / failed, as shown in the card head and the dashboard widget. */
export function counts(jobs: JobStatus[]) {
  let active = 0, running = 0, failed = 0;
  for (const job of jobs) if (job.active) {
    active++;
    if (job.running) running++;
    if (job.failures) failed++;
  }
  return { active, running, failed };
}

export async function render(node: Node): Promise<HtmlString> {
  const app = node.app, { t } = app, jobs = await status(app);
  return html.async`<div class=u2-card>
    <div class=-head>
      <span>${t`Cron jobs`}</span>
      <small cms-part=summary>${renderSummary(app, jobs)}</small>
      <button type=button data-run-due>${t`Run due jobs`}</button>
      <button type=button data-refresh>${t`Refresh`}</button>
    </div>
    <u2-table cms-part=list>${renderJobs(app, jobs)}</u2-table>
  </div>`;
}

export async function list(node: Node): Promise<HtmlString> {
  return renderJobs(node.app, await status(node.app));
}

export async function summary(node: Node): Promise<HtmlString> {
  return renderSummary(node.app, await status(node.app));
}

function renderSummary({ t }: App, jobs: JobStatus[]) {
  const { active, running, failed } = counts(jobs);
  return html.async`<b>${active}</b> ${t`active jobs`} · ${running} ${t`running`} · ${failed} ${t`failed`}`;
}

export function renderJobs(app: App, jobs: JobStatus[]): Promise<HtmlString> {
  const t = app.t;
  return html.async`<table class="u2-table -jobs -Sticky">
    <thead><tr>
      <th>${t`Job`}
      <th>${t`Schedule`}
      <th>${t`State`}
      <th>${t`Next run`}
      <th>${t`Last started`}
      <th>${t`Last finished`}
      <th>${t`Last success`}
      <th>${t`Duration`}
      <th>${t`Failures`}
      <th>
    <tbody>${jobs.map((job) => renderRow(app, job))}
  </table>`;
}

async function renderRow(app: App, job: JobStatus) {
  const due = job.active && !job.running && job.nextRun <= Date.now() / 1000;
  const [state, stateColor] = await stateInfo(app, job, due);
  const error = job.lastError ? html.async`<details><summary>${app.t`Last error`}</summary><div class=-error>${job.lastError}</div></details>` : "";
  const action = job.active
    ? html.async`<button type=button data-run-job="${job.id}" ${job.running ? "disabled" : ""}
        u2-confirm="${app.t`Run this job now?`}">${app.t`Run now`}</button>`
    : "";

  return html.async`<tr ${job.active ? "" : "data-inactive"}>
    <td><code>${job.id}</code>
    <td>${cadence(job)}
    <td class=-state><span class=u2-badge style="--color:${stateColor}">${state}</span>${error}
    <td>${u2.el.time(job.nextRun, { second: true })}
    <td>${u2.el.time(job.lastStarted, { second: true })}
    <td>${u2.el.time(job.lastFinished, { second: true })}
    <td>${u2.el.time(job.lastSuccess, { second: true })}
    <td>${job.durationMs == null ? "–" : `${job.durationMs} ms`}
    <td>${job.failures}
    <td>${action}`;
}

async function stateInfo(app: App, job: JobStatus, due: boolean) {
  const t = app.t;
  if (!job.active) return [await t`inactive`, "var(--gray)"] as const;
  if (job.running) return [await t`running`, "var(--blue)"] as const;
  if (job.failures) return [await t`failed`, "var(--red)"] as const;
  if (due) return [await t`due`, "var(--orange)"] as const;
  return [await t`waiting`, "var(--green)"] as const;
}

function cadence(job: JobStatus) {
  if (!job.active) return "–";
  const every = typeof job.every === "number" ? duration(job.every) : job.every;
  const at = typeof job.every === "number" ? "" : ` · at ${atText(job)}`;
  const jitter = job.jitter ? ` · jitter ±${duration(job.jitter)}` : "";
  return html`<code>every ${every}${at}${jitter}</code><br><small>timeout ${duration(job.timeout!)}</small>`;
}

function atText(job: JobStatus) {
  const at = job.at ?? {};
  const two = (value: number | undefined) => String(value ?? 0).padStart(2, "0");
  if (job.every === "hour") return `:${two(at.minute)}:${two(at.second)}`;
  const time = `${two(at.hour)}:${two(at.minute)}:${two(at.second)}`;
  return job.every === "week" ? `${at.weekday ?? "monday"} ${time}` : time;
}

function duration(seconds: number) {
  if (!seconds) return "0s";
  const parts = [];
  for (const [unit, size] of [["d", 86400], ["h", 3600], ["m", 60], ["s", 1]] as const) {
    const value = Math.floor(seconds / size);
    if (value) parts.push(`${value}${unit}`);
    seconds %= size;
  }
  return parts.join(" ");
}
