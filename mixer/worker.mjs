import app from "../.open-next/worker.js";
import relay from "./relay.mjs";
export { MixerHub } from "./relay.mjs";
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "../.open-next/worker.js";

const worker = {
  fetch(request,env,ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/mixer/monitor" || url.pathname === "/api/mixer/bridge") {
      if (url.origin !== "https://media.imamalicenter.org") return new Response("Forbidden",{status:403});
      return relay.fetch(request,env);
    }
    return app.fetch(request,env,ctx);
  }
};
export default worker;
