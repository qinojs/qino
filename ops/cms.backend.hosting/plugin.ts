import { backend } from "@qino/qino/cms.backend";

import nodeApi from "./nodeApi.ts";
import { list, render, updates } from "./render.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App } from "@qino/qino";

const { name } = manifest;

export { api } from "./api.ts";

export const settingsSchema = {
  properties: {
    socket: {
      type: "string",
      default: "/run/qino-hosting/hosting.sock",
      description: "Unix socket of the root helper (host/helper.ts).",
    },
    readers: {
      type: "integer",
      description: "Id of the group whose members may read the projects' domains over the API, besides superusers",
    },
  },
};

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Hosting", de: "Hosting" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

export const cms = {
  node: {
    access: 1,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    render,
    api: nodeApi,
    parts: { list, updates },
  },
};
