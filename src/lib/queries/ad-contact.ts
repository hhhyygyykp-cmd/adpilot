import { sql } from "../db";
import { parseContact, phoneNumber, webAddress, type AdContact, type ContactDefaults } from "../ad-contact";
import type { AssistantPreferences } from "../types";

// Never put saved advertising numbers in the assistant's persistent prompt context.
export function assistantOnly(preferences: AssistantPreferences) {
  const view = { ...preferences };
  Reflect.deleteProperty(view, "adContact");
  return view;
}

export async function contactDefaults(owner: string, businessId: string): Promise<ContactDefaults | null> {
  const [row] = await sql<{ public_contact: string; website: string; saved: unknown }>(
    `select b.public_contact, b.website, b.assistant_preferences->'adContact' as saved
     from businesses b join customers c on c.id=b.customer_id
     where b.id=$1 and b.customer_id=$2 and (c.account_type <> 'individual' or b.personal_workspace)`,
    [businessId, owner],
  );
  if (!row) return null;
  const saved = parseContact(row.saved, "en");
  const candidates = row.public_contact.match(/\+?[0-9٠-٩۰-۹][0-9٠-٩۰-۹ ()-]{5,}[0-9٠-٩۰-۹]/gu);
  return {
    phone: candidates?.length === 1 ? phoneNumber(candidates[0]) : "",
    website: webAddress(row.website.trim()),
    saved: saved ? { method: saved.method, value: saved.value, remember: true } : null,
  };
}

export async function rememberContact(q: typeof sql, owner: string, businessId: string, contact: AdContact) {
  await q(`update businesses set assistant_preferences = assistant_preferences || jsonb_build_object('adContact',$3::jsonb)
    where id=$1 and customer_id=$2`, [businessId, owner, JSON.stringify({ method: contact.method, value: contact.value, remember: true })]);
}
