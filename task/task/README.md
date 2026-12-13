# task

Tasks: what someone has to do, by when. A task can have tasks below it (`parent_id`), to any depth;
there is no second kind.

```ts
import * as task from "@qino/qino/task";

const id = await task.add(app, usrId, { title: "Renew domain", due: "2026-12-24" });
await task.set(app, usrId, id, { done: true });
await task.set(app, usrId, id, { parent_id: parentId }); // move it below parentId; 0 is the top
await task.set(app, usrId, id, { usr_id: otherId });     // hand it to someone who may edit it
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
`PATCH task/:task`, `DELETE task/:task`, `GET task/:task/people`, `GET task/:task/access`, `PUT task/:task/access/:grp`.

The page block `cms.cont.my.tasks` shows them as a tree to work on, `cms.cont.my.tasks.focus` the signed-in user's own,
the most urgent first, in plain markup.
