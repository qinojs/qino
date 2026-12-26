import type { App } from "@qino/qino";

// Module-internal: these details carry the private key. mod.ts exposes only the public half.

// One in-flight generation per app — parallel requests must not create two key pairs.
const keys = new WeakMap<App, Promise<{ publicKey: string; privateKey: string }>>();

/** The app's VAPID details — the key pair is generated and stored in settings on first use. */
export async function vapid(app: App): Promise<{ subject: string; publicKey: string; privateKey: string }> {
  const [subject, pair] = await Promise.all([
    app.settings["messaging.webpush"].subject,
    keys.getOrInsertComputed(app, () => load(app).catch((e) => { keys.delete(app); throw e; })),
  ]);
  return { subject: String(subject), ...pair };
}

async function load(app: App) {
  const settings = app.settings["messaging.webpush"];
  const [pub, priv] = await Promise.all([settings.publicKey, settings.privateKey]);
  const publicKey = String(pub ?? ""), privateKey = String(priv ?? "");
  if (publicKey && privateKey) return { publicKey, privateKey };

  const { generateVAPIDKeys } = await import("web-push-neo");
  const fresh = await generateVAPIDKeys();
  await Promise.all([settings.publicKey(fresh.publicKey), settings.privateKey(fresh.privateKey)]);
  return fresh;
}
