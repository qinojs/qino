import type { Row } from "@qino/qino";
import type { SourceType } from "@qino/qino/fin.hosting";

/** A server whose projects a Qino site manages (cms.backend.hosting), as a host: that site's URL, an API key of it the secret. */
export const domainSourceTypes: Record<string, SourceType> = { qino: { kind: "host", domains } };

/** Every project by its main domain — its name, else the first —, the others it is served under as aliases. */
async function domains(source: Row) {
  if (!source.url) throw new Error("no URL: https://ops.example.com");
  const server = new URL(String(source.url));
  const res = await fetch(new URL("/api/cms.backend.hosting/domains", server.origin), {
    headers: { authorization: `Bearer ${source.secret ?? ""}` },
    signal: AbortSignal.timeout(60_000),
  });
  const body = await res.json().catch(() => undefined);
  if (!res.ok || !Array.isArray(body)) {
    throw new Error(`${server.hostname} answered ${res.status}: ${JSON.stringify(body ?? "").slice(0, 200)}`);
  }
  return (body as { name: string; domains: string[] }[]).map((project) => {
    const all = [...new Set(project.domains.map((d) => d.replace(/^www\./, "")))]; // www is no domain of its own
    const name = all.includes(project.name) ? project.name : all[0];
    return { name, aliases: all.filter((d) => d !== name) };
  });
}
