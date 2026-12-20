import { isDeepStrictEqual } from "node:util";
import { adSubjectKinds, type AdSubjectKind, type ContentCalendar, type CreativeBrief, type StrategyDraft } from "./brief";
import { preferencesForBrief, extractPreferences } from "./campaign-preferences";
import {
  approvedStrategies, dailyCalendar, excludesOffers, MARKETING_RESPONSE_SCHEMA, norm, record, text, validateCampaignProposal,
} from "./marketing-contract";
import { campaignStateContext, campaignStateReply, replyContradictsCampaign, type CampaignState } from "./campaign-state";
import { retrieveConversationHistory, type HistoryTurn } from "./context-budget";
import type { MarketingModel, ModelTool, ToolContext } from "./marketing-core";

const TOOLS = new Set([
  "inspect_workspace", "inspect_campaign", "save_brief", "patch_brief", "prepare_image_quote", "revise_copy",
  "request_visual_revision", "read_generation_status", "list_saved_ads", "plan_month",   "search_conversation",
  "search_catalog", "inspect_references", "remember_preference", "revise_typography",
  "prepare_official_publish", "prepare_official_schedule", "prepare_official_promotion",
]);

const string = { type: "string" };
const schemas = MARKETING_RESPONSE_SCHEMA.properties;
const changedFields = ["subject", "productIds", "audience", "objective", "concept", "artDirection", "composition", "lighting", "environment",
  "cameraDirection", "mood", "palette", "headline", "supportingCopy", "caption", "cta", "format", "channel", "aspectRatio", "destinationUrl"] as const;
const copyFields = new Set<string>(["headline", "supportingCopy", "caption", "cta"]);
const visualFields = new Set<string>(["concept", "artDirection", "composition", "lighting", "environment", "cameraDirection", "mood", "palette"]);
const object = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const subject = object({ name: string, kind: { type: "string", enum: adSubjectKinds }, sourceName: { anyOf: [string, { type: "null" }] } });
const textPatchFields = changedFields.filter((field) => !["subject", "productIds", "palette"].includes(field));
const patchOperations = { type: "array", items: { anyOf: [
  object({ field: { type: "string", enum: textPatchFields }, value: string }),
  object({ field: { type: "string", enum: ["subject"] }, value: subject }),
  object({ field: { type: "string", enum: ["productIds", "palette"] }, value: { type: "array", items: string } }),
] } };
const briefSchema = (schemas.brief as { anyOf: [ReturnType<typeof object>, unknown] }).anyOf[0];

export function nativeExecutionTools(): ModelTool[] {
  const tool = (name: string, description: string, properties: Record<string, unknown> = {}) => ({
    name, description, parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
  });
  return [
    tool("inspect_workspace", "Read the workspace, customer preferences, catalog and owned reference metadata."),
    tool("inspect_campaign", "Read the active campaign and its persisted state."),
    tool("search_conversation", "Search earlier customer and assistant messages, or read a page preceding a turn number. Earlier assistant suggestions are not confirmed facts.", {
      query: string, beforeTurn: { anyOf: [{ type: "integer" }, { type: "null" }] },
    }),
    tool("search_catalog", "Find catalog items and their verified facts by name or description.", { query: string }),
    tool("inspect_references", "Check selected, owned reference files for dimensions and whether they can be used."),
    tool("remember_preference", "Save an explicit, standing preference. Quote the customer's current message as the source.",
      { field: { type: "string", enum: ["preferredName", "audience", "objective", "voice", "noOffers"] }, value: string, source: string }),
    tool("save_brief", "Create a first or separate draft. Anchor its subject in the customer's words or workspace, or select catalog products by name.", {
      scope: { type: "string", enum: ["new", "active"] },
      brief: object({ ...briefSchema.properties, cameraDirection: { anyOf: [string, { type: "null" }] } }),
    }),
    tool("patch_brief", "Revise the current ad. Include only the fields the customer asked to change. productIds takes owned catalog IDs. Copy-only edits reuse saved artwork.", {
      changes: patchOperations, preserveVisualDirection: { type: "boolean" },
    }),
    tool("prepare_image_quote", "Read the current stored quote and the next available approval control."),
    tool("revise_typography", "Adjust the saved preview's text placement, type size, or weight without generating an image.", {
      role: { type: "string", enum: ["headline", "support", "cta"] },
      alignment: { anyOf: [{ type: "string", enum: ["left", "center", "right"] }, { type: "null" }] },
      position: { anyOf: [{ type: "string", enum: ["top", "middle", "bottom"] }, { type: "null" }] },
      family: { anyOf: [{ type: "string", enum: ["sans", "editorial"] }, { type: "null" }] },
      weight: { anyOf: [{ type: "string", enum: ["regular", "bold"] }, { type: "null" }] },
      size: { anyOf: [{ type: "integer" }, { type: "null" }] },
    }),
    tool("request_visual_revision", "Prepare a new image quote while retaining the saved image. First use patch_brief if the request changes the visual direction. Does not generate or spend."),
    tool("read_generation_status", "Read the actual saved advertisement and processing status."),
    tool("list_saved_ads", "Find the customer's previously saved, accessible advertisement previews."),
    tool("plan_month", "Save a reviewable monthly campaign calendar.", { calendar: schemas.calendar }),
    tool("prepare_official_publish", "Prepare a confirmation to post the approved ad on @adpilot.ae. This does not publish.", { caption: string }),
    tool("prepare_official_schedule", "Prepare a confirmation to schedule the approved ad on @adpilot.ae. This does not publish.", {
      caption: string, scheduledFor: string, timeZone: string,
    }),
    tool("prepare_official_promotion", "Prepare a paid promotion request for the official Meta account. This does not spend or create a campaign.", {
      objective: string, geo: string, durationDays: { type: "integer" }, budgetAmount: { type: "number" }, budgetMode: { type: "string", enum: ["daily", "lifetime"] },
    }),
  ];
}

