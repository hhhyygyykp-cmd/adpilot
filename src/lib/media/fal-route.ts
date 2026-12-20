import "server-only";

import { falKeyProblem, readFalKey } from "./fal-key";
import { paidRequest, SpendingError } from "./spending";
import { prepareFalInput } from "./fal-input";
import { requireCustomer } from "../auth";
import { errorJson, json, readJson } from "../http";
import { clientKey, rateLimit } from "../rate-limit";
import { FAL_RATE_LIMITS, type FalKind } from "./fal-models";
import { FalRequestError, falAccount, startFalGeneration, syncFalGeneration } from "./fal-service";
import { PaidGenerationApprovalRequired } from "../paid-generation";
import { falBudget } from "./fal-jobs";

export async function handleFalRoute(request: Request, kind: FalKind) {
  const auth = await requireCustomer(request);
  if ("error" in auth && auth.error) return auth.error;
  try {
    if (request.method === "GET") {
      const requestId = new URL(request.url).searchParams.get("requestId")?.trim();
      if (!requestId) return json({
        ...await falAccount(auth.customer.id, kind),
        available: process.env.ADPILOT_OPENAI_ONLY !== "1" && !process.env.ADPILOT_LOCAL_TEST_MODE && !falKeyProblem(readFalKey()),
      });
      const job = await syncFalGeneration(auth.customer.id, kind, requestId);
      return json({ job, budget: await falBudget(auth.customer.id) });
    }
    const body = await readJson<{approvePrompt?:boolean;approvedPrompt?:string;quoteOnly?:boolean;quoteId?:string;authorizePaid?:boolean;maximumCost?:number}>(request);
    if (!body) return errorJson("Invalid request",400);
    let prepared;
    try { prepared = prepareFalInput(kind,body); }
    catch { return errorJson("Invalid generation settings",400); }
    if (falKeyProblem(readFalKey())) return errorJson("Media service unavailable",503);
    if (kind === "video" && (body.approvePrompt !== true || body.approvedPrompt !== prepared.prompt))
      return errorJson("Review and approve the video prompt before pricing.", 409);
    const rule = FAL_RATE_LIMITS[kind];
    const limited = await rateLimit(clientKey(request, `fal:${body.quoteOnly ? "quote:" : ""}${kind}:${auth.customer.id}`), body.quoteOnly ? 60 : rule.limit, rule.windowMs);
    if (!limited.ok) return errorJson("Too many generations. Try again shortly.", 429);
    return await paidRequest(auth.customer.id, prepared, prepared.costUsd, body, async () => {
      const job = await startFalGeneration(auth.customer.id, kind, body);
      return json({ job, budget: await falBudget(auth.customer.id) }, job.status === "failed" ? 502 : 200);
    });
  } catch (error) {
    if (error instanceof PaidGenerationApprovalRequired) return errorJson(error.message, 403);
    if (error instanceof SpendingError || error instanceof FalRequestError) return errorJson(error.message, error.status);
    return errorJson("Generation failed", 500);
  }
}
