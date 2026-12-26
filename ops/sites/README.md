# sites

Runs many small Qino sites in one process: the base of a website builder. A site is a folder with its own
SQLite database and files. It starts with its first request and sleeps when nobody visits it, so memory
follows the visited sites, not the existing ones.

| Module | |
| --- | --- |
| `sites` | the pool, and the client for it |
| [cms.cont.sites.signup](../cms.cont.sites.signup/) | form with which visitors create a site |
| [cms.backend.sites](../cms.backend.sites/) | list, lock, limit, copy, pack and delete |

## Two processes

Strangers write the content of the sites, so they run apart from the app that manages them, best as a user
of their own:

```ts
// pool.ts
import { Pool } from "@qino/qino/sites";

const pool = new Pool({ dir: "/var/lib/sites", url: "https://*.sites.example.com", trustedProxyHops: 1 });
await pool.serve({ port: 8099, hostname: "127.0.0.1", socket: "/run/qino-sites/pool.sock" });
```

The managing app is any Qino app with `cms.backend.sites` from this store. It never opens a site's folder: it
asks the pool on its unix socket (setting `sites.socket`). Whoever may open the socket may do everything, so it
is open to the pool's user and group only. All sites share the pool's code and process; a site whose
owner needs other modules or a superuser belongs in a process of its own ([pack](#copy-and-pack)).

`Pool` takes `starter` (default `starter.cms`; another one has to build on it), `stores`, `idle` seconds, how many may be
`awake`, how many may exist (`max`), and per site `mb`, `uploadMb` and `mails` a day. `mb` and `mails` can be
set per site. Uploads of all sites share the memory: beyond some 60 MB at once they wait, then get a 503. Converted pictures
beyond `mb` are dropped. `mail` sends the mails of all sites; without it they send none. `texts` are what a visitor sees
when there is no site to answer.

`ai: { url, key, model? }` gives every site AI through an [ai.proxy](../ai.proxy/), where the models and the provider keys
are. Each site gets a key of its own at its start, so there is nothing to set up (`model` is the proxy's model that goes first), and a monthly budget that the proxy
keeps; `set` changes it. A copy has its own budget, a pack leaves without a key.

## A new site

Installing the modules takes a second or two, so `serve` keeps one site ready (`prepare`); a new owner gets it at
once, and the next one is built in the background. What sites load from a CDN is fetched once for all, into
`.uncdn/`.

The owner starts without a password. `enter` gives an address that signs them in, once and within ten
minutes, and leads to the home page. The first time the layout's setup bar is open there, and the tour of the CMS
follows it. Every login starts in edit mode. A password can be chosen under *First steps*. Without a password, and without mail to reset it, the
way back in closes with the session; `enter` opens it again.

## What an owner may do

The owner is in the group `admin`: all pages, users and the backend, except the branches *Superuser* and
*System*. The site has no usable superuser, so no server code, templates, raw HTML or module installation; the CSS
of the layout they may write themselves.
Only the operator signs in as one: `enter` with `superuser: true` (the button *Superuser* in
[cms.backend.sites](../cms.backend.sites/)) gives such an address; the superuser has no password.

The pages have the layout [cms.layout.studio.1](../../module/cms.layout.studio.1/), which the owner sets up by clicking; no other can be
chosen. With AI the site starts with a design that suits its title, and the bar writes the texts of a page from a description
or from the owner's old website, which it reads through the proxy. Its home page holds a little sample content
([lib/home.ts](lib/home.ts)). Beside the starter every site has slideshow, map and blog
(`PARTS` in [lib/owner.ts](lib/owner.ts)), all themes of the CMS (`cms.ui.*`) that qino's store and `stores` offer, and with
`ai` the assistant in the text editor and translation. A new site's privacy policy then has the section on artificial intelligence. So has one that exists already: modules are linked at each start. The map looks up an address at
nominatim.openstreetmap.org; where the service may not reach it, the owner has to give latitude and longitude.

## Copy and pack

A copy is made while the site runs. It has the same content and users, but no sessions, its own secret,
and sends no mails until it is allowed some.

A pack is a `tar.gz` with a `server.ts` that runs the site on its own: unpack it next to a `qino` checkout, with the
`package.json` of the [hosting template](../cms.backend.hosting/host/templates/qino-bun/). Modules of other
stores than qino's have to be at the same path there. Give it a superuser if you need one:
`UPDATE usr SET superuser = 1 WHERE username = '…'`. A pack holds password hashes and secrets.

Deleted sites are kept in `.deleted/` until someone empties it. Sleeping sites run no cron jobs.

## Certificates

Caddy gets a certificate with the first visit (`tls { on_demand }`) and asks the pool whether the site exists:

```
{
	on_demand_tls {
		ask http://127.0.0.1:8099/tls
	}
}
```

That takes a few seconds, and Let's Encrypt gives about 50 new certificates a week per registered domain. A
wildcard certificate has neither drawback, but needs a DNS challenge.
