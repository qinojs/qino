# task

Tasks: what someone has to do, by when. A task with tasks below it (`parent_id`) is a project — there
is no second kind.

```ts
import * as task from "@qino/qino/task";

const id = await task.add(app, usrId, { title: "Renew domain", due: "2026-12-24" });
await task.set(app, usrId, id, { done: true });
await task.tasks(app, usrId);              // open ones, the due first
await task.remove(app, usrId, id);         // with the tasks below it
```

`due` is a date or a timestamp as the `calendar` module reads them. `done` is the time it was done, 0
while open.

API (`/api/task`, signed-in users, their own tasks only): `GET`, `POST`, `PATCH :id`, `DELETE :id`.
