import { startOfficialScheduleWorker } from "./lib/instagram/schedule-worker";

const mode = process.env.ADPILOT_LOCAL_TEST_MODE;
if ((!mode || mode === "full-live") && process.env.DATABASE_URL?.trim()) {
  startOfficialScheduleWorker();
}
