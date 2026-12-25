/**
 * webauthn.js — WebAuthn Client
 *
 * import { WebAuthn } from "@qino/m/auth.webauthn/pub/webauthn.js";
 */
import { ApiClient } from "@qino/pub/ApiClient.js";
import { api } from "@qino/pub/api.js";
import { t } from "@qino/pub/t.js";

function enc(buf) {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function dec(str) {
  const b = atob(str.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0)).buffer;
}

async function getAssertion(publicKey) {
  let assertion;
  try {
    assertion = await navigator.credentials.get({ publicKey: decodePublicKey(publicKey) });
  } catch (e) {
    if (e.name === "NotAllowedError") throw new Error(await t`Cancelled.`);
    throw e;
  }
  if (!assertion) throw new Error(await t`Cancelled.`);
  return assertion;
}

function decodePublicKey(pk) {
  return {
    ...pk,
    challenge: dec(pk.challenge),
    allowCredentials: pk.allowCredentials?.map((c) => ({ ...c, id: dec(c.id) })),
  };
}

export class WebAuthn {
  #api;

  constructor(opts = {}) {
    this.#api = new ApiClient(new URL((opts.apiBase ?? "/api/auth.webauthn") + "/", location.href));
    this.#api.recover = api.recover;
  }

  // ── Register ──────────────────────────────────────────────────────────────

  async register(opts = {}) {
    if (!globalThis.PublicKeyCredential) throw new Error(await t`WebAuthn is not supported.`);

    const { token, publicKey } = await this.#api.register.challenge.post();
    let credential;
    try {
      credential = await navigator.credentials.create({
        publicKey: {
          ...publicKey,
          challenge: dec(publicKey.challenge),
          user: { ...publicKey.user, id: dec(publicKey.user.id) },
          excludeCredentials: publicKey.excludeCredentials?.map((c) => ({ ...c, id: dec(c.id) })),
        },
      });
    } catch (e) {
      if (e.name === "NotAllowedError") throw new Error(await t`Cancelled.`);
      if (e.name === "InvalidStateError") throw new Error(await t`This passkey is already registered.`);
      throw e;
    }

    return this.#api.register.verify.post({
      token,
      credentialId:      enc(credential.rawId),
      clientDataJSON:    enc(credential.response.clientDataJSON),
      attestationObject: enc(credential.response.attestationObject),
      name: opts.name || await this.guessName(credential),
    });
  }

  // ── Login ─────────────────────────────────────────────────────────────────

  async login() {
    if (!globalThis.PublicKeyCredential) throw new Error(await t`WebAuthn is not supported.`);

    const { token, publicKey } = await this.#api.login.challenge.post();
    return this.#verify("login", token, await getAssertion(publicKey));
  }

  // ── Conditional UI (Autofill passkey) ─────────────────────────────────────

  #conditionalAbort = null;

  async loginConditional() {
    if (!await WebAuthn.isConditionalMediationAvailable()) return null;

    this.#conditionalAbort?.abort();
    this.#conditionalAbort = new AbortController();

    const { token, publicKey } = await this.#api.login.challenge.post();
    let assertion;
    try {
      assertion = await navigator.credentials.get({
        publicKey: decodePublicKey(publicKey),
        mediation: "conditional",
        signal: this.#conditionalAbort.signal,
      });
    } catch (e) {
      if (e.name === "AbortError") return null;
      throw e;
    }
    return assertion ? this.#verify("login", token, assertion) : null;
  }

  abortConditional() {
    this.#conditionalAbort?.abort();
    this.#conditionalAbort = null;
  }

  // ── Step-up confirmation ──────────────────────────────────────────────────

  async confirm() {
    const { token, publicKey } = await this.#api.confirm.challenge.post();
    return this.#verify("confirm", token, await getAssertion(publicKey));
  }

  // ── Credential management ─────────────────────────────────────────────────

  listCredentials()    { return this.#api.credentials.get(); }
  deleteCredential(id) { return this.#api.credential(id).delete(); }

  // ── Static helpers ────────────────────────────────────────────────────────

  static isSupported() { return !!globalThis.PublicKeyCredential; }

  static isPlatformAuthenticatorAvailable() {
    return WebAuthn.isSupported() && PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  }

  static async isConditionalMediationAvailable() {
    return WebAuthn.isSupported() && (await PublicKeyCredential.isConditionalMediationAvailable?.() ?? false);
  }

  /** A name for a new credential: what made it, not what this device has built in. */
  async guessName(credential) {
    try {
      if (credential?.authenticatorAttachment === "cross-platform") {
        // a phone (via QR code) also counts as cross-platform
        return credential.response.getTransports().includes("hybrid") ? "Passkey" : await t`Hardware key`;
      }
      if (!await WebAuthn.isPlatformAuthenticatorAvailable()) return await t`Hardware key`;
      const ua = navigator.userAgent;
      if (/iPhone|iPad/i.test(ua)) return "Face ID / Touch ID";
      if (/Android/i.test(ua))     return await t`Android biometrics`;
      if (/Win/i.test(ua))         return "Windows Hello";
      if (/Mac/i.test(ua))         return "Touch ID";
      return await t`Platform authenticator`;
    } catch { return "Authenticator"; }
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  #verify(purpose, token, a) {
    return this.#api[purpose].verify.post({
      token,
      credentialId:      enc(a.rawId),
      clientDataJSON:    enc(a.response.clientDataJSON),
      authenticatorData: enc(a.response.authenticatorData),
      signature:         enc(a.response.signature),
    });
  }
}
