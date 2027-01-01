# task

Tasks: what someone has to do, by when. A task can have tasks below it (`parent_id`), to any depth;
there is no second kind.

```ts
import * as task from "@qino/qino/task";

const id = await task.add(app, usrId, { title: "Renew domain", due: "2026-12-24" });
await task.set(app, usrId, id, { done: true });
await task.set(app, usrId, id, { parent_id: parentId }); // move it below parentId; 0 is the top
await task.set(app, usrId, id, { usr_id: otherId });     // hand it to someone who may edit it
await task.set(app, usrId, id, { start: "2027-01-13" }); // to be done then, not before
await task.set(app, usrId, id, { prepend: "<p>Done so far: …</p>" }); // above the description, which stays
await task.set(app, usrId, id, { answer: "Yes", done: true }); // answer it, if it asks something (`ask`)
await task.claim(app, usrId, id);          // take one nobody is responsible for; of several at once, one gets it
await task.set(app, usrId, id, { repeat: "FREQ=YEARLY" }); // done then moves its due a year on
await task.grant(app, usrId, id, grpId, task.EDIT);      // share it with a group of theirs, and the tasks below it; 0 takes it back
await task.people(app, usrId, id);         // who may edit it, and so be responsible
await task.depend(app, usrId, id, otherId); // blocked until the other one, anywhere, is done; false as the last takes it back
await task.dependencies(app, usrId, id);   // the ones it depends on, open or done
await task.tasks(app, usrId);              // the open ones they see, the due first, then the oldest
await task.find(app, usrId, { usr_id: usrId, ready: true }); // { total, tasks }: theirs to be done now, the most urgent first, 50 at a time
await task.find(app, usrId, { below: id, search: "domain" }); // below this one, at any depth, with these words in the title, description or answer
await task.above(app, usrId, id);          // the ones above it, from the top down, and which have something to read (noted)
await task.remove(app, usrId, id);         // with the tasks below it
await task.restore(app, usrId, id);        // and back again, for 30 days
await task.recent(app, usrId);             // what changed last, by whom, from what to what: added, done, deleted and all, the latest first
await task.link(app, usrId, id, "Ada");    // a link for someone without a login: { id, token }
```

Access: `usr_id` is who is responsible for a task, they may edit it. Groups get access in `task_access`,
so far only 2 (`EDIT`). Access reaches the tasks below and only adds, so a user's access to a task is the
highest on it or a task above it. When a user is deleted, the tasks only they saw go, the others stay with
`usr_id` 0.

A task can depend on others, anywhere (`task_dependency`): it is blocked while one of them is open. That is never stored, `tasks()`
tells it as `blocked`. It holds for the task itself, not for the ones below it. A blocked one can't be claimed, but still be marked done by hand.
An answer to wait for is a task too, e.g. one the customer is responsible for. A circle is refused. A deleted task blocks nothing,
and a repeating one, done once, lets go of what depended on it.

A task with `ask` is a question: the title asks, the description says what there is to know, `usr_id` is who decides. `ask` is a
JSON Schema of the answer, a text so far:

| `ask` | |
| --- | --- |
| `{}` | any text |
| `{ "examples": ["In autumn", "Now"] }` | suggestions, one click each, or any other text |
| `{ "enum": ["Yes", "No"] }` | only these |

The first one is the one recommended. `{ "enum": [] }` leaves nothing to answer: it makes an ordinary task of it again.
By hand, a task is made a question in its details (`cms.cont.my.tasks`). `answer` is plain text and holds once the task is done; done without one, nothing was decided.
It holds for the tasks that depend on the question: `dependencies()` tells it, so it stands in one place, however many need it.
What holds for tasks yet to come belongs in the description of the one above them.

`changed` and `changed_by` tell when a task last changed and by whom, `created_by` who added it. A deleted task is only
marked (`deleted`), with the ones below it, and in no list but `recent()`; a daily `cron` job deletes it for good after `KEEP`.

`task_log` holds what was changed: a row per field, with its old and new value (of a description only a hash). What one user
changes about a field within an hour is one row, and none if it is back to what it was; what the maker of a task fills in
within an hour is part of adding it, but for an answer. It is written in the background and kept for 90 days.

