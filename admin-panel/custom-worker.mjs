// OpenNext generates the fetch handler at build time.
import handler from "./.open-next/worker.js";
import { runScheduledGrowth } from "./src/lib/growth-runner.ts";

export default {
  fetch: handler.fetch,
  async scheduled(event, env) {
    await runScheduledGrowth(event, env);
  },
};
