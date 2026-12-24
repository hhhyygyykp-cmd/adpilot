import { creative, staging, screening, inspection } from "./director-model.mjs";
import { createHash } from "node:crypto";
const hash = (b) => createHash("sha256").update(b).digest("hex");
const compact = (s) =>
  s?.trim()?.replace(/^(none|null|n\/a|لا يوجد|لا شيء|—|-)$/iu, "") || "";
export function necessaryQuestion(plan, direction, edit) {
  const question = plan.missing.trim();
  const requirement = plan.requiredBy?.trim();
  return Boolean(
    requirement &&
      requirement.length >= 2 &&
      [direction, edit].some((s) => s?.includes(requirement)) &&
      /^[^?؟]{3,179}[?؟]$/u.test(question) &&
      !/هل (?:تفضل|ترغب|تريد|تحب)|would you (?:like|prefer)|do you want/iu.test(
        question,
      ),
  );
}
export function evidencePass(v, plan, report) {
  return (
    !report.review.findings.length &&
    !report.editorial.length &&
    v.identity &&
    v.truthful &&
    v.readable &&
    v.continuity &&
    v.persuasive &&
    v.distinct &&
    !v.artwork.length &&
    v.proof.length === plan.beats.length &&
    plan.beats.every(({ id }, index) => {
      const scene = report.timeline.scenes[index];
      return (
        scene?.program?.beat === id &&
        v.proof.some(
          (p) =>
            p.beat === id &&
            p.observed.trim() &&
            report.frames.includes(p.frame) &&
            p.frame >= scene.from &&
            p.frame < scene.to,
        )
      );
    })
  );
}
export async function produce({
  brief,
  assets,
  history,
  parent,
  edit,
  replay,
  remote,
  tool,
  stage,
  render,
  submit,
  save,
  preview,
  validate,
  describe,
  receipts,
  sign,
}) {
  const prior = edit || replay ? [] : history;
  const alternate = !!prior.length;
  const original = assets.filter((a) => !a.origin?.startsWith("generated"));
  const ar = brief.locale === "ar";
  const comparison = /قبل.{0,25}بعد|before.{0,25}after/iu.test(brief.direction);
  const required = describe()[0].constraints;
  const artAllowed = () => {
    if (!remote?.art || replay) return false;
    const q = remote.quota?.();
    return !q || q.images === undefined || (q.images > 0 && q.calls >= 3 &&
      q.remainingMicros >= q.artHold + q.responseHold * 3);
  };
  const licensedVideo = []; // Requests are persisted. Only a separately approved host can acquire a take.
  function requiresTake(requests) {
    const valid = requests.every(
      (r) =>
        plan.beats.some(
          (b) => b.id === r.beat && b.evidence === "realistic motion",
        ) &&
        (r.source === "new" || assets.some((a) => a.id === r.source)) &&
        r.direction.trim().length >= 8,
    );
    if (!valid) {
      feedback = {
        problem:
          "A video request must refer to a realistic motion beat by its exact ID and identify an available asset ID or new. Address still environments with artwork or layers. Never request generated video to fabricate evidence.",
        incorrectRequests: requests,
        attempt: ++replans,
      };
      plan = null;
    }
    return valid;
  }
  const log = [],
    initial = assets.length;
  const hasRoom = (count) => {
    const q = remote?.quota?.();
    return (
      !q ||
      q.calls === undefined ||
      (q.calls >= count && q.remainingMicros >= count * q.responseHold)
    );
  };
  const assigned = new Map();
  let confirmedMissing = false, triedWithoutVideo = false;
  function tryExistingMedia(requests) {
    // Separately purchased video is never needed just to satisfy our own idea.
    if (!remote || triedWithoutVideo || required.requiresRealFootage ||
        required.needsNewView || comparison || !hasRoom(3)) return false;
    triedWithoutVideo = true;
    feedback = {
      unavailable: requests,
      problem: "External video is not available. If this action is your own creative choice, invent an equally persuasive executable idea without it. Keep any explicit customer requirement for the action. Never substitute synthetic proof.",
    };
    plan = null;
    return true;
  }
  let plan,
    cut,
    last,
    lastIssue,
    correction,
    feedback,
    frames = [],
    fixes = 0,
    replans = 0;
  const context = () => ({
    assigned: Object.fromEntries(assigned),
    input: describe(),
    available: assets.map((a) => ({
      id: a.id,
      isolated: !!a.matte,
      kind: a.kind,
      origin: a.origin,
    })),
    tools: {
      newImageOrEdit: artAllowed(),
      requestVideo: "requires separate approval",
      motion: "isolated compositor",
      palette: (brief.colors || []).filter(x=>/^#[a-f0-9]{6}$/i.test(x)).slice(0,5),
      budget: remote?.quota?.(),
    },
    previous: history,
    alternate,
    edit,
    keepUnlessEdited: edit ? parent : undefined,
    feedback,
    correction,
    log,
  });
  const finish = async (state, message, extra = {}) =>
    submit({
      state,
      message,
      plan,
      treatment: cut,
      receipts,
      generated: assets.slice(initial).map((a) => ({
        id: a.id,
        hash: hash(a.bytes),
        provenance: a.provenance,
      })),
      videoRequests: licensedVideo,
      ...extra,
    });
  const review = (issue) =>
    finish(
      "review",
      ar
        ? "المشاهد تحتاج مراجعة. لم تُعتمد نسخة نهائية."
        : "Needs review. No approved cut.",
      { issue },
    );
  const material = (m) => finish("material", m);
  const ask = async (name, prompt, fields = {}, pics = []) => {
    await stage(
      name === "audit" ? "screen" : name === "inspect" ? "compose" : name,
    );
    return tool(name, prompt, { ...context(), ...fields }, [
      ...assets.flatMap(preview),
      ...pics,
    ]);
  };
  function missing() {
    if (
      comparison &&
      !original.some((a) => a.kind === "footage") &&
      original.filter((a) => a.kind === "photo").length < 2
    )
      return ar
        ? "ممكن ترفق لقطة حقيقية لنفس العمل قبل وبعد، أو الصورتين من نفس الزاوية؟"
        : "Supply the actual before and after views of the same work.";
    if (
      (required.requiresRealFootage || required.needsNewView) &&
      !original.some((a) => a.kind === "footage")
    )
      return ar
        ? "ممكن ترفق الفيديو الأصلي اللي بيوثّق الحركة أو الزاوية المطلوبة؟"
        : "Please attach footage documenting the requested action or view.";
  }
  const repairable = () => !replay && fixes < 1;
  async function acquire(requests) {
    for (const request of requests) {
      if (
        !plan.beats.some(
          (b) => b.id === request.beat && b.evidence !== "authentic",
        )
      )
        return "Do not synthesize a factual event.";
      if (!artAllowed())
        return "No approved image generation available. Revise using available layers, or ask for a source.";
      let ref = request.source,
        direction = request.direction,
        previous;
      while (true) {
        const quota = remote.quota?.();
        if (
          quota &&
          (quota.calls < 3 ||
            quota.images < 1 ||
            quota.remainingMicros < quota.artHold + quota.responseHold * 3)
        )
          return "Reserve the final composition and review. No more funded art.";
        if (assets.length >= 10)
          return "Inventory full; use available sources.";
        if (
          !direction.trim() ||
          direction.length > 1400 ||
          !(
            ref === "new" ||
            [...assets, previous].some(
              (a) => a?.kind === "photo" && a.id === ref,
            )
          )
        )
          return "Image request lacks a valid direction or source.";
        await stage("compose");
        const candidate = await remote.art(
          { artSource: ref, artDirection: direction },
          previous ? [...assets, previous] : assets,
        );
        if (
          candidate.workspace !== brief.workspace ||
          !/^G[1-9]\d*$/.test(candidate.id) ||
          assets.some((a) => a.id === candidate.id) ||
          !candidate.allowDirector ||
          candidate.origin !== "generated-image"
        )
          throw Error("Invalid candidate");
        const verdict = await ask(
          "inspect",
          inspection,
          {
            plan,
            request,
            ref,
            direction,
            candidate: candidate.id,
            order: "last picture is candidate",
          },
          preview(candidate),
        );
        const decision = {
          beat: request.beat,
          id: candidate.id,
          source: ref,
          direction,
          decision: verdict.decision,
          reason: verdict.reason,
          hash: hash(candidate.bytes),
        };
        log.push(decision);
        receipts.push({ stage: "image", ...decision });
        if (verdict.decision === "accept") {
          const accepted = {
            ...candidate,
            cleared: true,
            visualReview: "accepted",
          };
          await save(accepted);
          assets.push(accepted);
          assigned.set(request.beat, [
            ...(assigned.get(request.beat) || []),
            candidate.id,
          ]);
          break;
        }
        if (verdict.decision === "reject" || !verdict.direction.trim())
          return "Rejected candidate. Replan using accepted materials.";
        previous = candidate;
        ref = verdict.decision === "edit" ? candidate.id : request.source;
        direction = verdict.direction;
        if (log.length >= 10) return "Image safety limit reached.";
      }
    }
  }
  const deliver = async (ok, issue) => {
    if (!last) return review(issue);
    const { mp4, report, verdict, treatment, story } = last;
    cut = treatment;
    plan = story;
    return finish(
      ok ? "preview" : "review",
      ok
        ? ar
          ? "المعاينة جاهزة."
          : "Preview available."
        : ar
          ? "المعاينة غير معتمدة. راجع تطابق المشاهد والمنتج والنص."
          : "Unapproved preview. Review the performance, identity and copy.",
      { mp4, report, verdict, signature: sign(cut), hasPreview: true, issue },
    );
  };
  if (missing()) return material(missing());
  if (replay) {
    validate(parent, []);
    const r = await render(parent);
    last = { ...r, treatment: parent, story: null };
    return deliver(
      false,
      "Local replay of saved edit, no new visual authorization",
    );
  }
  for (let iteration = 0; iteration < 7; iteration++) {
    if (!hasRoom(plan ? 2 : 3))
      return deliver(
        false,
        "Insufficient approval for production and visual review",
      );
    if (!plan) {
      if (replans > 2)
        return deliver(false, "No executable revision after feedback");
      assigned.clear();
      plan = await ask("concept", creative);
      if (compact(plan.missing)) {
        if (!confirmedMissing && original.length && hasRoom(3)) {
          confirmedMissing = true;
          feedback = {
            question: plan.missing.slice(0, 200),
            instruction:
              "Independently reconsider whether this evidence was required by the customer or is only needed by your own proposed concept. If optional, invent an executable alternative using the available evidence and return missing empty. If indispensable, state a short precise question.",
          };
          plan = null;
          continue;
        }
        if (necessaryQuestion(plan, brief.direction, edit))
          return material(plan.missing.trim());
        feedback = {
          question: plan.missing.slice(0, 180),
          problem:
            "Unsubstantiated missing evidence. Only ask one question for a required fact or asset tied to exact customer words in requiredBy. No preferences, upsells or optional claims. Otherwise leave missing and requiredBy empty and direct a feasible story.",
        };
        plan = null;
        if (++replans > 2)
          return review("no specific actionable evidence question");
        continue;
      }
      if (
        !plan.beats.length ||
        new Set(plan.beats.map((b) => b.id)).size !== plan.beats.length ||
        plan.beats.some((b) => !b.id.trim() || !b.visible.trim())
      ) {
        feedback = "Define unique concrete visual beats.";
        plan = null;
        continue;
      }
      if (plan.video.length) {
        if (!requiresTake(plan.video) || tryExistingMedia(plan.video)) continue;
        licensedVideo.push(...plan.video);
        return material(
          ar
            ? "الحركة تتطلب تصويرًا حقيقيًا أو موافقة منفصلة على توليد فيديو."
            : "Supply the action or approve separate video acquisition.",
        );
      }
      if (
        plan.beats.some((b) => b.evidence === "authentic") &&
        !original.length
      )
        return material(
          ar
            ? "أرفق دليلًا أصليًا للمشهد المطلوب."
            : "Attach original evidence.",
        );
      const error = await acquire(plan.artwork);
      if (error) {
        if (++replans > 2) return review(error);
        feedback = error;
        plan = null;
        continue;
      }
    }
    if (!hasRoom(2))
      return deliver(false, "No remaining approval to compose and review");
    const draft = await ask(
      "compose",
      staging,
      { plan, revisionOf: cut, extraFrames: frames.length },
      frames,
    );
    if (draft.video.length) {
      if (!requiresTake(draft.video) || tryExistingMedia(draft.video)) continue;
      licensedVideo.push(...draft.video);
      return material(
        ar
          ? "تحتاج اللقطة لفيديو أصلي أو موافقة توليد منفصلة."
          : "Provide footage or approve external motion separately.",
      );
    }
    if (draft.artwork.length) {
      feedback =
        (await acquire(draft.artwork)) ||
        "Requested art is now in inventory. Execute.";
      if (feedback.startsWith("No approved")) plan = null;
      continue;
    }
    if (compact(draft.problem)) {
      feedback = draft.problem;
      plan = null;
      continue;
    }
    try {
      if (draft.events.length !== plan.beats.length)
        throw Error("Every approved beat needs exactly one executed scene");
      const events = draft.events.map((event, i) => {
        const beat = plan.beats[i];
        if (event.beat !== beat.id) throw Error("Wrong beat order");
        const refs = [
          event.take,
          ...event.layers.map((l) => l.source.replace(/^(?:pool|ground|cut):/, "")),
        ];
        if (
          assigned.has(beat.id) &&
          !assigned.get(beat.id).every((id) => refs.includes(id))
        )
          throw Error(
            "Use the accepted artwork for " +
              beat.id +
              ": " +
              assigned.get(beat.id).join(", "),
          );
        if (
          beat.evidence === "authentic" &&
          !original.some((a) => refs.includes(a.id))
        )
          throw Error("Missing authentic proof in " + beat.id);
        if (beat.evidence === "realistic motion" && !event.take)
          throw Error(
            "Real movement requires a take. Request a video or replan.",
          );
        return { ...event, event: beat.visible };
      });
      cut = {
        ...draft,
        version: "scene-v2",
        idea: plan.visualIdea,
        audience: plan.audience,
        argument: plan.progression,
        events,
        closing: events.at(-1)?.line || "",
      };
      const timeline = validate(cut, prior);
      if (timeline?.scenes) {
        const { reviewFilm } = await import("../src/lib/media/film-plan.ts");
        const risks = reviewFilm(timeline).editorialRisks;
        if (risks.length)
          throw Error("Revise before rendering: " + risks.join(", ") +
            ". Show a distinct visual event using real footage, an independently composed subject or a new asset. Map any closing text to the final event.");
      }
      if (last && JSON.stringify(cut) === JSON.stringify(last.treatment))
        return deliver(false, "unchanged correction");
    } catch (e) {
      lastIssue = e.message;
      feedback = { problem: lastIssue, attempt: ++replans };
      if (replans > 2) break;
      if (!last && replans === 2) plan = null;
      continue;
    }
    await stage(fixes ? "repair" : "render");
    let result;
    try {
      result = await render(cut);
    } catch (e) {
      // Only correct known creative mistakes. Never spend another model call
      // interpreting a missing encoder, sandbox failure or timeout.
      if (e.killed || e.signal || !/Error: (?:move type|invalid (?:shape|layer|reveal|path|motion)|empty vector|photo layer |hidden |fully obscured|unreadable|mask mismatch|missing layer|foreground not isolated|transition must)/i.test(String(e.stderr || "")))
        return deliver(false, "Renderer failed. Check isolation and media locally before any further calls.");
      feedback = lastIssue =
        e.stderr?.match(/Error: [^\n]{1,135}/)?.[0] ||
        "Rendering failed. Check source, text bounds, geometry and motion curves.";
      if (++replans > 2) break;
      continue;
    }
    const { report, imgs } = result;
    last = { ...result, story: plan, treatment: cut };
    let verdict;
    try {
      verdict = await ask(
        "audit",
        screening,
        {
          plan,
          cut,
          decodedFrames: report.frames,
          technical: report.review,
          editorial: report.editorial,
          order: "source images then decoded frames",
        },
        imgs,
      );
    } catch {
      return deliver(false, "Visual review unavailable. No automatic retry.");
    }
    last = { ...result, story: plan, treatment: cut, verdict };
    if (evidencePass(verdict, plan, report)) return deliver(true);
    if (!repairable() || !hasRoom(2)) return deliver(false, verdict.reason);
    fixes++;
    frames = imgs;
    correction = {
      verdict,
      technical: report.review,
      editorial: report.editorial,
      frames: report.frames,
    };
    for (const req of verdict.artwork) assigned.delete(req.beat);
    feedback =
      (await acquire(verdict.artwork)) ||
      "Correct the specific failed events; preserve accepted portions.";
  }
  return deliver(false, lastIssue || "Production bounds reached");
}
