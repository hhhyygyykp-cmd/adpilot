export async function register() {
  if (process.env.NEXT_RUNTIME === "edge") return;
  const { assertProductionDatabase } = await import("./lib/db-recovery");
  assertProductionDatabase();
}
