# cms.cont.sites.signup

Form with which visitors create a site in the pool of [sites](../sites/). Closed until you say who may:

- `invites`: codes, separated by commas. Each works for any number of sites.
- `open`: anyone, without a code. Needs a mail account, as the address has to be confirmed.

A title and an e-mail address are enough. The address of the site follows the title, unless the visitor
chooses one. There is no password: the visitor lands in the new site, signed in, and can set one there.

`?invite=<code>` in the page's address fills in the code, so an invitation is just a link; the backend lists them.

An invitation makes the site at once. Anyone else first gets a link ([ticket](../../module/ticket/), 24 hours).
Opening a link only looks, so mail scanners can't use it up; a button there creates the site.

With a mail account (`messaging.email.address`) owners also get the address of their new site, and can ask for a
login link: once, for 10 minutes, to the address the site was created with. Whether it owns a site is not said.
All mails have a fixed text, as strangers decide where they go. After sending, a button leads to the mailbox of the
large providers (`MAILBOXES` in [pub/main.js](pub/main.js)).

The text below the button is edited on the page: link your rules there. `reserved` are names nobody gets,
`perHour` how many forms a visitor may send, `perDay` how many mails an address may get.
