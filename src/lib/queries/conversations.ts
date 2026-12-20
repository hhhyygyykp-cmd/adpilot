import "server-only";

import { newId } from "../crypto";
import { sql } from "../db";
import type { AssistantConversation, Business, ChatMessage } from "../types";

type Row = {
  id: string;
  title: string;
  title_source: string;
  messages: ChatMessage[];
  campaign_id: string | null;
  pending_question: AssistantConversation["pendingQuestion"];
  archived_at: string | null;
  updated_at: string;
};

const columns = "id, title, title_source, messages, campaign_id, pending_question, archived_at, updated_at";
const inWorkspace = "customer_id = $1 and business_id = $2";
const idle = "(turn_token is null or turn_started_at < now() - interval '5 minutes')";
const scope = (business: Business) => [business.customerId, business.id];

function mapConversation(row: Row): AssistantConversation {
  return {
    id: row.id, title: row.title, campaignId: row.campaign_id,
    messages: row.messages.filter(({ role }) => role === "agent" || role === "customer"),
    pendingQuestion: row.pending_question, archived: Boolean(row.archived_at),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function titleFor(text: string) {
  const base = text.trim().replace(/\s+/g, " ");
  if (/^(?:hi|hey|hello|هلا|مرحبا|اهلا|أهلاً?|السلام عليكم|تمام|آه|نعم|yes|okay|ok|who are you|شو اسمك)[!?.؟ ]*$/iu.test(base)) return null;
  return [...base].slice(0, 68).join("").trim();
}

export async function listAssistantConversations(business: Business, search = "") {
  const rows = await sql<Pick<Row, "id" | "title" | "campaign_id" | "archived_at" | "updated_at">>(
    `select id, title, campaign_id, archived_at, updated_at from assistant_conversations
     where ${inWorkspace} and ($3::text = '' or position(lower($3) in lower(title)) > 0 or exists (
       select 1 from jsonb_array_elements(messages) item
       where item->>'role' in ('customer','agent') and position(lower($3) in lower(item->>'text')) > 0
     ))
     order by archived_at is not null, updated_at desc, id`, [...scope(business), search]);
  return rows.map((row) => ({
    id: row.id, title: row.title, campaignId: row.campaign_id, archived: Boolean(row.archived_at),
    updatedAt: new Date(row.updated_at).toISOString(),
  }));
}

export async function readAssistantConversation(business: Business, id: string) {
  const [row] = await sql<Row>(
    `select ${columns} from assistant_conversations where ${inWorkspace} and id = $3`, [...scope(business), id]);
  return row ? mapConversation(row) : null;
}

export async function createAssistantConversation(business: Business, language: import("../types").Language, campaignId?: string) {
  if (campaignId) {
    const [existing] = await sql<Row>(
      `select ${columns} from assistant_conversations where ${inWorkspace} and campaign_id = $3
       order by archived_at is not null, updated_at desc limit 1`, [...scope(business), campaignId]);
    if (existing) return mapConversation(existing);
  }
  const [row] = await sql<Row>(
    `insert into assistant_conversations (customer_id, business_id, id, title, title_source, campaign_id)
     select $1, $2, $3, coalesce(nullif(left(c.product_name, 80), ''), $4),
         case when c.id is null then 'placeholder' else 'auto' end, c.id
     from (values (1)) seed(n)
     left join campaigns c on c.customer_id = $1 and c.business_id = $2 and c.id = $5::uuid
     where $5::uuid is null or c.id is not null
     returning ${columns}`, [
      ...scope(business), newId(), ({ ar: "محادثة جديدة", en: "New conversation", zh: "新对话", es: "Nueva conversación", fr: "Nouvelle conversation", ur: "نئی گفتگو" })[language], campaignId ?? null,
    ]);
  return row ? mapConversation(row) : null;
}

export async function updateAssistantConversation(business: Business, id: string, edit: { title?: string; archived?: boolean }) {
  const [row] = await sql<Row>(
    `update assistant_conversations set title = coalesce($4, title),
       title_source = case when $4::text is null then title_source else 'manual' end,
       archived_at = case when $5::boolean is null then archived_at when $5 then coalesce(archived_at, now()) else null end,
       updated_at = now()
     where ${inWorkspace} and id = $3 and ${idle} returning ${columns}`,
    [...scope(business), id, edit.title ?? null, edit.archived ?? null]);
  return row ? mapConversation(row) : null;
}

export async function deleteAssistantConversation(business: Business, id: string) {
  const rows = await sql(
    `with removed as (
       delete from assistant_conversations where ${inWorkspace} and id = $3 and ${idle} returning id
     ), clear_legacy as (
       update businesses set onboarding_state = onboarding_state - 'messages' - 'marketingDraftId'
       where id = $2 and customer_id = $1 and id in (select id from removed)
     ) select id from removed`, [...scope(business), id]);
  return rows.length > 0;
}

export async function startAssistantTurn(business: Business, id: string) {
  const token = newId();
  const [row] = await sql<Row>(
    `update assistant_conversations set turn_token = $4, turn_started_at = now()
     where ${inWorkspace} and id = $3 and archived_at is null and ${idle} returning ${columns}`,
    [...scope(business), id, token]);
  return row ? { token, conversation: mapConversation(row) } : null;
}

export async function saveAssistantTurn(business: Business, id: string, token: string, text: string,
  state: { messages: ChatMessage[]; campaignId?: string | null; pendingQuestion?: AssistantConversation["pendingQuestion"]; preferredName?: string }) {
  const [row] = await sql<Row>(
    `with campaign as (
       select id, product_name from campaigns where ${inWorkspace} and id = $6::uuid
     ), saved_turn as (
     update assistant_conversations set messages = $5::jsonb, campaign_id = (select id from campaign),
       pending_question = $7::jsonb,
       title = case when title_source in ('placeholder', 'summary', 'auto')
           then coalesce(nullif(left((select product_name from campaign), 68), ''), case when title_source = 'placeholder' then $8 end, title)
         else title end,
       title_source = case
         when title_source in ('placeholder', 'summary', 'auto') and exists (select 1 from campaign where nullif(product_name, '') is not null) then 'auto'
         when title_source = 'placeholder' and $8::text is not null then 'summary' else title_source end,
       updated_at = now(), turn_token = null, turn_started_at = null
     where ${inWorkspace} and id = $3 and turn_token = $4 returning ${columns}
     ), saved_name as (
       update businesses set assistant_preferences = assistant_preferences || jsonb_build_object('preferredName', $9::text)
       where customer_id = $1 and id = $2 and $9::text is not null and exists (select 1 from saved_turn)
     ) select * from saved_turn`,
    [...scope(business), id, token, JSON.stringify(state.messages), state.campaignId ?? null,
      state.pendingQuestion ? JSON.stringify(state.pendingQuestion) : null, titleFor(text), state.preferredName ?? null]);
  return row ? mapConversation(row) : null;
}

export async function releaseAssistantTurn(business: Business, id: string, token: string) {
  await sql(`update assistant_conversations set turn_token = null, turn_started_at = null
    where ${inWorkspace} and id = $3 and turn_token = $4`, [...scope(business), id, token]);
}
