# task

Tasks: what someone has to do, by when. A task can have tasks below it (`parent_id`), to any depth;
there is no second kind.

```ts
import * as task from "@qino/qino/task";

const id = await task.add(app, usrId, { title: "Renew domain", due: "2026-12-24" });
await task.set(app, usrId, id, { done: true });
await task.set(app, usrId, id, { parent_id: parentId }); // move it below parentId; 0 is the top
await task.set(app, usrId, id, { usr_id: otherId });     // hand it to someone who may edit it
await task.claim(app, usrId, id);          // take one nobody is responsible for; of several at once, one gets it
await task.set(app, usrId, id, { repeat: "FREQ=YEARLY" }); // done then moves its due a year on
await task.grant(app, usrId, id, grpId, task.EDIT);      // share it with a group of theirs, and the tasks below it; 0 takes it back
await task.people(app, usrId, id);         // who may edit it, and so be responsible
await task.tasks(app, usrId);              // the open ones they see, the due first, then the oldest
await task.remove(app, usrId, id);         // with the tasks below it
```

Access: `usr_id` is who is responsible for a task, they may edit it. Groups get access in `task_access`,
so far only 2 (`EDIT`). Access reaches the tasks below and only adds, so a user's access to a task is the
highest on it or a task above it. When a user is deleted, the tasks only they saw go, the others stay with
`usr_id` 0.

`due` is a date or a timestamp as the `calendar` module reads them; the open tasks one sees show there as a
calendar source, a date as a whole day, a timestamp as a moment. A timestamp in a time zone may come without its
offset, `2026-12-24T09:00[Europe/Zurich]`: it is stored with it.

`repeat` is an RRULE (RFC 5545), read by the `calendar` module. Marking a repeating task done moves its due to
the next time after both its due and today, and leaves the tasks below it as they are; once the rule ends, it
is done. A `COUNT` is lowered by the times used, so it counts the whole series. A repeating timestamp needs its time zone, `2026-12-24T09:00+01:00[Europe/Zurich]`. `done` is the time it was done, 0
while open; marking a task done marks the open tasks below it done too, opening it again opens only it.

`priority` is 0 (none) to `HIGH` (100), any in between, shown in three levels (`level()`), `estimate` the minutes it takes (0 none; `duration()` for `Intl.DurationFormat`). `urgency(task)` weighs a task to order
by: its due nearing on a log scale and growing while overdue, its being new (halving every 4 hours), a quick one a
little, and its priority weighed by each one above it (none halves), so a high one counts less in a low area. A due
not set comes from the nearest task above.

`description` is HTML as the editor wrote it, stored as it is: whoever shows it sanitizes it.

API (`/api/task`, signed-in users, the tasks they see): `GET tasks` (`?done`, `?parent_id`), `POST tasks`, `GET task/:task`,
`PATCH task/:task`, `DELETE task/:task`, `POST task/:task/claim`, `GET task/:task/people`, `GET task/:task/access`, `PUT task/:task/access/:grp`, `GET stream` (server-sent events: a sign each time one of them
changes, for the browser; `watch(fn, signal)` in `pub/watch.js` listens to it, one connection per page).

The page block `cms.cont.my.tasks` shows them as a tree to work on, `cms.cont.my.tasks.focus` the signed-in user's own,
the most urgent first, in plain markup.

## AI agents

Agents need nothing of their own here: a task has all it takes to follow what they do.

- **What is done now** is the first open step below a task, **how far** it is the steps done, **what came out** a step's description.
- **A question** is a task below, with the one to answer responsible for it: it shows in their `cms.cont.my.tasks.focus`.
  They write the answer in its description and mark it done.
- **Who** is the user responsible. An agent outside (Claude Code, Codex, …) works through [mcp](../../module/mcp/USAGE.md)
  as a user of its own, with its own API key, in a group the tasks are shared with. One that acts with someone's
  rights, as [ai.agent](../../module/ai.agent/) does, shows as them.

What to tell an agent, e.g. in its `AGENTS.md` or `CLAUDE.md`:

> Your tasks are in the qino MCP server. Work on those you are responsible for, or take one no one is (`usr_id` 0) with
> `task_task_claim_post`; on a 409 pick another. Add your steps as tasks below it, mark each done as you finish it, with
> what came out in its description. If you need a decision, add it as a task below and make the person who decides
> responsible (`usr_id`); go on once it is done, the answer is in its description. At the end mark the task itself done.
