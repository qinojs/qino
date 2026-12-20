# cms.backend.sites

The sites of the pool ([sites](../sites/)): owner, state, last use, storage, and who may sign up
([cms.cont.sites.signup](../cms.cont.sites.signup/)). Changes work at once: a locked site stops, a limit counts from
the next file or mail. Deleting, packing and *Superuser*, which signs you in as the site's superuser, need a fresh password or passkey; a deleted site's folder is kept on
the server. With an [ai.proxy](../ai.proxy/) it also shows what each site used of its AI budget this month, in USD, and
sets that budget.

Servers and projects with a process of their own are in [cms.backend.hosting](../cms.backend.hosting/).
