import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { sql } from "../db";
import { extractBusinessDetails } from "../conversation/business-agent";
import { extractProduct } from "../conversation/extract";
import { detail } from "./video-direction";
import { SpendingError } from "./spending";
import { uuid, type VideoSpec } from "./video-options";

type Input = Record<string, unknown>;
const key = randomBytes(32);
function optionalId(v: unknown) {
  if (v === undefined || v === null || v === "") return null;
  if (!uuid(v)) throw new SpendingError("Invalid context", 400);
  return v.toLowerCase();
}

// Never copy a transcript, an assistant reply, a contact detail or an old
// offer into provider input. Extract short product facts from customer turns.
export function productFromChat(messages: unknown, names: string[]) {
  if (!Array.isArray(messages)) return "";
  for (
    let i = messages.length - 1;
    i >= Math.max(0, messages.length - 30);
    i--
  ) {
    const turn = messages[i];
    if (
      turn?.role !== "customer" ||
      typeof turn.text !== "string" ||
      turn.skipped
    )
      continue;
    const text = turn.text
      .slice(0, 650)
      .normalize("NFKC")
      .replace(/[\u064b-\u065f]/g, "");
    if (
      /^(?:(?:بدي|ممكن|اعمل|اعمللي|اريد|أريد)\s+)*(?:فيديو|إعلان|اعلان|ريلز?)(?: جديد)?[.؟! ]*$|^(?:(?:i want|make|create|a|new|an)\s+)*(?:video|reel|ad)[.!? ]*$/iu.test(
        text.trim(),
      )
    )
      continue;
    const named = names.filter(
      (item) =>
        item.length >= 3 && text.toLowerCase().includes(item.toLowerCase()),
    );
    if (named.length === 1) return detail(named[0], 70);
    const phrase = text.match(
      /(?:فيديو|ريلز?|إعلان|اعلان)\s*(?:عن\s+|لـ?\s*)|\b(?:video|reel|ad)\s+(?:of|for|about)\s+/iu,
    );
    const tail = phrase
      ? text
          .slice((phrase.index ?? 0) + phrase[0].length)
          .split(/[،,;؟!?\n]|\s+(?:بسعر|سعره|للتواصل|بصوت|with|for|at)\s+/iu)[0]
      : "";
    const previous = messages[i - 1];
    const reply = extractBusinessDetails(text, {
      profile: {
        name: "",
        productsServices: "",
        targetCustomers: "",
        location: "",
        marketingGoals: "",
      },
      previousAgentText:
        previous?.role === "agent" && typeof previous.text === "string"
          ? previous.text
          : "",
    }).productsServices;
    const product = detail(
      tail ||
        extractProduct(text, null) ||
        reply ||
        (turn.field === "productName" || turn.field === "productsServices"
          ? text
          : ""),
      68,
    );
    if (
      product &&
      product.split(/\s+/).length <= 9 &&
      !/^(it|that|my product|this|المنتج|هذا|هالمنتج|نفسي|ه|ي|نا|جديد|فيديو)$/iu.test(
        product,
      ) &&
      !/password|secret|token|كلمة المرور|مفتاح|instructions?|تعليمات/iu.test(
        product,
      )
    )
      return product;
  }
  return "";
}
// Screen the entire field before selecting a complete sentence or clause.
// Never hand the model a half-word, or copy an unbounded business profile.
export function storeDescription(value: unknown) {
  const text = detail(value, 361);
  if (/[\u0000-\u001f]/.test(text)) return "";
  if (Array.from(text).length <= 360) return text;
  const prefix = Array.from(text).slice(0, 360).join("");
  for (const separator of [/[.!?؟。](?=\s|$)/u, /[,،;؛]/u, /\s/u]) {
    const tail = prefix.split(separator).at(-1) ?? "";
    const end = prefix.length - tail.length - 1;
    if (end >= 24) return prefix.slice(0, end).trim();
  }
  return "";
}

