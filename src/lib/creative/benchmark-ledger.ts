export type LedgerCostKind = "reserved" | "measured" | "conservative_estimate" | "released";

export type LedgerEntry = {
  reservationId: string;
  id: string;
  label: string;
  maximumUsd: number;
  measuredUsd: number | null;
  reconciledUsd: number;
  costKind: LedgerCostKind;
  inputTokens: number | null;
  outputTokens: number | null;
  note: string;
};

export class SpendingLedger {
  private entries: LedgerEntry[] = [];
  private held = 0;
  private sequence = 0;
  private maxUsd: number;

  constructor(maxUsd: number) {
    this.maxUsd = maxUsd;
  }

  reserve(input: { id: string; label: string; maximumUsd: number }): { ok: true; reservationId: string } | { ok: false; error: string } {
    if (!Number.isFinite(input.maximumUsd) || input.maximumUsd <= 0) {
      return { ok: false, error: `${input.label} has no positive cost ceiling, so it was not reserved.` };
    }
    if (this.held + input.maximumUsd > this.maxUsd + 0.0001) {
      return { ok: false, error: "The next request would exceed the benchmark budget." };
    }
    const reservationId = `${input.id}:${this.sequence}`;
    this.sequence += 1;
    this.held += input.maximumUsd;
    this.entries.push({
      reservationId,
      id: input.id,
      label: input.label,
      maximumUsd: input.maximumUsd,
      measuredUsd: null,
      reconciledUsd: input.maximumUsd,
      costKind: "reserved",
      inputTokens: null,
      outputTokens: null,
      note: "",
    });
    return { ok: true, reservationId };
  }

  reconcile(reservationId: string, actual: { measuredUsd: number | null; inputTokens?: number | null; outputTokens?: number | null; note?: string }) {
    const entry = this.entries.find((item) => item.reservationId === reservationId);
    if (!entry || entry.costKind !== "reserved") throw new Error("That reservation is not open.");
    entry.inputTokens = actual.inputTokens ?? null;
    entry.outputTokens = actual.outputTokens ?? null;
    entry.note = actual.note ?? "";
    if (actual.measuredUsd !== null && Number.isFinite(actual.measuredUsd) && actual.measuredUsd >= 0) {
      this.held += actual.measuredUsd - entry.maximumUsd;
      entry.measuredUsd = actual.measuredUsd;
      entry.reconciledUsd = actual.measuredUsd;
      entry.costKind = "measured";
      return;
    }
    entry.measuredUsd = null;
    entry.reconciledUsd = entry.maximumUsd;
    entry.costKind = "conservative_estimate";
  }

  release(reservationId: string, note: string) {
    const entry = this.entries.find((item) => item.reservationId === reservationId);
    if (!entry || entry.costKind !== "reserved") return;
    this.held -= entry.maximumUsd;
    entry.measuredUsd = null;
    entry.reconciledUsd = 0;
    entry.costKind = "released";
    entry.note = note;
  }

  summary() {
    const measuredUsd = Number(this.entries.reduce((sum, entry) => sum + (entry.measuredUsd ?? 0), 0).toFixed(4));
    const estimatedHoldUsd = Number(this.entries.filter((entry) => entry.costKind === "conservative_estimate").reduce((sum, entry) => sum + entry.reconciledUsd, 0).toFixed(4));
    return {
      maxUsd: this.maxUsd,
      heldUsd: Number(this.held.toFixed(4)),
      measuredUsd,
      estimatedHoldUsd,
      entries: this.entries.map((entry) => ({ ...entry })),
    };
  }
}
