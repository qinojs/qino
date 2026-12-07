# auth.oauth.grant

Access on behalf of a user: they grant the app access to their account at a provider configured in
`auth.oauth` (Google, Microsoft, GitHub …), and modules call that provider's APIs with their token.
Signing in is `auth.oauth`'s; a grant signs no one in.

```ts
import { grantUrl, token } from "@qino/qino/auth.oauth.grant";

const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const bearer = await token(app, ctx.userId, "google", [SCOPE]);
if (!bearer) return html`<a href=${grantUrl(ctx, "google", [SCOPE])}>Connect Google</a>`;
await fetch("https://www.googleapis.com/calendar/v3/users/me/calendarList", { headers: { authorization: `Bearer ${bearer}` } });
```

- `token(app, usrId, provider, scopes, account?)` — a valid access token, renewed when due; undefined
  without a grant for these scopes. Several accounts at one provider: `account` picks one by id or label.
- `grantUrl(ctx, provider, scopes, returnTo?)` — where the user grants them.
- `grants(app, usrId)`, `ungrant(app, usrId, provider, account)` — list and forget; also as API.

## Provider setup

The provider's client needs a second redirect URI, **`{appUrl}oauth/granted/<name>`** (a shared
`redirect_uri`, e.g. `auth.oauth.relay`, works as for signing in), and the APIs and scopes enabled
that modules ask for.

## How providers differ, and where that is handled

- **Refresh tokens:** Google hands one out only with `access_type=offline` and `prompt=consent`;
  OIDC providers listing `offline_access` (Microsoft) only with that scope. Both are always asked
  for: providers ignore parameters they don't know (RFC 6749 3.1).
- **Rotation:** a refresh that returns a new refresh token replaces the old one; concurrent calls
  for one account share one refresh.
- **No expiry** (GitHub OAuth apps): a token without `expires_in` stays in use.
- **Scopes add up:** each grant asks for the scopes already granted too, since a provider issues
  one token for all of them. The scopes stored are those the provider granted, comma-separated
  (GitHub) or not.
- **Revoked:** `invalid_grant` on refresh clears the tokens; the account stays listed and `token()`
  is undefined until it is granted again.
- **Apple** offers no APIs to grant; it signs in only.

Tokens are kept in the database (`oauth_grant`) like the client secrets in `oauth_provider`.
