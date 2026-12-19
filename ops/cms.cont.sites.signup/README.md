# cms.cont.sites.signup

Form with which visitors create a site in the pool of [sites](../sites/). Closed until you say who may:

- `invites`: codes, separated by commas. Each works for any number of sites.
- `open`: anyone, without a code. Needs a mail account (`messaging.email.address`), as the address has to be confirmed.

With a mail account the form sends a link ([ticket](../../module/ticket/), 24 hours). Opening it only
looks, so mail scanners can't use it up; there the visitor sets the password and creates the site. Without one
the invitation has to do, and the form asks for the password itself. The password is never stored here, the
pool gets its hash.

The text beside the check box is edited on the page: link your rules there. `reserved` are names nobody gets,
`perHour` how many forms a visitor may send, and how many mails an address may get.
