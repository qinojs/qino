# task

Tasks: what someone has to do, by when. A task can have tasks below it (`parent_id`), to any depth;
there is no second kind.

```ts
import * as task from "@qino/qino/task";

const id = await task.add(app, usrId, { title: "Renew domain", due: "2026-12-24" });
await task.set(app, usrId, id, { done: true });
await task.set(app, usrId, id, { parent_id: parentId }); // move it, last below parentId; 0 is the top
await task.tasks(app, usrId);              // open ones, the due first
await task.remove(app, usrId, id);         // with the tasks below it
```

`due` is a date or a timestamp as the `calendar` module reads them. `done` is the time it was done, 0
while open; marking a task done marks the open tasks below it done too, opening it again opens only it.

API (`/api/task`, signed-in users, their own tasks only): `GET`, `POST`, `PATCH :id`, `DELETE :id`.
