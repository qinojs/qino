// The app's RPC client, one per tab — on the server: `app.api`.
//
//   await api.core.user.me.get();
import { ApiClient } from "./ApiClient.js";
import { ctx } from "./qino.js";

export const api = new ApiClient(new URL("api/", location.origin + ctx.appUrl));
// Retry only after a step-up the user answered. The dialog is loaded on first use.
api.recover = async (error) =>
  error.code === "step_up_required" && await (await import("./stepUpDialog.js")).stepUp(error.data);
