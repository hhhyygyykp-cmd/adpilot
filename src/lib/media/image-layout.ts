export const PANEL_SIZE = { width: 640, height: 816 };
export const PANEL_SHEET_SIZE = { width: 2 * PANEL_SIZE.width, height: PANEL_SIZE.height };

export function imagePanels(prompt: string): [string, string] | null {
  const first = prompt.match(/^Panel 1:[ \t]*(.+)$/im)?.[1]?.trim();
  const second = prompt.match(/^Panel 2:[ \t]*(.+)$/im)?.[1]?.trim();
  if (first && second) return [first.slice(0, 180), second.slice(0, 180)];

  const brief = prompt.match(/^Ad brief:[ \t]*(.+)$/im)?.[1] ?? prompt.split("\n")[0];
  const requested = brief.match(/\b(?:two|2)\s+(?:(?:separate|editorial|independent|product)\s+){0,3}(?:examples|panels|tiles|photographs|images)\b\s*[:,–—-]\s*([^.!?\n]+)/i)?.[1];
  const scenes = requested?.split(/\s*;\s*|,\s+(?:and\s+)?|\s+and\s+/i).map((part) => part.trim()).filter(Boolean);
  return scenes?.length === 2 ? [scenes[0].slice(0, 180), scenes[1].slice(0, 180)] : null;
}
