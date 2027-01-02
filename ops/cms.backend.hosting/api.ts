import { hostname } from "node:os";

import { s } from "@qino/qino";

import { call } from "./lib/helper.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { ApiTree, Ctx } from "@qino/qino";
import type { List, Project } from "./host/helper.ts";

export const api: ApiTree = {
  domains: {
    get: {
      description: "The projects of this server with the domains it serves for each",
      // a key of a superuser could stop projects, too: a reader's can only do this
      access: async (ctx: Ctx) => {
        const readers = Number(await ctx.app.settings[manifest.name].readers) || 0;
        return !!ctx.user && (!!ctx.user.superuser || readers > 0 && (await ctx.user.grps()).includes(readers));
      },
      output: s.array(s.object({ name: s.string(), domains: s.array(s.string()) })),
      execute: async (_: unknown, ctx: Ctx) => {
        const { server, projects } = await call(String(await ctx.app.settings[manifest.name].socket), "list") as List;
        return served(projects, [hostname(), server.preview]);
      },
    },
  },
};

/** The projects named like a domain, with theirs; those under one of `technical`, the server's own names, are left
 *  out. One that runs not at the moment has no domains at all: its name stands for them, so it does not look gone. */
export function served(projects: Pick<Project, "name" | "domains">[], technical: string[]): { name: string; domains: string[] }[] {
  const under = (domain: string) => technical.some((t) => t && (domain === t || domain.endsWith(`.${t}`)));
  return projects.filter((p) => p.name.includes("."))
    .map(({ name, domains }) => ({ name, domains: (domains.length ? domains : [name]).filter((d) => !d.includes("*") && !under(d)) }))
    .filter((p) => p.domains.length);
}
