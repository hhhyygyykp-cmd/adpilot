import "server-only";

import { fal } from "@fal-ai/client";
import { falKeyProblem, readFalKey } from "./fal-key";

// The SDK retries queue submissions internally, including after ambiguous
// transport errors. A paid submission must be sent only once. Status/result
// polling can still use the SDK's read-only retry behavior.
class Rejected extends Error {}
export function definitelyRejected(error: unknown) { return error instanceof Rejected; }

export async function submitFalOnce(modelId: string, input: Record<string, unknown>, credentials?:string): Promise<string> {
  if (!/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/.test(modelId)) {
    throw new Error("Invalid media model");
  }
  const key = credentials ?? readFalKey();
  const problem = falKeyProblem(key);
  if (problem) throw new Error(problem);
  const response = await fetch(`https://queue.fal.run/${modelId}`, {
    method: "POST",
    headers: {
      authorization: `Key ${key}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify(input),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    if ([400,401,403,404,413,422,429].includes(response.status)) throw new Rejected("Media submission rejected");
    throw Object.assign(
      new Error(`The media service rejected the submission (HTTP ${response.status}). No automatic retry was made.`),
      { status: response.status },
    );
  }
  const body: unknown = await response.json();
  const requestId = body && typeof body === "object" && "request_id" in body ? body.request_id : null;
  if (typeof requestId !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) {
    throw new Error("The media service did not return a valid request id. No automatic retry was made.");
  }
  return requestId;
}

export async function submitAndWait(model: string, input: Record<string,unknown>, save:(id:string)=>Promise<void>) {
  const requestId = await submitFalOnce(model,input);
  await save(requestId);
  await fal.queue.subscribeToStatus(model,{requestId, mode:"polling", timeout: 540_000});
  const result = await fal.queue.result(model,{requestId});
  return { data:result.data, requestId };
}
