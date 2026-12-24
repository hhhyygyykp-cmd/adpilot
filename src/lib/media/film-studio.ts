import {
  aiFilm,
  reviewFilm,
  studioBrief,
  type Asset,
  type Timeline,
} from "./film-plan";
import { localFilm } from "./film-local";
import type { StoryInput } from "./video-story";
import type { ShotPlan } from "./shot-plan";
import { renderStudio } from "./studio-render";

// Internal use only. The host owns the approved model transport and the
// customer/quote check. No transport is selected from user data.
export async function draftStudioFilm(
  input: StoryInput,
  shots: ShotPlan,
  settings: Parameters<typeof studioBrief>[2],
  assets: Asset[],
  director?: {
    mode: "mock" | "local-model" | "model";
    model: string;
    complete: Parameters<typeof aiFilm>[3];
  },
) {
  const spec = input.spec;
  if (spec.businessId !== settings.workspace)
    throw Error("Studio workspace mismatch");
  const requested = new Set([...spec.references, ...spec.clips]);
  if (
    assets.length !== requested.size ||
    assets.some(
      (a) =>
        a.workspace !== settings.workspace ||
        !requested.has(a.id) ||
        (a.kind === "footage") !== spec.clips.includes(a.id),
    )
  )
    throw Error("Studio media selection changed");
  const brief = studioBrief(input, shots, settings);
  const timeline = director
    ? await aiFilm(
        brief,
        assets,
        director.model,
        director.complete,
        director.mode,
      )
    : localFilm(brief, assets);
  return { timeline, review: reviewFilm(timeline) };
}
export function renderReviewedFilm(
  workspace: string,
  timeline: Timeline,
  assets: Asset[],
  approval: string,
) {
  return renderStudio({
    format: "film-v1",
    workspace,
    timeline,
    assets,
    approval,
  });
}

// Internal review boundary, never echo the blocked customer text.
export async function reviewStudioDraft(
  ...args: Parameters<typeof draftStudioFilm>
) {
  try {
    return { status: "draft" as const, ...(await draftStudioFilm(...args)) };
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "Film review required: direction requires review"
    )
      return {
        status: "needs-review" as const,
        code: "direction",
        message: "تحتاج تعليمات الإعلان إلى مراجعة قبل إرسالها للمخرج.",
      };
    if (
      error instanceof Error &&
      [
        "missing call to action",
        "insufficient visual progression",
        "copy mapping requires review",
      ].some((reason) => error.message === "Film review required: " + reason)
    )
      return {
        status: "needs-review" as const,
        code: "storyboard",
        message:
          "تحتاج المشاهد وربط النصوص والدعوة الختامية إلى مراجعة قبل التنفيذ.",
      };
    throw error;
  }
}

import {
  conceptRequest,
  fromCompletion,
  type ConceptModel,
} from "./film-concept";
import { assembleConcept } from "./film-assembly";
import type { Brief } from "./film-plan";

// Internal opt-in only. No changes to customer generation, quotes or model routing.
export async function draftConceptFilm(
  brief: Brief,
  assets: Asset[],
  director: {
    model: ConceptModel;
    mode: "mock" | "model";
    complete: (body: ReturnType<typeof conceptRequest>) => Promise<unknown>;
  },
) {
  const body = conceptRequest(
    brief,
    assets,
    director.model,
    director.mode === "model" ? "external" : "offline",
  );
  const result = await director.complete(body);
  let value: unknown;
  try {
    value = fromCompletion(result);
  } catch {
    return {
      status: "rejected" as const,
      reason: "incomplete or invalid completion",
      approved: false as const,
    };
  }
  return assembleConcept(brief, assets, value, director.mode);
}
