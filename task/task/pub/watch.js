import { api } from "@qino/pub/api.js";
import { ctx } from "@qino/pub/qino.js";

/** How long to wait before connecting again, where the browser gives up, in ms. */
const RETRY = 5000;
/** Several changes at once are one, in ms. */
const GATHER = 300;

// one connection for the page, however many blocks watch, and only while one can see it: a browser has few per site
const watching = new Set();
let stream, retry, later;

const changed = () => {
  later ??= setTimeout(() => {
    later = undefined;
    watching.forEach((fn) => fn());
  }, GATHER);
};

const close = () => {
  clearTimeout(retry);
  stream?.close();
  stream = null;
};

const connect = () => {
  if (stream || document.hidden || !watching.size) return;
  let lost = false;
  const url = new URL("api/task/stream", location.origin + ctx.appUrl);
  const token = api.headers.authorization?.split(" ")[1]; // on a link's page; an EventSource sends no headers
  if (token) url.searchParams.set("token", token);
  const source = stream = new EventSource(url);
  source.onmessage = changed;
  source.onopen = () => {
    if (lost) changed(); // what came meanwhile
    lost = false;
  };
  source.onerror = () => {
    lost = true;
    if (source.readyState !== EventSource.CLOSED || source !== stream) return;
    close();
    retry = setTimeout(() => (connect(), changed()), RETRY);
  };
};

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return close();
  if (!watching.size) return;
  connect();
  changed();
});

/** Call `fn` when tasks one sees changed, by anyone, until `signal` aborts. */
export const watch = (fn, signal) => {
  watching.add(fn);
  connect();
  signal.addEventListener("abort", () => {
    watching.delete(fn);
    if (!watching.size) close();
  });
};
