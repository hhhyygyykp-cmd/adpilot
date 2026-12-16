import "server-only";

import { submitAndWait, definitelyRejected } from "../media/fal-submit";
import { fal } from "@fal-ai/client";
import { falKeyProblem, publicFalError, readFalKey } from "../media/fal-key";
import { attachFalRequest, finishFalJob, reserveFalJob } from "../media/fal-jobs";
import { downloadFalFile } from "../media/fal";
import { sniff } from "../media/sniff";
import type { SceneCall } from "./pipeline";

export async function generateCreativeScene(call: SceneCall, customerId: string, campaignId: string): Promise<Buffer> {
  const key = readFalKey();
  const problem = falKeyProblem(key);
  if (problem) throw new Error(problem);
  fal.config({ credentials: key });
  const input = falInput(call);
  const job = await reserveFalJob({
    customerId,
    kind: "image",
    modelId: call.modelId,
    prompt: call.prompt,
    settings: { modelId: call.modelId, imageSize: call.imageSize, referenceCount: call.imageUrls.length },
    costUsd: call.costUsd,
    campaignId,
  });
  if (!job) throw new Error("Testing budget reached");
  try {
    const result = await submitAndWait(call.modelId,input,id => attachFalRequest(job.id,id));
    const data = result.data as { images?: Array<{ url?: string }> };
    const url = data.images?.[0]?.url;
    await attachFalRequest(job.id, result.requestId);
    if (!url) throw new Error("The image service did not return a file.");
    const buffer = await downloadFalFile(url);
    if (!sniff(buffer)?.startsWith("image/")) throw new Error("The image service did not return an image.");
    await finishFalJob(job.id, "completed", [url], null);
    return buffer;
  } catch (error) {
    const message = publicFalError(error);
    await finishFalJob(job.id, "failed", [], message, definitelyRejected(error));
    throw new Error(message);
  }
}

function falInput(call: SceneCall): Record<string, unknown> {
  if (call.modelId === "fal-ai/gemini-3.1-flash-image-preview/edit") {
    const aspect = call.imageSize && typeof call.imageSize === "object"
      ? call.imageSize.width === call.imageSize.height ? "1:1" : call.imageSize.height > 1600 ? "9:16" : "4:5"
      : "4:5";
    return {
      prompt: call.prompt,
      image_urls: call.imageUrls,
      num_images: 1,
      aspect_ratio: aspect,
      resolution: "1K",
      output_format: "png",
      limit_generations: true,
    };
  }
  if (call.modelId === "fal-ai/flux/schnell") {
    return {
      prompt: call.prompt,
      image_size: typeof call.imageSize === "string" ? call.imageSize : "portrait_4_3",
      num_images: 1,
      num_inference_steps: 4,
      output_format: "jpeg",
      enable_safety_checker: true,
    };
  }
  return {
    prompt: call.prompt,
    image_size: call.imageSize,
    num_images: 1,
    output_format: "jpeg",
    enable_safety_checker: true,
  };
}
