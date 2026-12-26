import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("cont.tasks.remote", (el, { signal }) => {
  const frame = el.querySelector("iframe");
  if (!frame) return;
  // as high as what is in it, see link.js of cms.cont.my.tasks
  addEventListener("message", ({ source, data }) => {
    if (source === frame.contentWindow && Number(data?.qinoTasks)) frame.style.blockSize = `${Number(data.qinoTasks)}px`;
  }, { signal });
});
