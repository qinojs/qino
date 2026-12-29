# cms.collaborate

Editors of the same page see each other: who is there, which text someone is editing, and what they
change, right in the open text fields. Add the module; there is nothing to configure.

- **Who is here:** a bar at the top names the others. A frame and a name mark the text someone
  edits; a click on the name goes there. Where the text stands on another page
  too, the frame shows there as well, with the page they are on. Only people who may edit the page see this and are shown.
- **Their changes:** every saved text appears on the other open pages, new words lit up for a moment.
  This covers any write through a request: another page, the backend, an AI agent.
- **Blocks:** what others add, move, delete or set differently, files too, is rendered anew. A moved
  block travels to its new place, a new one opens up, a deleted one folds away. A block someone types
  in waits until they leave it. When the page itself changed, a hint offers to reload.
- **Both type in one text:** the two edits are merged word by word and the caret stays where it is. Only
  where both changed the same words, one version wins; its author is told, and
  [cms.versions](../cms.versions/) keeps the other.
- **A few words:** `Message` in the bar writes to everyone on the page; sent straight from a text, the
  message links to it. Nothing is stored: the server keeps the last 50 per page in memory, until an hour
  after the last editor left or it restarts.

## How it works

The browser listens to one stream per visible page (Server-Sent Events) and saves as always
(`PUT cms/txt/:id`). [hub.ts](hub.ts) sends each written text to everyone who may edit its node, in the
order of the writes. A field remembers the last text it got as the base of a three-way merge
([merge.js](pub/merge.js)). The header `X-Qino-Collaborate` tells which change a page had seen when it
saved: a text written without knowing the one before is held back, since its author merges and saves again.

After a break (hidden tab, lost connection) a page gets what it missed, or a hint to reload.

## Limits

- Presence and messages are kept in memory: all editors must reach the same process.
- Not shown live: the page's address, access and place in the navigation.
- Two people setting the same block: the last one wins.
- Changes appear when they are saved, about 1.6 s after typing stops, not letter by letter.
- A merged change replaces nodes, so the browser's own undo doesn't reach back past it.
- Writes without a request (cron) only show after a reload.
