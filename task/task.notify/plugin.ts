import { htmlToText, send, userChannels } from "@qino/qino/messaging";
import { access, EDIT, person } from "@qino/qino/task";

import type { App, DbEvents } from "@qino/qino";

const NAME = "task.notify";
/** The channels to tell by, the first that reaches the user: what shows at once, then mail. */
const CHANNELS = ["webpush", "telegram", "email"];
/** How much of a description a message holds. */
const GIST = 500;

export const settingsSchema = { properties: {
  url: { type: "string", default: "", description: "The page with the tasks (cms.cont.my.tasks), as a full address: messages link to the task there" },
} };

/** Tell `usrId` of a task: `asked` to do it, or that it is done. */
async function tell(app: App, usrId: number, id: number, by: number, asked: boolean) {
  if (await access(app, usrId, id) < EDIT) return; // no longer theirs to see
  const [task, reach, users, page] = await Promise.all([
    app.db.row`SELECT title, description, answer FROM task WHERE id = ${id}`,
    userChannels(app, usrId),
    app.db.query`SELECT id, username, given_name, family_name, lang FROM usr WHERE id IN (${usrId}, ${by})`,
    app.settings[NAME].url,
  ]);
  const channel = CHANNELS.map((name) => reach.find((c) => c.name === name)).find(Boolean);
  if (!task || !channel) return;
  const of = (id: number) => users.find((u) => Number(u.id) === id) ?? {};
  const lang = String(of(usrId).lang ?? "") || undefined, who = person(of(by)).name;
  const [title, from] = await app.t.with({ ns: NAME, lang }, () =>
    Promise.all([asked ? app.t`For you: ${task.title}` : app.t`Done: ${task.title}`, app.t`From ${who}`]));
  const url = page ? `${page}#task=${id}` : "", push = channel.name === "webpush"; // a push opens it itself
  const text = [who && from, !asked && task.answer, htmlToText(String(task.description ?? "")).slice(0, GIST), !push && url].filter(Boolean).join("\n\n");
  await send(app, channel, { usr: usrId }, { title, text: text || title, ...push && url ? { url } : {} });
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.db.on("table:update-after", ({ table, id, data }: DbEvents["table:update-after"]) => {
    const by = Number(data.changed_by);
    if (table.name !== "task" || !by) return;
    // not awaited: who changes a task doesn't wait for the message
    (async () => {
      const to = Number(data.usr_id ?? 0);
      if (to && to !== by) await tell(app, to, Number(id), by, true);
      if (!data.done) return;
      const from = Number(await app.db.one`SELECT created_by FROM task WHERE id = ${Number(id)}` ?? 0);
      if (from && from !== by) await tell(app, from, Number(id), by, false);
    })().catch((e) => console.error("[task.notify]", e));
  }, { signal });
}
