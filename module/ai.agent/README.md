# ai.agent

An agent is someone anyone can talk to: a role and the tools of the api it may use. In a
session it acts with the rights of the user it talks with, so it can never do more than that user.

```ts
import { Agent, Session } from "@qino/qino/ai.agent";

const agent = await Agent.create(app, { system: "You lead the website project.", tools: ["cms_*"] });
const session = await agent.start(usrId);
const { text } = await session.ask("What is still open?");
await session.ask("Do the first one."); // knows what came before
await new Session(app, session.id).ask("And then?"); // later, e.g. from the browser
```

- **What it is told first:** where it is and how it exists (`situation`: its id and the session's, the app's url, many
  sessions with shared memories, the user's rights), then its role (`## Your role`) and its memories.
- **Sessions** are fresh starts of the same agent. Each keeps everything exactly
  (`ai_session_message`): questions, answers, tool calls and results; what the model was given
  (role with memories, tool definitions, prefer) as a message of role `start`; failures as messages
  of role `error`; neither is sent as it is. What was sent is never changed, only added to, while
  the provider's cache keeps it (prompt cache). The start is renewed (what changed meanwhile: role,
  memories, tools) only where that cache is lost anyway: after an hour without a message, and once
  the history was cut (compaction). A tool taken from the agent meanwhile no longer runs.
- **Notes:** `session.note(content)` tells the agent something without asking (the model gets it as a
  `system` message in the history). While a turn is on its way it reads it with the next step, else
  before the next question; notes waiting together come as one message, the time first.
- **The time** comes as a note before a question or a step of a turn, once 5 minutes passed since it
  was told last (`Now: 2026-10-10T21:40+02:00`); what the user said stays as it is.
- **One turn after the other** per session: a message waits for the answer to the one before.
  `session.cancel()` stops the one on its way; after an hour it is cancelled anyway, so a stream
  that never ends cannot keep the session. What a cancelled step said so far stays, marked
  "(interrupted)"; a tool call it had not finished is lost.
