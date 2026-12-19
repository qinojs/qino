# cms.cont.sites.signup

Form with which visitors create a site in the pool of [sites](../sites/). Closed until you say who may:

- `invites`: codes, separated by commas. Each works for any number of sites.
- `open`: anyone, without a code. Needs a mail account (`messaging.email.address`), as the address has to be confirmed.

A title and an e-mail address are enough. The address of the site follows the title, unless the visitor
chooses one. There is no password: the visitor lands in the new site, signed in, and can set one there.

`?invite=<code>` in the page's address fills in the code, so an invitation is just a link; the backend lists them.

With a mail account the form sends a link ([ticket](../../module/ticket/), 24 hours). Opening it only
looks, so mail scanners can't use it up; a button there creates the site. Without one the invitation has to do.

The text below the button is edited on the page: link your rules there. `reserved` are names nobody gets,
`perHour` how many forms a visitor may send, and how many mails an address may get.
