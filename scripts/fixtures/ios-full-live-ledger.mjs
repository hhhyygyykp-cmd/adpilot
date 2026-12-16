import { DatabaseSync } from "node:sqlite";

const limitMicros = 1_000_000;
const dollars = (micros) => micros / 1_000_000;

function withLedger(file, operation) {
  const database = new DatabaseSync(file);
  try {
    database.exec("pragma busy_timeout = 5000; pragma synchronous = FULL;");
    return operation(database);
  } finally {
    database.close();
  }
}

export function prepareFullLiveLedger(file) {
  withLedger(file, (database) => database.exec(`
    create table if not exists provider_calls (
      id integer primary key,
      model text not null,
      reserved_micros integer not null,
      estimated_micros integer,
      started_at text not null,
      finished_at text,
      http_status integer,
      request_id text,
      elapsed_ms integer,
      usage text,
      outcome text not null default 'pending'
    );
    create table if not exists reconciliation_events (
      provider_call_id integer primary key references provider_calls(id),
      request_id text not null,
      prior_outcome text not null,
      prior_estimated_micros integer,
      released_micros integer not null,
      reason text not null,
      reconciled_at text not null
    )
  `));
}

export function reserveFullLiveCall(file, model, micros, ceilingMicros = limitMicros) {
  if (!Number.isSafeInteger(ceilingMicros) || ceilingMicros <= 0 || ceilingMicros > limitMicros) {
    throw new Error("Invalid Full Live spending ceiling.");
  }
  // This single write statement checks and reserves under SQLite's write lock across workers.
  return withLedger(file, (database) => database.prepare(`
    insert into provider_calls (model, reserved_micros, started_at)
    select ?, ?, ?
    where coalesce((select sum(coalesce(estimated_micros, reserved_micros)) from provider_calls), 0) + ? <= ?
      and not exists (select 1 from provider_calls where estimated_micros > reserved_micros)
    returning id
  `).get(model, micros, new Date().toISOString(), micros, ceilingMicros)?.id ?? null);
}

export function finishFullLiveCall(file, id, receipt) {
  withLedger(file, (database) => database.prepare(`
    update provider_calls set estimated_micros = ?, finished_at = ?, http_status = ?, request_id = ?,
      elapsed_ms = ?, usage = ?, outcome = ? where id = ? and finished_at is null
  `).run(receipt.estimatedMicros, new Date().toISOString(), receipt.status, receipt.requestId,
    receipt.elapsedMs, receipt.usage ? JSON.stringify(receipt.usage) : null, receipt.outcome, id));
}

export function fullLiveBudget(file) {
  return withLedger(file, (database) => {
    const providers = database.prepare(`
      select model, count(*) as calls,
        coalesce(sum(estimated_micros), 0) as spent,
        coalesce(sum(case when estimated_micros is null then reserved_micros else 0 end), 0) as held,
        max(case when estimated_micros > reserved_micros then 1 else 0 end) as overrun
      from provider_calls group by model order by model
    `).all();
    const spent = providers.reduce((total, row) => total + row.spent, 0);
    const held = providers.reduce((total, row) => total + row.held, 0);
    const paused = providers.some((row) => row.overrun === 1);
    return {
      limitUsd: dollars(limitMicros),
      estimatedSpentUsd: dollars(spent),
      heldUsd: dollars(held),
      remainingUsd: paused ? 0 : dollars(Math.max(0, limitMicros - spent - held)),
      paused,
      providers: providers.map((row) => ({
        model: row.model, calls: row.calls, estimatedSpentUsd: dollars(row.spent), heldUsd: dollars(row.held),
      })),
    };
  });
}


export function reconcileAuthenticationRejection(file, id, requestId) {
  prepareFullLiveLedger(file);
  return withLedger(file, (database) => {
    database.exec("begin immediate");
    try {
      const row = database.prepare(`
        insert into reconciliation_events
        select id, request_id, outcome, estimated_micros, reserved_micros, 'upstream_http_401_before_inference', ?
        from provider_calls
        where id = ? and request_id = ? and http_status = 401 and finished_at is not null
          and usage is null and estimated_micros is null and outcome = 'provider_error'
        returning released_micros
      `).get(new Date().toISOString(), id, requestId);
      if (row) database.prepare("update provider_calls set estimated_micros = 0, outcome = 'authentication_rejected' where id = ?").run(id);
      database.exec("commit");
      return row?.released_micros ?? 0;
    } catch (error) {
      database.exec("rollback");
      throw error;
    }
  });
}
