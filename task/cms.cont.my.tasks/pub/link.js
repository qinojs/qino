// The page behind a link to a task: the block's tree, every request signed by the link's token.
import { api } from "@qino/pub/api.js";
import { tree } from "./main.js";

const el = document.querySelector("[qcms-mod='cont.my.tasks.link'] > *");
const token = new URLSearchParams(location.search).get("token");
api.headers.authorization = `Bearer ${token}`; // before anything is asked for

const part = async (_list, { done }) => {
  const url = new URL(location.href);
  url.hash = "";
  url.searchParams.set("list", "");
  if (done) url.searchParams.set("done", "");
  const res = await fetch(url);
  if (!res.ok) return location.reload(); // the link was taken back: the page says so
  return res.text();
};
tree(el, { signal: new AbortController().signal, part });

// in a frame on another site: tell it how high the content is
if (parent !== window) new ResizeObserver(() =>
  parent.postMessage({ qinoTasks: Math.ceil(document.body.getBoundingClientRect().height) }, "*")).observe(document.body);
