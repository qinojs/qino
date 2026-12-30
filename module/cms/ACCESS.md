# CMS access system

One scale everywhere: **0 none · 1 read · 2 edit · 3 admin** (`lib/access.ts`).
`usr.superuser` is a **flag**, not a level — a superuser always has 3 and skips
all rules below.

Two independent axes, combined with `min`:

```
effective(user, node) = min( node axis, module axis of the node's own module )
```

- The **node axis** is part of `cms` and works without other modules.
- The **module axis** starts with the level the module itself sets; `cms.accessRules` (optional) overrides it.

Principle: **access = usage**. Whoever reaches a node may use all functions of its
module — no extra superuser checks in module code. Backend pages are normal CMS
pages with the same rules.


## Node axis (core)

Per node; the *highest* grant wins:

```
node axis = max( node level, page_access_usr, page_access_grp )
```

| Source | Values | Meaning |
| --- | --- | --- |
| `page.access` (node level) | `0` | private |
| | `1` | public (guests read) |
| | `null` | inherited from the parent node |
| `page_access_usr` | 0–3 per (page, user) | personal grant |
| `page_access_grp` | 0–3 per (page, group) | group grant; highest group wins. Only on a node with a level of its own |

A node with `access = null` takes its parent's node-axis value (**before** the
module axis, see invariants) and combines it with the personal grants on itself. Group grants
belong to the node the access is inherited from; on the inheriting node they have no effect.

Computed in `Node.access()` / `#calcUsrAccess` (`lib/Node.ts`), cached per
request in `cmsCtx(ctx).accessCache`. Other modules can adjust the result in the
`node:access` event.

The template files of a layout need **3** on its node: editors (2) maintain the content, admins (3) the code.
The files of a `cms.cont.html` block need 2: whoever edits the block edits its code.

Backend UI: *cms.backend.cms.tree.access* (per-page group matrix),
*cms.backend.groups* (groups & members).


## Module axis

A module can limit what everyone but superusers does with its nodes — no database, no other module needed:

```ts
export const cms = { node: { render, access: 2 } }; // usable and editable, not insertable
```

Without `access` it is 3. Every shipped `cms.backend.*` module closes itself (a test checks it), with 1:
whoever sees its page uses it without limits (a panel never asks for more on its own node), only the node itself
(settings, title, copying) is closed. So does `cms.layout.backend`, the page around them. Blocks editors
rarely place themselves (login, server code) set 2, those whose settings open any table (dbtable, dbrow) 1. It also counts for nodes that exist:
nobody but a superuser gets 3 on them. Copying and moving such a node needs no right to insert it.

A module named in a setting (a subpage definition `childXML`, the "default module" of a list) is created
on its own only if every editor may insert it: `moduleAccess(name)` without a user is 3. Who triggers it
does not count, a superuser may open what an editor has set.

### Overriding it: `cms.accessRules`

"What may this user do with content of module X?" — independent of the node.
Three sources, all
above the module's own level:

| Source | Values | Meaning |
| --- | --- | --- |
| `module.cms_access` ("standard") | `null` | no rule — the module's own level counts |
| | `0` deny | module off for **everyone** incl. guests; only explicit group overrides (and superusers) see it |
| | `1–3` | default level for everyone |
| `grp.cms_access` ("CAP") | `null` | group is irrelevant for the module axis |
| | `1–3` | hard ceiling for everything this group can get on the axis |
| `cms_module_access_grp` ("override") | 0–3 per (module, group) | replaces the standard for this group — but never exceeds the group's CAP |

```
per group   = min( CAP, override ?? standard ?? own level )
module axis = max( standard ?? -, best group ) ?? own level   // most permissive group wins
```

Semantics of the levels *on this axis*:

- **1 read** — see rendered content of the module.
- **2 edit** — edit existing content of the module. Rendering-wise identical to 3.
- **3 insertable (admin)** — also: the module shows up in the add-picker and
  can be assigned to nodes (`contents.post`, `module.put`). Since access is usage,
  this also keeps editors from giving themselves a powerful module. Example: the superuser places a special module once (`standard = 2`);
  editors can edit its texts but not add new ones.

Backend UI: *cms.backend.cms.accessRules* — one matrix for all three sources
(CAP row, standard column, override cells). Whoever has the page lowers modules; only superusers raise one above
its own level.


## Invariants

1. **A logged-in user never sees less than a guest.** The module axis only
   limits editing: the result never drops below the guest level
   (`isPublic ? 1 : 0`). Exception: `standard = 0` hides the module for everyone.
2. **Module limits are not inherited.** A node inherits its parent's *raw*
   node-axis value (`Node.#rawAccess`), so rules of a container/layout module
   apply to that node only, not its children.
3. **An override never exceeds the group's CAP** (`min`), and a CAP never gives
   anyone *more* than the node axis.
4. **Superusers skip the module axis** and always have 3.


## Events (between cms and cms.accessRules)

- `node:access` `{ node, user, access }` — on the cms (`cms(app).on`), fired by `Node.access()` with the raw
  node-axis value; handlers change `access` for **this node only**. The module axis is applied afterwards.
- `module:access` `{ module, user, access }` — on the cms too, the module axis: fired by `cms.moduleAccess()`
  for a node's module, the add-picker and `requireModuleAdmin` (`api.ts`). Starts with the module's own level
  (else 3); `cms.accessRules` sets it.


## Caching

- Node axis: per request in `cmsCtx(ctx).accessCache` (`id:usr` effective,
  `id:usr:raw` before events).
- `module.cms_access`: per app (`cms.accessRules`, WeakMap), since every guest
  request reads it. After writing `module.cms_access` directly, call
  `invalidateStandards(app)` (`cms.accessRules/mod.ts`); the backend matrix does
  this itself.


## Legacy note

Before 2026-07, `module.cms_access` meant "minimum level to add" (default `1`),
and `grp.cms_access` was a global user level. Old values (`1` everywhere, `0` on
backend modules) are wrong now and must be reset once: `UPDATE module SET cms_access = NULL` (and
`UPDATE grp SET cms_access = NULL WHERE cms_access = 0`).