export async function resolveBrief(
  customer: string,
  s: VideoSpec,
  input: Input,
) {
  const campaignId = optionalId(input.campaignId),
    threadId = optionalId(input.conversationId),
    productId = optionalId(input.productId);
  const args = [customer, s.businessId];
  const [profile] = await sql<{
    category: string;
    name: string;
    products_services: string;
    personal_workspace: boolean;
  }>(
    `select b.name,b.category,b.products_services,b.personal_workspace from businesses b join customers c on c.id=b.customer_id where b.customer_id=$1 and b.id=$2 and (c.account_type<>'individual' or b.personal_workspace)`,
    args,
  );
  if (!profile) throw new SpendingError("Workspace unavailable", 404);
  const products = profile.personal_workspace
    ? []
    : await sql<{ id: string; name: string; photo: string }>(
        `select p.id,p.name,p.product_photo_asset_id as photo from business_products p join businesses b on b.id=p.business_id where b.customer_id=$1 and b.id=$2`,
        args,
      );
  const selected = products.find((p) => p.id === productId);
  if (productId && !selected)
    throw new SpendingError("Product unavailable", 404);
  const [campaign] = campaignId
    ? await sql<{ product_name: string; assistant_conversation_id: string }>(
        `select product_name,assistant_conversation_id from campaigns where customer_id=$1 and business_id=$2 and id=$3`,
        [...args, campaignId],
      )
    : [];
  if (campaignId && !campaign)
    throw new SpendingError("Campaign unavailable", 404);
  const thread = threadId || campaign?.assistant_conversation_id;
  const [chat] = thread
    ? await sql<{ messages: unknown; product: string }>(
        `select t.messages,c.product_name as product from assistant_conversations t left join campaigns c on t.campaign_id=c.id and c.customer_id=t.customer_id and c.business_id=t.business_id where t.customer_id=$1 and t.business_id=$2 and t.id=$3 and t.archived_at is null`,
        [...args, thread],
      )
    : [];
  if (threadId && !chat)
    throw new SpendingError("Conversation unavailable", 404);
  const matches = products.filter((p) => s.references.includes(p.photo));
  const photo = matches.length === 1 ? detail(matches[0].name, 72) : "";
  const fromChat = chat
    ? productFromChat(
        chat.messages,
        products.map((p) => p.name),
      ) || detail(chat.product, 75)
    : "";
  const store = profile.personal_workspace
    ? ""
    : storeDescription(profile.products_services) ||
      detail(profile.category, 56) ||
      detail(profile.name, 60);
  const subject =
    detail(selected?.name, 72) ||
    photo ||
    detail(campaign?.product_name, 75) ||
    fromChat ||
    detail(s.headline, 70);
  const source =
    selected || photo
      ? "catalog"
      : campaign?.product_name
        ? "campaign"
        : fromChat
          ? "conversation"
          : s.headline
            ? "headline"
            : s.references.length
              ? "photo"
              : "store";
  const auto =
    subject ||
    (s.references.length
      ? "the exact product shown in the selected reference"
      : store);
  const custom = s.prompt.trim();
  if (!custom && !auto)
    throw new SpendingError(
      s.language === "ar"
        ? "اختر منتجًا أو محادثة أو صورة، أو اكتب اسم المنتج فقط."
        : "Choose a product, conversation or photo, or enter just the product name.",
      400,
    );
  return {
    brief: custom
      ? subject &&
        (selected || threadId || campaignId) &&
        !custom.includes(subject) &&
        custom.length + subject.length + 2 <= 900
        ? subject + ". " + custom
        : custom
      : auto,
    source: custom ? "custom" : source,
    productId,
    campaignId,
    threadId,
  };
}

// Bind the draft to the customer, settings and original proposal. The quote then binds their exact edits.
// A deploy invalidates pending drafts, never approved jobs or financial history.
export function draftProof(identity: unknown) {
  return createHmac("sha256", key)
    .update(JSON.stringify(identity))
    .digest("hex");
}
export function reviewedDirections(
  input: Input,
  proof: string,
  opening: boolean,
  s: VideoSpec,
) {
  const issue = () =>
    new SpendingError(
      s.language === "ar"
        ? "راجع نص الفيديو والافتتاحية إن وجدت ووافق عليه من جديد."
        : "Review and approve the current video prompt before pricing.",
      409,
    );
  if (input.approvePrompt !== true || input.reviewKey !== proof) throw issue();
  function read(v: unknown) {
    if (
      typeof v !== "string" ||
      !v.trim() ||
      v.length > 2000 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)
    )
      throw issue();
    return v.trim();
  }
  const direction = read(input.approvedPrompt);
  if (!opening && input.approvedOpening !== undefined) throw issue();
  if (s.voiceover && !s.recorded && !direction.includes(s.voiceover))
    throw new SpendingError(
      s.language === "ar"
        ? "عدّل التعليق الصوتي في الاستوديو ثم راجع النص."
        : "Edit the voiceover in Studio and review again.",
      409,
    );
  return {
    direction,
    opening: opening ? read(input.approvedOpening) : undefined,
  };
}
