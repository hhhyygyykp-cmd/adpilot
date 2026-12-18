import { startOfficialScheduleWorker } from "./lib/instagram/schedule-worker";
import { sql } from "./lib/db";
import { reconcileJobs } from "./lib/media/pending-jobs";
import { syncFalGeneration } from "./lib/media/fal-service";

import { runVideoWorker } from "./lib/media/video-worker";

const mode = process.env.ADPILOT_LOCAL_TEST_MODE;
const railway = process.env.ADPILOT_RAILWAY === "1";
if (!mode && process.env.DATABASE_URL && process.env.NEXT_PHASE !== "phase-production-build") {
  setTimeout(runVideoWorker, 1500).unref();
}
const active = process.env.ADPILOT_WORKERS_ENABLED === "1";
if ((!mode || mode === "full-live") && process.env.DATABASE_URL?.trim() && (!railway || active)) {
  startOfficialScheduleWorker();
  if (active && !mode && process.env.FAL_KEY?.trim()) {
    let busy = false;
    setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await reconcileJobs(sql, syncFalGeneration);
      } catch {
        console.warn("Media job reconciliation unavailable");
      } finally {
        busy = false;
      }
    }, 60_000).unref();
  }
}
