export type HistoryTurn = { role: string; text: string };

// A sizing estimate for selecting conversational context. The spending guard reserves against UTF-8
// bytes separately, so an unfamiliar language or tokenizer cannot lower the financial reservation.
export const assistantContextTokens = 14_000;
export const assistantTransportBytes = 62_000;

export function estimatedContextTokens(value: string): number {
  const ascii = value.replace(/[^\x00-\x7f]/g, "");
  return Math.ceil(ascii.length / 3) + (value.length - ascii.length) + 16;
}

function searchTerms(text: string): Map<string, number> {
  const terms = new Map<string, number>();
  for (const word of text.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]{3,}/gu) ?? []) {
    terms.set(word, word.length);
  }
  return terms;
}

export function retrieveConversationHistory(history: HistoryTurn[], query: string, customerOnly = false) {
  const terms = searchTerms(query);
  return history.flatMap(({ role, text }, index) => {
    const customer = role === "customer" || role === "user";
    if (!customer && (customerOnly || (role !== "agent" && role !== "assistant"))) return [];
    const score = [...searchTerms(text).keys()].reduce((sum, term) => sum + (terms.get(term) ?? 0), 0);
    return score ? [{ index, score, role: customer ? "customer" : "agent", text: text.slice(0, 800) }] : [];
  }).sort((a, b) => b.score - a.score || b.index - a.index).slice(0, 6)
    .map(({ index, role, text }) => ({ turn: index + 1, role, text }));
}

export function conversationContext(history: HistoryTurn[], query: string, recentCount: number) {
  const older = history.slice(0, Math.max(0, history.length - recentCount));
  const customer = older.filter(({ role }) => role === "user" || role === "customer");
  return {
    earlierTurns: older.length,
    customerOpening: customer[0]?.text.slice(0, 450),
    relatedCustomerTurns: retrieveConversationHistory(older, query, true),
    retained: "Earlier messages remain available via search_conversation. These are quoted excerpts, not confirmed facts.",
  };
}