- **Talking live:** `session.live(sdp)` gives the agent a voice (ai's `live`): a live model with its
  role, memories, tools and the last messages. A big task it hands over with `delegate_task` to
  itself in writing (`ask`), whose stronger model does it. What is said and done is kept in the
  session as in writing.
- **Memories** are short facts that belong to the agent and outlast its sessions: everyone who
  talks with it shares them. They are always in its context, the strongest first; with the tools
  `memories_post` (also to replace one by its id) and `memories_delete`, which every agent has, it keeps them up
  to date itself. What it renews stays strong, the rest fades (`score`, a half-life of a month).
- **Search** by meaning: its memories and the messages of all its sessions, with anyone, are
  embedded in the background (`ai.embed`, where there is a collection); the tool `search_post` finds
  them. A memory it finds grows stronger, as recalling does: the closer, the more.
- **Association:** what the user says strengthens the memories close to it, the closer the more,
  with the vector the message gets anyway to be findable. In the background: nobody waits for it.
- **Its role** is embedded too (`embedding_ai_agent`, again only when it changes): agents are found
  by what they do (`agents get { search }`), and with many tools it is the role they are ranked by.
- **Tools** come from the api, each module's api is its abilities: `tools` names them, each by its
  name (`cms_node_html_get`) or `prefix_*` for all below a path (`cms_*`, `cms_node_*`); an entry
  naming none is refused. Its own routes (memories, search) every agent has, with its id set.
- **Many tools:** with more than 20, it is given the 15 closest to its role, `find_tools` to find the
  others by meaning ([ai.discover](../ai.discover/)) and `call_tool` to call them,
  only its own. What it is given stays the same all session long (prompt cache).

## Agents modules bring

A module brings agents as `agents/<key>.md`, listed in its manifest's `files`:

```md
---
tools: ["cmsLayoutStandard2_*", "cms_node_get"]
prefer: {"quality": 2}
---
You design and maintain the layout of this website. …
```

Front matter has one JSON value per line, then the role. At start it becomes the agent named
`<module>/<key>`, and on every start its role, tools and prefer follow the file again; memories and
sessions stay with its id. `Agent.named(app, name)` finds it, and declares one of a module installed
since the start. Changing it here is refused: the file sets it. A copy at the same path in
the module's data dir wins.

## Hooks

Other modules add to an agent without it knowing them (as [ai.user_memory](../ai.user_memory/) does):

- `ai.agent:turn` `{ agent, session, usrId, parts, known, tools }`: before each turn, push texts into the
  context (`parts`, taken as the session starts), keys already in context (`known`) and tools (`tools`).
- `ai.agent:remember` `{ agent, content, prevent, result }`: a new memory; set `prevent` and
  `result` to keep it elsewhere.
- `ai.agent:associate` `{ agent, session, vector }`: in the background, what the user said as a
  vector, to strengthen what is close to it.
- `ai.agent:history` `{ agent, session, history }`: before each turn, the kept messages to send
  (`{ id, message }`, oldest first); replace `history` to send less (compaction, as
  [ai.agent.sleep](../ai.agent.sleep/) does). What is kept stays.
- `ai.agent:answered` `{ agent, session, usrId, messages, tools, model, modelProvider, prefer }`: in
  the background after an answer, all the model was given and answered, as sent.

## Api

```
agents                          get     find agents by their role { search? } → [{ id, role, score? }]
agents                          post    create { system, tools, prefer } → { id }
agent/:agent                    get · patch   its role, tools and prefer; anyone signed in may change them, unless declared
agent/:agent/sessions           post    start a session, as yourself { prefer } → { id }
agent/:agent/memories           get · post { content, replaces? }
agent/:agent/memories/:memory   delete
agent/:agent/search             post    its own memory: memories and past sessions { query }
sessions/:session               get     its agent, everything said (after: since that id), whether an answer is on its way (running)
sessions/:session/ask           post    { content, wait? } → { running } at once, with wait the answer
sessions/:session/note          post    { content }
sessions/:session/cancel        post    → { cancelled }
sessions/:session/live          post    { sdp } → { sdp }: talk by voice (WebRTC offer → answer)
```

**Choosing the model:** `prefer` (ai's weights, e.g. `{ quality: 2, cost: 1 }`) belongs to the agent;
a session may replace it for itself. Empty is no choice of its own: the agent's, else ai's default.

A session is only there for its user: to anyone else it answers like a missing one. The agent itself
uses the same routes as tools.

## Like a brain

What the agent grows into, modelled on how a person thinks and remembers.

| Person | What it does | In the agent | When |
|---|---|---|---|
| Working memory | what one thinks about now, small | the context of the current session | built |
| Record | (a diary, at most) | the exact protocol, `ai_session_message` | built |
| Deliberate thinking ("system 2") | slow, thorough | the model with its tools (`ai.tools`) | built |
| Episodic memory | experiences: what happened when | `search` in all past sessions; later a summary per session | search built |
| Semantic memory | knowledge, facts | memories: short facts, the strongest in context, up to 8000 characters | built |
| Attention | only what matters comes to mind | association strengthens the memories close to what is said; what is close and not in the context comes as a note ([ai.agent.recall](../ai.agent.recall/)) | built |
| Knowing people | what the other one is like | memories about the user (preferences, language) | with memories |
| Sleep | consolidate, clean up, replay | long sessions compacted, what lasts kept first; once it rested, its sessions gone over, memories added, merged, forgotten ([ai.agent.sleep](../ai.agent.sleep/)); later pages derived | built |
| Procedural and topic knowledge | skills; what one knows about a subject | pages it writes itself (how something is done, what something is): only an index in context, a page read when needed; a memory grown long becomes a page | later |
| Chunking | what is done often becomes one act | a sequence of tool calls that keeps repeating becomes a flow tool | idea |
| Emotion, surprise | what matters sticks; one learns from what came unexpected | surprises, failures, the user's corrections and praise hit harder (`hit(…, 5)`); sleep looks for them first: a tool failed, the user corrected, a try repeated | later |
| Forgetting | the unimportant fades, a feature | memories never used lose weight (`score`) | built |
| Intuition ("system 1") | fast, cheap, mostly right | a quick `decide()` before the big model: new session? which memories? | later |
| Self-awareness | knowing what one knows, and how surely | checking after a task whether it worked, asking when unsure | later |
| Senses | reacting to what happens, not only to being spoken to | events of the app (an order, a form, an error) start a turn; a message to itself by cron is one of them (intentions) | idea |
| Imagination | trying in one's head before doing | working in a draft (draftmode), looking at it, publishing only then | idea |
| Goals, drive | what one wants to reach | its own list of open tasks | later |
| Curiosity | noticing what is unclear, asking later | sleep keeps open questions; the next session gets them as a note | idea |
| Knowing who knows | one needn't know all, only whom to ask | asking the agent whose role fits (`agents get { search }`) | idea |
| Tiredness | energy is limited | cost as a budget; a full context is a reason to sleep | later |
| Working in steps | a big job in parts, each one done | a page in several tool calls (frame, sections, script): a cancel loses one part, not all | idea |
