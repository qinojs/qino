# auth.webauthn

WebAuthn-Modul (Passkeys, Fingerabdruck, Face ID, Hardware-Key). Unabhängig vom CMS.

## Einbindung in server.ts

```ts
app.modules.add(import.meta.resolve("../qino/module/auth.webauthn/plugin.ts"));

// Optional:
app.modules.add(import.meta.resolve("../qino/module/cms.cont.login.webauthn/plugin.ts"));
app.modules.add(import.meta.resolve("../qino/module/cms.backend.superuser.security.auth.webauthn/plugin.ts"));
```

## Settings

| Key      | Default       | Beschreibung                                      |
|----------|---------------|---------------------------------------------------|
| `rpId`   | Host von `core.url` ohne `www.`, sonst `"localhost"` | Domain ohne Protokoll, z.B. `example.com` |

Akzeptiert wird die Origin des Requests, wenn ihr Host unter der `rpId` liegt oder ein Host der App ist
(`core.hosts` und der Host von `core.url`). Diese Hosts dürfen Passkeys der `rpId` mitbenutzen
(`/.well-known/webauthn`, Related Origins) — so bleiben Passkeys auch nach einem Domainwechsel gültig,
solange die alte Domain als `rpId` gesetzt ist und weiter auf die App zeigt.

## Welche Authenticatoren

Jeder, der den Login auch bestehen kann: eingebaute (Touch ID, Windows Hello), Passwort-Manager, das Handy
per QR-Code und FIDO2-Keys wie YubiKeys. Die Registrierung schränkt die Art nicht ein
(kein `authenticatorAttachment`):

- **Der Hardware-Key ist der stärkste Faktor.** Der private Schlüssel verlässt ihn nie und wird nicht
  über ein Cloud-Konto synchronisiert. Wer den Key nicht besitzt, kommt damit nicht hinein.
- **Er ist der Ersatzweg.** Ein Passkey, der nur auf einem Gerät liegt, geht mit dem Gerät verloren. Darum
  mindestens zwei registrieren, z.B. Laptop und Key oder zwei Keys.

Verlangt wird bei der Registrierung dasselbe wie beim Login, sonst liesse sich ein Key
registrieren, der sich danach nicht anmelden kann:

| Option                         | Grund                                                                        |
|--------------------------------|------------------------------------------------------------------------------|
| `residentKey: "required"`      | Der Login fragt keinen Benutzernamen ab, der Key muss das Konto selbst kennen. |
| `userVerification: "required"` | PIN oder Biometrie: Ein gefundener oder gestohlener Key allein genügt nicht. |

Folgen: Ein Hardware-Key braucht eine PIN (der Browser richtet sie bei Bedarf ein) und belegt pro Konto
einen Speicherplatz auf dem Key. Reine U2F-Keys ohne FIDO2 werden abgelehnt. Bereits registrierte
Passkeys sind nicht betroffen.

## API

Basis: `{appUrl}api/auth.webauthn/`

| Methode | Pfad                    | Auth            | Beschreibung                                    |
|---------|-------------------------|-----------------|-------------------------------------------------|
| POST    | `register/challenge`    | USER + Step-up  | Challenge für Registrierung                     |
| POST    | `register/verify`       | USER + Step-up  | Credential speichern                            |
| POST    | `login/challenge`       | PUBLIC          | Challenge für Login                             |
| POST    | `login/verify`          | PUBLIC          | Login verifizieren → Session                    |
| GET     | `credentials`           | USER            | Eigene Credentials auflisten                    |
| DELETE  | `credential/:credId`    | USER + Step-up  | Credential löschen (eigenes oder als Superuser) |
| POST    | `confirm/challenge`     | IDENTIFIED      | Step-up Challenge anfordern                     |
| POST    | `confirm/verify`        | IDENTIFIED      | Step-up bestätigen → Session-Flag               |

## Client

```js
import { WebAuthn } from "@qino/m/auth.webauthn/pub/webauthn.js";

const wa = new WebAuthn({ apiBase: "/cms1/api/auth.webauthn" });
await wa.register({ name: "Mein MacBook" });
await wa.login();
await wa.loginConditional(); // Autofill-Passkey (Conditional UI), null wenn nicht verfügbar
```

Fertige UI liefern die Content-Module `cms.cont.login.webauthn` (anmelden) und `cms.cont.my.webauthn`
(eigene Passkeys verwalten) — siehe unten.

## Step-up Authentication

```js
const r = await wa.confirm(); // öffnet Authenticator-Dialog
if (r.ok) { /* geschützte Aktion */ }
```

Der Nachweis landet über [auth](../auth/) in der Session. Serverseitig verlangt ihn
`requireStepUp` am api-Verb oder im `guard` — für jeden Faktor, nicht nur Passkeys (siehe
[auth](../auth/README.md#requiring-a-fresh-proof)).

## CMS-Module

**`cms.cont.login.webauthn`** — Content-Node zum Anmelden, Settings:

| Setting               | Beschreibung                                        |
|-----------------------|-----------------------------------------------------|
| `apiBase`             | URL der API (Standard: aus App-Pfad abgeleitet)     |
| `redirectAfterLogin`  | Page-ID für Weiterleitung nach Login                |

**`cms.cont.my.webauthn`** — Content-Node, auf dem der angemeldete Benutzer seine eigenen Passkeys
verwaltet. Ohne Settings.

**`cms.backend.superuser.security.auth.webauthn`** — Backend-Seite, listet alle Credentials (Superuser).
