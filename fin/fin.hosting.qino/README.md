# fin.hosting.qino

The source type `qino` of [fin.hosting](../fin.hosting/README.md): a server whose projects a Qino site manages with
[cms.backend.hosting](../../ops/cms.backend.hosting/README.md), as a host. Its daily sync takes the projects over, each
by its main domain — the project's name —, its other domains as aliases; `www.` counts as the domain itself. A project
created there shows up here by itself, to be assigned to a customer.

A source of it has that site's URL (`https://ops.example.com`; on the same server its port, `http://127.0.0.1:8096`)
and, as secret, an API key of that site (`auth.api_keys`) whose user may read the domains: see
[API](../../ops/cms.backend.hosting/README.md#api). User stays empty.

A domain two sources serve — moved, and not deleted at the old host — is the later one's, by name.
