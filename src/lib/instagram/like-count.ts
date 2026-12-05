/**
 * Likes for a published post.
 * Instagram can return the same like on different fields, and the insights
 * `likes` metric can stay 0 for hours after like_count is already 1.
 * Use the highest count Instagram actually returned. Do not fill a missing
 * count with 0, and do not replace a returned 0 when every returned count is 0.
 */

export function postedCount(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    return undefined;
  }
  return value;
}

export function insightNumber(row: {
  values?: Array<{ value?: unknown }> | null;
  total_value?: { value?: unknown } | null;
}): number | undefined {
  const counts = [postedCount(row.values?.[0]?.value), postedCount(row.total_value?.value)].filter(
    (value): value is number => value !== undefined,
  );
  if (!counts.length) return undefined;
  return Math.max(...counts);
}

export function selectPostLikeCount(input: {
  likeCount?: unknown;
  totalLikeCount?: unknown;
  insightLikes?: unknown;
  insightTotalLikes?: unknown;
}): number | undefined {
  const counts = [
    postedCount(input.likeCount),
    postedCount(input.totalLikeCount),
    postedCount(input.insightTotalLikes),
    postedCount(input.insightLikes),
  ].filter((value): value is number => value !== undefined);
  if (!counts.length) return undefined;
  return Math.max(...counts);
}