export type ExecutedTool = {
  tool: string;
  ok: boolean;
  presentCampaign: boolean;
  approvalRequired: boolean;
  revision?: "text" | "new_image";
  brief?: CreativeBrief | null;
  calendar?: ContentCalendar | null;
  customerSummary: string;
  campaign?: CampaignState | null;
  data: unknown;
};

export type ExecutionLoopResult = {
  protocol: boolean;
  finalText: string;
  reply: string;
  status: string;
  question: { about: string; text: string } | null;
  intent: string | null;
  brief: CreativeBrief | null;
  calendar: ContentCalendar | null;
  strategies: StrategyDraft[] | null;
  presentCampaign: boolean;
  revision?: "text" | "new_image";
  advertisements?: import("../types").SavedAdPreview[];
  executed: ExecutedTool[];
  stopReason: "output_token_cap" | "empty_output" | "tool_loop_exhausted" | null;
};

type LoopInput = {
  model: MarketingModel;
  runtimeModel: string;
  instructions: string;
  messages: unknown[];
  ctx: ToolContext;
  language: import("../types").Language;
  previousRequests: string[];
  subjectContext: string[];
  history: HistoryTurn[];
  nativeTools: ModelTool[];
  responseSchema: Record<string, unknown>;
  fits: (messages: unknown[]) => boolean;
  trace?: (event: { stage: string; data: unknown }) => void;
};

