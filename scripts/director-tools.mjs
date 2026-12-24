import "./film-loader.mjs";
import { createHash } from "node:crypto";
import sharp from "sharp";

const hash = (x) => createHash("sha256").update(x).digest("hex");
const once = new WeakSet();
// This is a host-side adapter. It cannot be activated by a request body,
// environment API key or saved director job. A host must own a new reservation,
// its spend ledger and the callback which accepts and stores reviewed art.
export function openAITools(grant) {
  if (
    !grant ||
    once.has(grant) ||
    !grant.key ||
    !grant.request ||
    !grant.workspace ||
    !(grant.expires > Date.now()) ||
    typeof grant.reserve !== "function" ||
    typeof grant.record !== "function" ||
    !Number.isSafeInteger(grant.ceilingMicros) ||
    grant.ceilingMicros <= 0
  )
    throw Error("New reservation required");
  const model = grant.model;
  if (!["gpt-5.4", "gpt-5.4-2026-03-05"].includes(model))
    throw Error("Unverified model rate");
  once.add(grant);
  const used = new Set();
  const pending = new WeakMap();
  const full = grant.production === true;
  const tokens = full ? 4800 : 1800;
  const responseHold = full ? 232000 : 107000;
  const artHold = full ? grant.imageReservationMicros : 250000;
  let calls = 0,
    images = 0,
    artId = 0;
  if (
    full &&
    (!Number.isSafeInteger(grant.calls) ||
      !Number.isSafeInteger(grant.images) ||
      grant.calls < 1 ||
      grant.images < 0 ||
      grant.images > 10 ||
      !Number.isSafeInteger(artHold) ||
      artHold < 250000)
  )
    throw Error("Invalid production reservation");
  let remaining = grant.ceilingMicros;
  async function hold(stage, micros, identity) {
    if (
      !["concept", "compose", "screen", "inspect", "audit", "art"].includes(
        stage,
      ) ||
      used.has(stage + ":" + identity) ||
      (full &&
        (stage === "art" ? images >= grant.images : calls >= grant.calls)) ||
      grant.expires <= Date.now() ||
      micros > remaining
    )
      throw Error("Reservation unavailable");
    used.add(stage + ":" + identity);
    if (stage === "art") images++;
    else calls++;
    remaining -= micros;
    const ticket = await grant.reserve({
      request: grant.request,
      workspace: grant.workspace,
      stage,
      sequence: used.size,
      micros,
      identity,
    });
    if (!ticket) throw Error("Approval required");

    return ticket;
  }
  const art =
    grant.imageModel && (full || typeof grant.accept === "function")
      ? async (plan, assets) => {
          const {
            OPENAI_REFERENCE_IMAGE_MODEL,
            referenceImagePrompt,
            editReferenceImage,
            generateSunburstImage,
            referenceImageQuote,
          } = await import("../src/lib/creative/reference-image.ts");
          const ref = assets.find((a) => a.id === plan.artSource);
          if (
            OPENAI_REFERENCE_IMAGE_MODEL !== grant.imageModel ||
            !plan.artDirection.trim() ||
            (plan.artSource !== "new" &&
              (!ref ||
                ref.workspace !== grant.workspace ||
                ref.kind !== "photo" ||
                (!ref.cleared &&
                  (!full || pending.get(ref) !== hash(ref.bytes))) ||
                !ref.allowDirector))
          )
            throw Error("Image source or model not authorized");
          const prompt = full
            ? [
                ref
                  ? "Edit the supplied source according to the art direction. Keep its real subjects, shapes, packaging, materials and existing labels exact. Never duplicate the product."
                  : "Create the requested new illustrative production asset. Do not invent the identity of a customer product.",
                "No added copy, new trademarks, watermarks or fabricated factual proof. This is a shot or layer, not a finished poster.",
                plan.artDirection,
              ].join("\n")
            : ref
              ? referenceImagePrompt(plan.artDirection)
              : "Illustrative scene only. No typography, invented evidence, brands, logos, screens or people. " +
                plan.artDirection.slice(0, 1000);
          const quote = referenceImageQuote({
            ADPILOT_REFERENCE_IMAGE_EDITS: "1",
            ADPILOT_REFERENCE_IMAGE_PROVIDER: "openai",
            OPENAI_API_KEY: grant.key,
          });
          const identity = hash(
            JSON.stringify([
              OPENAI_REFERENCE_IMAGE_MODEL,
              prompt,
              ref ? hash(ref.bytes) : null,
              "story",
            ]),
          );
          if (assets.length >= 10 || plan.artDirection.length > 1400)
            throw Error("Image inventory or direction exceeds limits");
          const ticket = await hold("art", artHold, identity);
          const common = {
            key: grant.key,
            prompt,
            format: "story",
            receipt: (entry) => grant.record(ticket, entry),
          };
          const result = ref
            ? await editReferenceImage({
                ...common,
                quote,
                photo: ref.bytes,
                mime: "image/png",
                download: () => {
                  throw Error("Unexpected download");
                },
              })
            : await generateSunburstImage(common);
          const bytes = await sharp(result, { limitInputPixels: 16000000 })
            .png()
            .toBuffer();
          // Receiving pixels is not an identity check. Never invent clearance.
          let id;
          do {
            id = "G" + ++artId;
          } while (assets.some((a) => a.id === id));
          if (full) {
            const candidate = {
              id,
              workspace: grant.workspace,
              kind: "photo",
              origin: "generated-image",
              bytes,
              protected: [],
              allowDirector: true,
              cleared: false,
              visualReview: "pending",
              provenance: identity,
            };
            pending.set(candidate, hash(bytes));
            return candidate;
          }
          const approval = await grant.accept({
            ticket,
            bytes,
            digest: hash(bytes),
            reference: ref?.id,
          });
          if (
            approval?.digest !== hash(bytes) ||
            approval.review !== "accepted" ||
            approval.allowDirector !== true
          )
            throw Error("Image needs approval");
          return {
            id,
            workspace: grant.workspace,
            kind: "photo",
            origin: "generated-image",
            bytes,
            protected: [],
            allowDirector: true,
            cleared: true,
            visualReview: "accepted",
            provenance: identity,
          };
        }
      : undefined;
  return {
    model,
    outputTokens: tokens,
    allowHistory: grant.allowHistory === true,
    quota: () => ({
      remainingMicros: remaining,
      calls: full ? grant.calls - calls : undefined,
      images: full ? grant.images - images : undefined,
      artHold,
      responseHold,
    }),
    art,
    workspace: grant.workspace,
    request: grant.request,
    async responses(body) {
      const stage = body.tool_choice?.name;
      if (
        stage === "art" ||
        body.model !== model ||
        body.store !== false ||
        body.max_output_tokens !== tokens ||
        body.tools?.length !== 1 ||
        body.tools[0].type !== "function" ||
        body.tools[0].name !== stage ||
        body.input.length !== 1
      )
        throw Error("Invalid production call");
      const content = body.input[0].content;
      if (
        content[0].type !== "input_text" ||
        content
          .slice(1)
          .some(
            (x) =>
              x.type !== "input_image" ||
              x.detail !== "low" ||
              !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(x.image_url),
          )
      )
        throw Error("Only embedded low detail views");
      const text = JSON.stringify({ ...body, input: [content[0]] });
      // Worst-case byte allowance for text plus room for tool framing and
      // individual downsampled inspection frames, never count a base64 string as text.
      if (
        Buffer.byteLength(text) + 2048 + 1024 * (content.length - 1) >
        (full ? 64000 : 32000)
      )
        throw Error("Review input exceeds allowance");
      const json = JSON.stringify({ ...body, service_tier: "default" });
      let stable = json;
      if (full) {
        const context = JSON.parse(content[0].text);
        if (context.tools) delete context.tools.budget;
        stable = JSON.stringify([
          model,
          stage,
          body.instructions,
          context,
          content.slice(1),
        ]);
      }
      const ticket = await hold(stage, responseHold, hash(stable));
      const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(100000),
        headers: {
          "content-type": "application/json",
          Authorization: "Bearer " + grant.key,
        },
        body: json,
      });
      if (!response.ok) {
        await grant.record(ticket, { status: response.status });
        throw Error("Responses status " + response.status);
      }
      const data = await response.json();
      await grant.record(ticket, { id: data.id, model, usage: data.usage });
      if (
        full &&
        (!Number.isSafeInteger(data.usage?.input_tokens) ||
          !Number.isSafeInteger(data.usage?.output_tokens) ||
          data.usage.input_tokens > 64000 ||
          data.usage.output_tokens > tokens)
      )
        throw Error("Unverified billing: stop");
      return data;
    },
  };
}