A link gives whoever has it access to one task and the ones below it, no login needed. Behind it stands a guest, an
ordinary user in a group of its own: they show by the link's name, can be responsible, and go with the link when it is
taken back. The link signs them in for the tasks only, nothing else of the app, and without a cookie. `cms.cont.my.tasks`
has the page it leads to (`task/link?token=…`): plain, with what is for them marked, and nothing of how the work is
organised (estimates, priorities, when someone last worked on it; the API still tells). What a guest adds is for the one
responsible for the shared task. The token is stored as a hash, so the url is shown once.

`start` is for what is to be done then and not earlier, a date: until then the task rests (`rests()`), it can't be claimed and
is not in the lists of what to do now. `due` is by when; without one, `start` counts for the urgency and the calendar. A repeating task
moves both on, as many days apart as they were.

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

API (`/api/task`, signed-in users, the tasks they see): `GET tasks` (`{ total, tasks }`, the most urgent first, 50 unless `?max` says, up to 200, from `?offset` on; `?usr_id`, `?ready`, `?parent_id`, `?below`, `?search`, `?done`; what is not set is left out, and the description, `noted` tells if there is one; `open` counts the open tasks below, `parent_title` names the one above), `POST tasks`, `GET task/:task` (with the ones `above` it, its `dependencies` with their answers, and how many are `open` below),
`PATCH task/:task`, `DELETE task/:task`, `POST task/:task/restore`, `GET tasks/recent`, `GET`/`POST task/:task/links`, `DELETE task/:task/links/:link`, `POST task/:task/claim`, `PUT`/`DELETE task/:task/dependencies/:dependency`, `GET task/:task/people`, `GET task/:task/access`, `PUT task/:task/access/:grp`, `GET stream` (server-sent events: a sign each time one of them
changes, for the browser; `watch(fn, signal)` in `pub/watch.js` listens to it, one connection per page).

The page block `cms.cont.my.tasks` shows them as a tree to work on, `cms.cont.my.tasks.focus` the signed-in user's own,
the most urgent first, in plain markup; in both a question is answered at its checkbox (`replies()` in `pub/reply.js`), `cms.cont.my.tasks.recent` what last happened, with deleted ones to restore.
`cms.cont.tasks.remote` shows a task of another site by its link, in a frame: the tasks stay there, nothing is copied.
[task.notify](../task.notify/) tells users when they are made responsible, or a task they added is done.

## AI agents

Agents need nothing of their own here: a task has all it takes to follow what they do.

- **What is done now** is the first open step below a task, **how far** it is the steps done, **what came out** a step's description.
- **What to mind** may stand in a task above: `task_task_get` names those (`above`), as far as the agent sees them,
  and which have a description or an answer to read (`noted`), once however many tasks below it one works on.
- **A question** is a task below with `ask`, the one to answer responsible for it: it shows in their `cms.cont.my.tasks.focus`,
  answered there with a click or a text, which marks it done.
- **Stuck?** Beside who is at a step stands when something last happened there.
- **Who** is the user responsible. An agent outside (Claude Code, Codex, …) works through [mcp](../../module/mcp/USAGE.md)
  as a user of its own, with its own API key, in a group the tasks are shared with. One that acts with someone's
  rights, as [ai.agent](../../module/ai.agent/) does, shows as them.

What to tell an agent, e.g. in its `AGENTS.md` or `CLAUDE.md`:

> Your tasks are in the qino MCP server. Work on those you are responsible for (`task_tasks_get` with `usr_id` "me" and `ready`), or take one no one is
> (`usr_id` 0) with `task_task_claim_post`; on a 409 pick another. Before you start, read it with `task_task_get`, and
> each task above it (`above`) with `noted` 1 you have not read yet: what it says holds for yours too. Add your steps as tasks below it, mark each done as you finish it, with
> what came out in its description. If you need a decision, add it as a task below with `ask` (your recommendation first) and make the person who decides
> responsible (`usr_id`), and let each task that needs the answer depend on it (`task_task_dependencies_put`); go on once it is done, reading
> your task tells the answer. Done without an answer is no yes. Says the answer what holds from now on, put that in the description of the task above it concerns. Leave blocked tasks (`blocked` 1) and those whose `start` is yet to come. At the end put what came out above its description (`prepend`)
> and mark the task itself done.
