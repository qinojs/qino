# task.notify

Tells a user about a task, if someone else (a person, an agent, a guest with a link)

- makes them responsible for it: also how an agent asks a question, or
- has done one they added, with the answer if it was a question.

It goes by the first channel that reaches them: `messaging.webpush`, `messaging.telegram`, `messaging.email`. Without
one, nothing is sent. Who changes the task doesn't wait for it, and what one does oneself is not told.

| Setting | Meaning |
| --- | --- |
| `url` | The page with `cms.cont.my.tasks`, e.g. `https://example.com/tasks`: messages then link to the task's details |