const spoken = (value: string) => {
  const clean = value.trim();
  return Boolean(clean) && !/^[{[\`]/.test(clean) && !/\{\s*"/.test(clean);
};

function parsedData(text: string): Record<string, unknown> | null {
  try {
    return record(JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "")));
  } catch {
    return null;
  }
}

function questionFrom(data: Record<string, unknown> | null): { about: string; text: string } | null {
  const question = record(data?.question);
  const about = typeof question?.about === "string" ? question.about : "";
  const questionText = typeof question?.text === "string" ? question.text.trim().slice(0, 400) : "";
  return about && questionText ? { about, text: questionText } : null;
}

function strategyFrom(brief: CreativeBrief): StrategyDraft {
  return {
    title: brief.concept || brief.headline || "Ad",
    headline: brief.headline || "",
    cta: brief.cta || "",
    hook: brief.headline || "",
    visualDirection: brief.artDirection || "",
    supportingCopy: brief.supportingCopy || "",
    benefit: "",
    format: brief.format === "video" ? "video" : "image",
  };
}

async function campaignFor(ctx: ToolContext, startNew = false): Promise<string | null> {
  if (ctx.campaignId && !startNew) return ctx.campaignId;
  if (ctx.surface !== "business") return null;
  const draft = await ctx.writes.createDraft(ctx.customerText, startNew);
  if (!draft.id) return null;
  ctx.campaignId = draft.id;
  return draft.id;
}

function savedImage(ctx: ToolContext): boolean {
  return ctx.snapshot.activeCampaign?.savedImage === true;
}

function briefChanges(previous: CreativeBrief | null, stored: CreativeBrief) {
  const keys = [...new Set([...Object.keys(previous ?? {}), ...Object.keys(stored)])] as (keyof CreativeBrief)[];
  return keys.filter((key) => previous ? !isDeepStrictEqual(previous[key], stored[key])
    : stored[key] != null && (!Array.isArray(stored[key]) || stored[key].length > 0));
}

function readBriefPatch(data: Record<string, unknown>, request: string) {
  if (!Array.isArray(data.changes) || !data.changes.length) return null;
  const fields = new Map<(typeof changedFields)[number], unknown>();
  for (const item of data.changes) {
    const operation = record(item);
    const field = changedFields.find((allowed) => operation?.field === allowed);
    if (!field || fields.has(field)) return null;
    const value = operation?.value;
    if (field === "subject") {
      const selected = record(value);
      if (!text(selected?.name) || !adSubjectKinds.includes(selected?.kind as AdSubjectKind)) return null;
    } else if (field === "productIds" || field === "palette") {
      if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || !entry.trim()
          || field === "palette" && !/^#[a-f\d]{6}$/iu.test(entry))) return null;
    } else if (typeof value !== "string") return null;
    fields.set(field, value);
  }
  const preserveVisual = data.preserveVisualDirection === true
    || /\b(?:keep|preserve|leave) (?:the |its )?(?:visual direction|visuals|composition|lighting|environment|palette|camera direction)\b|(?:خلي|خلّي|حافظ على|اترك)\s+(?:نفس\s+)?(?:الإخراج|التوجه البصري|الإضاءة|التكوين|زاوية الكاميرا)/iu.test(request);
  if (preserveVisual && [...fields.keys()].some((field) => visualFields.has(field))) return { error: "visual_direction_locked" } as const;
  const copyOnly = /\b(?:only|just) (?:change |edit |replace |update )?(?:the )?(CTA|call to action|headline)\b|\b(?:change|edit|replace|update) (?:the )?(CTA|call to action|headline) only\b|(?:بس|فقط)\s+(?:غيّر|غير|عدّل|عدل|بدي|بدّي)?\s*(الدعوة(?: إلى الإجراء| الأخيرة)?|العنوان)/iu.exec(request);
  const lockedCopy = copyOnly ? (/headline|العنوان/iu.test(copyOnly[0]) ? "headline" : "cta") : null;
  if (lockedCopy && [...fields.keys()].some((field) => field !== lockedCopy)) {
    return { error: "unrequested_fields", field: lockedCopy } as const;
  }
  return { fields };
}

async function executeDeclaredTool(
  name: string,
  data: Record<string, unknown>,
  input: LoopInput,
): Promise<ExecutedTool> {
  const { ctx, language } = input;
  const native = input.nativeTools.length > 0;
  const arabic = language === "ar";
  const base = { tool: name, approvalRequired: false, presentCampaign: false, customerSummary: "", data: {} as unknown };
  if (name === "inspect_workspace") {
    return {
      ...base, ok: true,
      data: {
        preferences: ctx.snapshot.persistentPreferences ?? null,
        customerName: ctx.snapshot.customerName ?? null,
        name: ctx.snapshot.name, category: ctx.snapshot.category, goals: ctx.snapshot.marketingGoals,
        products: ctx.snapshot.products.slice(0, 12).map((product) => ({ id: product.id, name: product.name })),
        photos: ctx.snapshot.assets.filter((asset) => asset.kind === "product_photo").length,
        activeCampaign: ctx.snapshot.activeCampaign ?? null,
        confirmed: {
          subject: ctx.snapshot.previousBrief?.subject?.name ?? ctx.snapshot.draftFacts.productName,
          audience: ctx.snapshot.previousBrief?.audience ?? ctx.snapshot.draftFacts.audience,
          objective: ctx.snapshot.previousBrief?.objective ?? ctx.snapshot.draftFacts.objective,
          offer: ctx.snapshot.previousBrief?.verifiedOffer ?? ctx.snapshot.draftFacts.offer,
        },
      },
    };
  }
  if (name === "search_conversation") {
    const query = text(data.query);
    if (query) return { ...base, ok: true, data: { matches: retrieveConversationHistory(input.history, query) } };
    const before = typeof data.beforeTurn === "number" && Number.isSafeInteger(data.beforeTurn)
      ? Math.max(0, Math.min(input.history.length, data.beforeTurn - 1)) : input.history.length;
    const start = Math.max(0, before - 8);
    return { ...base, ok: true, data: { beforeTurn: start + 1,
      messages: input.history.slice(start, before).map(({ role, text }, i) => ({ role, turn: start + i + 1, text: text.slice(0, 700) })) } };
  }
  if (name === "search_catalog") {
    const query = norm(text(data.query));
    const products = ctx.snapshot.products.filter((product) => !query ||
      norm(product.name + " " + product.description).includes(query)).slice(0, 8);
    return { ...base, ok: true, data: { products: products.map(({ id, name, verifiedFacts, photoAssetId }) =>
      ({ id, name, facts: verifiedFacts?.slice(0, 8), hasPhoto: Boolean(photoAssetId) })) } };
  }
  if (name === "inspect_references") {
    const ids = [...new Set([
      ...(ctx.snapshot.previousBrief?.productAssetIds ?? []),
      ...(ctx.snapshot.selectedPhotoAssetId ? [ctx.snapshot.selectedPhotoAssetId] : []),
    ])];
    const photos = await ctx.inspectReferences?.(ids) ?? [];
    return { ...base, ok: Boolean(photos.length), data: { photos, inspected: "file_metadata" } };
  }
  if (name === "remember_preference") {
    const field = text(data.field);
    const value = text(data.value);
    const source = text(data.source);
    const evidence = norm(source);
    if (!ctx.writePreference || !evidence || !norm(ctx.customerText).includes(evidence) || value.length > 200 ||
        (field === "noOffers" ? value !== "true" || !excludesOffers(source) : !value || !evidence.includes(norm(value)))) {
      return { ...base, ok: false, data: { error: "preference_not_confirmed", saved: false } };
    }
    const saved = await ctx.writePreference(field, field === "noOffers" ? true : value);
    if (saved) ctx.snapshot.persistentPreferences = saved;
    return { ...base, ok: Boolean(saved), data: { saved: Boolean(saved), field, value: saved ? value : null },
      customerSummary: saved ? (arabic ? "تم حفظ تفضيلك." : "I saved that preference.") : "" };
  }
  if (name === "revise_typography") {
    const role = text(data.role);
    const choices = { alignment: ["left", "center", "right"], position: ["top", "middle", "bottom"],
      family: ["sans", "editorial"], weight: ["regular", "bold"] };
    const style: Record<string, unknown> = {};
    for (const [key, values] of Object.entries(choices)) {
      if (values.includes(text(data[key]))) style[key === "alignment" ? "align" : key] = data[key];
    }
    if (typeof data.size === "number" && Number.isInteger(data.size) && data.size >= 25 && data.size <= 120) style.size = data.size;
    if (!ctx.campaignId || !savedImage(ctx) || !ctx.renderTypography || !["headline", "support", "cta"].includes(role)
        || !Object.keys(style).length) return { ...base, ok: false, data: { error: "typography_unavailable" } };
    const rendered = await ctx.renderTypography(ctx.campaignId, { [role]: style });
    return { ...base, ok: rendered, presentCampaign: rendered, data: { rendered, generated: false, charged: false },
      customerSummary: rendered ? (arabic ? "تم حفظ تنسيق النص الجديد على الصورة." : "I saved the new text layout on the image.") : "" };
  }
  if (name === "inspect_campaign" || name === "read_generation_status") {
    const verified = ctx.campaignId && ctx.readCampaignState ? await ctx.readCampaignState(ctx.campaignId) : null;
    const campaign = verified ?? ctx.snapshot.activeCampaign ?? null;
    return {
      ...base, ok: Boolean(campaign), presentCampaign: Boolean(campaign && campaign.stage !== "drafting"),
      campaign: verified,
      customerSummary: campaign ? "" : (arabic ? "ما في إعلان محفوظ في هذه المحادثة." : "There is no saved ad in this conversation."),
      data: campaign ?? { error: "no_campaign" },
    };
  }
  if (name === "prepare_official_publish" || name === "prepare_official_schedule" || name === "prepare_official_promotion") {
    const action = name === "prepare_official_schedule" ? "schedule" : name === "prepare_official_promotion" ? "promote" : "publish";
    const scheduledFor = typeof data.scheduledFor === "string" ? data.scheduledFor : undefined;
    const timeZone = typeof data.timeZone === "string" ? data.timeZone : "Asia/Dubai";
    if (action === "schedule" && scheduledFor && Number.isNaN(new Date(scheduledFor).getTime())) {
      return { ...base, ok: false, data: { published: false, error: "invalid_schedule" } };
    }
    return {
      ...base, ok: true, presentCampaign: Boolean(ctx.campaignId),
      customerSummary: arabic
        ? "جهزت التأكيد على @adpilot.ae. لم يتم النشر أو إنفاق أي ميزانية إعلانية."
        : "The confirmation is ready for @adpilot.ae. Nothing was posted and no advertising budget was spent.",
      data: {
        action, destination: "@adpilot.ae", published: false, promoted: false, confirmationRequired: true,
        caption: typeof data.caption === "string" ? data.caption.slice(0, 2200) : "",
        scheduledFor, timeZone: action === "schedule" ? timeZone : undefined,
        objective: typeof data.objective === "string" ? data.objective : undefined,
        geo: typeof data.geo === "string" ? data.geo : undefined,
        durationDays: typeof data.durationDays === "number" ? data.durationDays : undefined,
        budgetAmount: typeof data.budgetAmount === "number" ? data.budgetAmount : undefined,
        budgetCurrency: action === "promote" ? "AED" : undefined,
      },
    };
  }
  if (name === "list_saved_ads") {
    const ads = await ctx.readSavedAds?.() ?? [];
    return { ...base, ok: true, data: { advertisements: ads } };
  }
  if (name === "prepare_image_quote" || name === "request_visual_revision") {
    const campaignId = ctx.campaignId;
    let campaign = campaignId && ctx.readCampaignState ? await ctx.readCampaignState(campaignId) : null;
    if (name === "request_visual_revision" && campaignId && campaign && (campaign.stage === "ready" || campaign.stage === "review_preview")) {
      const pending = extractPreferences(ctx.snapshot, ctx.customerText, null, false);
      const saved = await ctx.writes.savePlan(campaignId, {
        brief: null, strategies: ctx.memory.strategies, calendar: null, recommendedIndex: ctx.memory.recommendedIndex,
        preferences: { ...pending.next, pendingVisualRevision: true }, reopenConfirmedBrief: true,
        expectedVersion: ctx.snapshot.draftVersion,
      });
      if (saved !== true) return { ...base, ok: false, data: { saved: false, error: "draft_write_failed" } };
      campaign = await ctx.readCampaignState?.(campaignId) ?? null;
    }
    if (!campaign || campaign.stage === "drafting") {
      return { ...base, ok: false, data: { error: "no_validated_brief", generated: false } };
    }
    const approvalRequired = campaign.stage === "approve_quote";
    return { ...base, ok: true, presentCampaign: true, approvalRequired, campaign,
      revision: name === "request_visual_revision" && campaign.pendingVisualRevision ? "new_image" : undefined,
      customerSummary: campaignStateReply(campaign, language), data: campaign };
  }
  if (name === "plan_month") {
    const pending = extractPreferences(ctx.snapshot, ctx.customerText, data.preferences ?? data.calendar, true);
    const products = ctx.snapshot.products.filter((product) => pending.next.productIds.includes(product.id));
    const calendar = dailyCalendar(data.calendar, ctx.customerText, {
      verifiedOffer: pending.next.verifiedOffer, productAssetIds: pending.next.productAssetIds,
      format: pending.next.format ?? "both", objective: pending.next.objective || ctx.snapshot.marketingGoals,
      noOffers: pending.next.noOffers === true, language: language === "ar" ? "ar" : "en",
    }, products, text(record(data.calendar)?.title) || (arabic ? "خطة الشهر" : "Monthly plan"), ctx.snapshot);
    if (!calendar) return { ...base, ok: false, data: { saved: false, error: "calendar_incomplete" } };
    const campaignId = await campaignFor(ctx);
    if (!campaignId) return { ...base, ok: false, data: { saved: false, error: "draft_write_failed" } };
    const saved = await ctx.writes.savePlan(campaignId, {
      brief: null, strategies: null, calendar, recommendedIndex: 0, preferences: pending.next,
    });
    if (saved !== true) return { ...base, ok: false, data: { saved: false, error: "draft_write_failed" } };
    ctx.memory.calendar = calendar;
    return {
      ...base, ok: true, presentCampaign: true, calendar,
      customerSummary: arabic ? `تم حفظ خطة ${calendar.durationDays} يوم.` : `A ${calendar.durationDays}-day plan is saved.`,
      data: { saved: true, days: calendar.durationDays, generated: false },
    };
  }
  if (name !== "save_brief" && name !== "revise_copy" && name !== "patch_brief") return { ...base, ok: false, data: { error: "unknown_tool" } };
  if (name === "revise_copy" && !savedImage(ctx)) {
    return { ...base, ok: false, data: { saved: false, error: "no_saved_image", charged: false, generated: false } };
  }
  const startNew = name === "save_brief" && data.scope === "new" && Boolean(ctx.campaignId);
  const snapshot = startNew ? { ...ctx.snapshot,
    previousBrief: null, previousCalendar: null, campaignPreferences: undefined, activeCampaign: null, approvedOffer: null,
    selectedPhotoAssetId: ctx.snapshot.customerSelection?.assetId,
    draftFacts: { productName: null, objective: null, audience: null, format: null, offer: null },
  } : ctx.snapshot;
  const previous = startNew ? null : ctx.memory.brief ?? snapshot.previousBrief ?? null;
  if (native && name === "save_brief" && previous) {
    return { ...base, ok: false, data: { saved: false, error: "use_patch_brief" } };
  }
  const patch = name === "patch_brief" ? readBriefPatch(data, ctx.customerText) : null;
  if (name === "patch_brief" && (!previous || !patch || !patch.fields)) {
    return { ...base, ok: false, data: { saved: false, error: patch?.error ?? (previous ? "invalid_patch" : "no_active_brief"), field: patch?.field } };
  }
  const requested = new Set(Array.isArray(data.changedFields)
    ? data.changedFields.filter((field): field is string => typeof field === "string" && changedFields.some((allowed) => allowed === field))
    : []);
  if (patch?.fields) for (const field of patch.fields.keys()) requested.add(field);
  const edit = record(data.adEdit ?? data.brief);
  const rawBrief = patch?.fields && previous ? { ...previous, ...Object.fromEntries(patch.fields) }
    : name === "revise_copy" && previous ? {
    ...previous, headline: text(edit?.headline) || previous.headline,
    supportingCopy: typeof edit?.supportingCopy === "string" ? edit.supportingCopy : previous.supportingCopy,
  } : record(data.brief);
  const proposal = validateCampaignProposal(rawBrief, snapshot, ctx.customerText, language,
    startNew ? [] : input.previousRequests, startNew ? [] : input.subjectContext, requested, native);
  if ("error" in proposal && proposal.error) {
    return { ...base, ok: false, data: { saved: false, error: proposal.error, field: "field" in proposal ? proposal.field : null } };
  }
  if (!proposal.brief) return { ...base, ok: false, data: { saved: false, error: "missing_brief" } };
  const allowed = new Set(requested);
  if (patch?.fields) {
    if (requested.has("subject")) allowed.add("productIds");
    if (allowed.has("productIds")) {
      allowed.add("subject");
      allowed.add("productAssetIds");
    }
    if (excludesOffers(ctx.customerText)) {
      allowed.add("noOffers");
      allowed.add("verifiedOffer");
    }
  }
  const proposed = proposal.brief;
  const brief = patch?.fields && previous
    ? { ...previous, ...Object.fromEntries([...allowed].map((field) => [field, proposed[field as keyof CreativeBrief]])) }
    : name === "revise_copy" && previous ? { ...previous, headline: proposed.headline, supportingCopy: proposed.supportingCopy } : proposed;
  const applied = briefChanges(previous, brief);
  const preserved = previous ? Object.keys(previous).filter((field) => !applied.includes(field as keyof CreativeBrief)) : [];
  const unmet = [...requested].filter((field) => !applied.some((appliedField) => appliedField === field));
  if (previous && (unmet.length || !applied.length)) {
    if (patch?.fields && !applied.length && [...patch.fields].every(([field, value]) => isDeepStrictEqual(previous[field], value))) {
      const campaign = ctx.campaignId ? await ctx.readCampaignState?.(ctx.campaignId) : null;
      return { ...base, ok: true, presentCampaign: Boolean(campaign), campaign, data: { saved: false, alreadyCurrent: true,
        requested: [...requested], applied: [], preserved, revision: campaign?.revision ?? null, generated: false, charged: false } };
    }
    return { ...base, ok: false, data: { saved: false, error: "requested_changes_missing", requested: [...requested], applied, preserved, unmet } };
  }
  if (name === "revise_copy" && applied.some((field) => !copyFields.has(field))) {
    return { ...base, ok: false, data: { saved: false, error: "requires_new_brief" } };
  }
  if (patch?.fields?.has("productIds") && !isDeepStrictEqual(brief.productIds, patch.fields.get("productIds"))) {
    return { ...base, ok: false, data: { saved: false, error: "unverified_products", field: "productIds" } };
  }
  const pending = extractPreferences(snapshot, ctx.customerText, data.preferences ?? data.brief, false);
  const names = brief.productIds.flatMap((id) => snapshot.products.find((product) => product.id === id)?.name ?? []);
  const preferences = preferencesForBrief(patch?.fields ? pending.before : pending.next, brief, names);
  const copyOnly = applied.every((field) => copyFields.has(field));
  const strategies = patch?.fields && copyOnly && ctx.memory.strategies?.length
    ? ctx.memory.strategies.map((strategy, index) => index === ctx.memory.recommendedIndex ? {
      ...strategy,
      ...(applied.includes("headline") ? { headline: brief.headline ?? "", hook: brief.headline ?? "" } : {}),
      ...(applied.includes("supportingCopy") ? { supportingCopy: brief.supportingCopy ?? "" } : {}),
      ...(applied.includes("cta") ? { cta: brief.cta ?? "" } : {}),
    } : strategy)
    : approvedStrategies(data.strategies, { ...proposal, brief }, true) ?? [strategyFrom(brief)];
  const stage = snapshot.activeCampaign?.stage ?? "";
  const textOverlay = name === "revise_copy" || Boolean(patch?.fields && copyOnly && savedImage(ctx));
  const materialRevision = !startNew && !textOverlay && savedImage(ctx);
  if (materialRevision) preferences.pendingVisualRevision = true;
  const campaignId = await campaignFor(ctx, startNew);
  if (!campaignId) return { ...base, ok: false, data: { saved: false, error: "draft_write_failed" } };
  const saved = await ctx.writes.savePlan(campaignId, {
    brief, strategies, calendar: null, recommendedIndex: patch?.fields && copyOnly ? ctx.memory.recommendedIndex : 0, preferences,
    verifiedFacts: proposal.facts.map((fact) => ({ fact, source: "Customer" })),
    textOverlay, reopenConfirmedBrief: !textOverlay && ["ready", "review_preview", "approve_quote", "blocked"].includes(stage),
    expectedVersion: startNew ? null : ctx.snapshot.draftVersion, returnStoredBrief: native,
  });
  if (!saved) return { ...base, ok: false, data: { saved: false, error: "draft_write_failed", requested: [...requested] } };
  const stored = typeof saved === "object" ? saved.storedBrief : native ? null : brief;
  const actual = stored ? briefChanges(previous, stored) : [];
  if (!stored || briefChanges(brief, stored).length) {
    return { ...base, ok: false, data: { saved: false, error: "stored_brief_mismatch", requested: [...requested],
      actual, revision: typeof saved === "object" ? saved.revision : null } };
  }
  ctx.memory.brief = stored;
  ctx.memory.strategies = strategies;
  if (startNew) ctx.snapshot = snapshot;
  const needsRender = textOverlay && actual.some((field) => ["headline", "supportingCopy", "cta"].includes(field));
  const rendered = needsRender && ctx.renderCopy ? await ctx.renderCopy(campaignId, stored, actual).catch(() => false) : false;
  const persisted = await ctx.readCampaignState?.(campaignId);
  if (native) {
    ctx.snapshot.previousBrief = stored;
    ctx.snapshot.campaignPreferences = preferences;
    if (persisted) ctx.snapshot.activeCampaign = campaignStateContext(persisted);
  }
  const revision = persisted?.revision ?? (typeof saved === "object" ? saved.revision : null);
  if (revision) ctx.snapshot.draftVersion = revision;
  return {
    ...base, ok: true, presentCampaign: true, brief: stored, campaign: persisted,
    revision: textOverlay ? "text" : materialRevision ? "new_image" : undefined,
    customerSummary: needsRender
      ? rendered ? (arabic ? "تم تحديث النص على الصورة المحفوظة." : "I updated the text on the saved image.")
        : (arabic ? "تم حفظ النص الجديد، لكن تطبيقه على الصورة لم يكتمل." : "The revised text is saved. Applying it to the image didn’t finish.")
      : persisted ? campaignStateReply(persisted, language)
        : (arabic ? "تم حفظ الموجز." : "The brief is saved."),
    data: { saved: true, campaignId, requested: [...requested], applied: actual, preserved, revision,
      values: Object.fromEntries(actual.map((field) => [field, stored[field]])),
      requirements: needsRender && !rendered ? "render_copy" : persisted?.stage ?? "review_brief", rendered, headline: stored.headline, generated: false, charged: false },
  };
}

function unmetAction(data: Record<string, unknown>, executed: ExecutedTool[]): string | null {
  const revision = data.revision;
  const action = data.action;
  const savedBrief = executed.some((item) => item.ok && (item.tool === "save_brief" || item.tool === "revise_copy"));
  if (revision === "new_image" && !executed.some((item) => item.ok && item.tool === "request_visual_revision")) {
    return "request_visual_revision has not succeeded, so no new image or quote was prepared.";
  }
  if (revision === "text" && !executed.some((item) => item.ok && item.tool === "revise_copy")) {
    return "revise_copy has not succeeded, so the saved image was not changed.";
  }
  if ((action === "save_draft" || record(data.brief)) && !savedBrief) {
    return "save_brief has not succeeded, so the brief was not saved.";
  }
  return null;
}

export async function runStructuredExecution(input: LoopInput): Promise<ExecutionLoopResult> {
  const executed: ExecutedTool[] = [];
  const recordExecution = (result: ExecutedTool) => {
    executed.push(result);
    const receipt = record(result.data);
    input.trace?.({ stage: "tool_execution", data: {
      tool: result.tool, ok: result.ok, campaignId: input.ctx.campaignId,
      approvedActionAvailable: result.approvalRequired, revision: receipt?.revision ?? null,
      requested: receipt?.requested ?? [], persisted: receipt?.saved ? receipt.applied ?? [] : [],
      preserved: receipt?.preserved ?? [], error: receipt?.error ?? null,
      remaining: receipt?.requirements ?? receipt?.stage ?? null, rendered: receipt?.rendered ?? null,
    } });
  };
  let messages = input.messages;
  let finalText = "";
  let protocol = false;
  let stopReason: ExecutionLoopResult["stopReason"] = null;
  let data: Record<string, unknown> | null = null;
  const acceptedIds = new Set<string>();
  for (let step = 0; step < 4; step += 1) {
    if (step > 0 && !input.fits(messages)) {
      stopReason = "tool_loop_exhausted";
      break;
    }
    let response;
    try {
      response = await input.model.complete({
        model: input.runtimeModel, instructions: input.instructions, input: messages,
        tools: input.nativeTools, responseSchema: input.responseSchema,
      });
    } catch (error) {
      if (!executed.some((item) => item.ok && item.customerSummary)) throw error;
      stopReason = "tool_loop_exhausted";
      break;
    }
    if (input.nativeTools.length && response.toolCalls?.length) {
      protocol = true;
      const transcript: unknown[] = [...(response.reasoning ?? [])];
      let accepted = 0;
      for (const call of response.toolCalls.slice(0, 4)) {
        if (!input.nativeTools.some((tool) => tool.name === call.name) || !/^call_[\w-]{1,100}$/.test(call.callId) || acceptedIds.has(call.callId)) continue;
        acceptedIds.add(call.callId);
        accepted += 1;
        const args = parsedData(call.arguments);
        let result: ExecutedTool;
        try {
          if (!args) throw new Error("invalid_tool_arguments");
          result = await executeDeclaredTool(call.name, args, input);
        } catch {
          result = { tool: call.name, ok: false, presentCampaign: false, approvalRequired: false, customerSummary: "", data: { error: "tool_failed" } };
        }
        recordExecution(result);
        transcript.push({ type: "function_call", call_id: call.callId, name: call.name, arguments: call.arguments },
          { type: "function_call_output", call_id: call.callId, output: JSON.stringify({ ok: result.ok, data: result.data }) });
      }
      if (!accepted || !input.fits([...messages, ...transcript])) {
        stopReason = "tool_loop_exhausted";
        break;
      }
      messages = [...messages, ...transcript];
      continue;
    }
    if (response.incompleteReason && !(response.toolCalls || []).length) {
      stopReason = "output_token_cap";
      break;
    }
    finalText = response.outputText || "";
    data = parsedData(finalText);
    if (!data) {
      if (!finalText.trim()) stopReason = "empty_output";
      break;
    }
    const declared = typeof data.tool === "string" && TOOLS.has(data.tool) ? data.tool : "none";
    const status = typeof data.status === "string" ? data.status : "";
    if (!status && declared === "none") break;
    protocol = true;
    if (input.nativeTools.length) break;
    if (declared !== "none") {
      let result: ExecutedTool;
      try {
        result = await executeDeclaredTool(declared, data, input);
      } catch {
        result = { tool: declared, ok: false, presentCampaign: false, approvalRequired: false, customerSummary: "", data: { saved: false, error: "tool_failed" } };
      }
      recordExecution(result);
      const note = { role: "user", content: JSON.stringify({ toolResult: { tool: result.tool, ok: result.ok, data: result.data } }).slice(0, 1200) };
      const next = [...messages, note];
      const slim = [messages.at(-1), note].filter(Boolean);
      const fitted = input.fits(next) ? next : input.fits(slim) ? slim : null;
      if (!fitted || step === 3) {
        stopReason = "tool_loop_exhausted";
        break;
      }
      messages = fitted;
      continue;
    }
    if (status === "working") {
      const next = [...messages, { role: "user", content: JSON.stringify({ toolResult: { ok: false, error: "No tool ran. Call one tool, or set status to question, approval, or complete." } }) }];
      if (!input.fits(next) || step === 3) {
        stopReason = "tool_loop_exhausted";
        break;
      }
      messages = next;
      continue;
    }
    const missing = unmetAction(data, executed);
    if (missing && step < 3) {
      const next = [...messages, { role: "user", content: JSON.stringify({ toolResult: { ok: false, error: missing } }) }];
      if (input.fits(next)) {
        messages = next;
        continue;
      }
    }
    break;
  }
  const replyText = typeof data?.reply === "string" ? data.reply.trim() : spoken(finalText) ? finalText.trim() : "";
  const last = [...executed].reverse().find((item) => item.customerSummary);
  const lastMutation = [...executed].reverse().find((item) => ["save_brief", "patch_brief", "revise_copy", "plan_month", "prepare_image_quote", "request_visual_revision", "remember_preference", "revise_typography"].includes(item.tool));
  const native = input.nativeTools.length > 0;
  const wantsCampaign = native && (data?.showCampaign === true || data?.intent === "request_production");
  const hasPresentation = executed.some((item) => item.ok && item.presentCampaign);
  const directlyPresented = wantsCampaign && !hasPresentation && input.ctx.campaignId
    ? await input.ctx.readCampaignState?.(input.ctx.campaignId) : null;
  const presentCampaign = hasPresentation || Boolean(directlyPresented && directlyPresented.stage !== "drafting");
  const campaign = directlyPresented ?? executed.findLast((item) => item.campaign)?.campaign ?? input.ctx.snapshot.activeCampaign;
  const failedMutation = lastMutation && !lastMutation.ok;
  const requestedMutation = native && ["create_ad", "revise_ad", "create_calendar", "revise_calendar"].includes(text(data?.intent));
  const missingMutation = requestedMutation && !lastMutation && data?.status !== "question";
  const recoveryReply = input.language === "ar" ? "ما تأكد تنفيذ التغيير. فيك تراجع النسخة المحفوظة، أو توضح أي جزء بدك يتغير."
    : "I couldn’t confirm that update. You can review any existing draft in this conversation.";
  const failedRender = record(lastMutation?.data)?.requirements === "render_copy";
  const contradictory = native && (replyContradictsCampaign(replyText, campaign ?? { stage: "drafting" })
    || (!presentCampaign && /(?:card below|in the ad card|في البطاقة أدناه|اضغط.*في البطاقة)/iu.test(replyText))
    || ((failedMutation || missingMutation || !lastMutation) && /\b(?:i(?:'ve| have)? (?:saved|updated|changed|drafted|created)|successfully saved|is now saved)\b|تم (?:حفظ|تحديث|تعديل)|(?:حفظت|عدّلت) (?:الموجز|الإعلان)/iu.test(replyText))
    || (failedRender && /(?:updated|applied|changed).{0,35}(?:on|to) the (?:saved )?(?:image|artwork)|(?:على|في) (?:الصورة|التصميم)/iu.test(replyText)));
  const reply = spoken(replyText) && !contradictory ? replyText
    : last?.customerSummary || (directlyPresented && presentCampaign ? campaignStateReply(directlyPresented, input.language) : recoveryReply);
  const saved = [...executed].reverse().find((item) => item.ok && item.brief);
  const visual = [...executed].reverse().find((item) => item.ok && item.revision);
  return {
    protocol, finalText, reply, status: typeof data?.status === "string" ? data.status : "complete",
    question: data?.status === "question" ? questionFrom(data) : null,
    intent: typeof data?.intent === "string" ? data.intent : null,
    brief: saved?.brief ?? null,
    calendar: [...executed].reverse().find((item) => item.calendar)?.calendar ?? null,
    strategies: input.ctx.memory.strategies,
    presentCampaign,
    advertisements: record(executed.findLast((item) => item.ok && item.tool === "list_saved_ads")?.data)?.advertisements as import("../types").SavedAdPreview[] | undefined,
    revision: visual?.revision,
    executed, stopReason,
  };
}
