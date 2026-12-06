import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { runScheduledTasks } from "./lib/scheduled";

const serverEntry = createServerEntry({
  fetch(request, options) {
    return handler.fetch(request, options);
  },
});

export default {
  ...serverEntry,
  // Cron Trigger (wrangler.jsonc `triggers.crons`): scheduled publishing, job checks, metrics and cleanup.
  scheduled(_event: ScheduledController, _env: unknown, context: ExecutionContext) {
    context.waitUntil(runScheduledTasks());
  },
};
