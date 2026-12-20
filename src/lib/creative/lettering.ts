import { execFile } from "node:child_process";
import path from "node:path";
import sharp from "sharp";
import { words } from "./print-copy";

type Box = { x: number; y: number; width: number; height: number };
type Word = Box & { text: string };

function language(copy: string) {
  if (/\p{Script=Han}/u.test(copy)) return "chi_sim";
  if (/[ٹڈڑںھہے]/u.test(copy)) return "urd";
  if (/\p{Script=Arabic}/u.test(copy)) return "ara";
  if (/[ñ¿¡áíóú]/iu.test(copy)) return "spa";
  if (/[àçéèêëôœù]/iu.test(copy)) return "fra";
  return "eng";
}

// Bound CPU and memory on the small production instance. OCR is local only.
let tail = Promise.resolve();
function recognize(image: Buffer, lang: string): Promise<string> {
  const scan = tail.then(() => new Promise<string>((resolve, reject) => {
    const fail = () => reject(new Error("Could not check the image for existing text. Review the saved image before adding type."));
    const child = execFile(process.execPath, [path.join(process.cwd(), "scripts", "inspect-lettering.mjs"), lang],
      { timeout: 12000, maxBuffer: 512 * 1024, env: { NODE_ENV: "production" } },
      (err, stdout) => err ? fail() : resolve(stdout));
    child.stdin?.on("error", fail);
    child.stdin?.end(image);
  }));
  tail = scan.then(() => {}, () => {});
  return scan;
}

export async function inspectLettering(scene: Buffer, copy: string, subject: string, reference: boolean) {
  const { data, info } = await sharp(scene).rotate().resize({ width: 1080 }).greyscale().png().toBuffer({ resolveWithObject: true });
  const lang = language(subject + " " + copy);
  const mixed = ["ara", "urd", "chi_sim"].includes(lang) && /[a-z]/iu.test(subject + copy);
  const tsv = await recognize(data, lang) + (mixed ? "\n" + await recognize(data, "eng") : "");
  const marks: Word[] = [];
  for (const row of tsv.split("\n")) {
    const cols = row.split("\t");
    if (cols[0] !== "5" || Number(cols[10]) < 80) continue;
    const [x, y, width, height] = cols.slice(6, 10).map(Number);
    const text = words(cols[11] ?? "").join(" ");
    if (height < 16 || text.length < 2) continue;
    if (marks.some(mark => mark.text === text && Math.abs(mark.x - x) < 10 && Math.abs(mark.y - y) < 10)) continue;
    marks.push({ text, x, y, width, height });
  }
  const tokens = words(subject);
  const prominent = marks.filter(mark => mark.height >= 24 && (!reference ||
    mark.y + mark.height < info.height * 0.30 || mark.y > info.height * 0.78));
  const printed = prominent.map(mark => mark.text).join(" ");
  const signature = tokens.filter(t => t.length >= 2).slice(0, 2);
  const parts = words(printed);
  const occurrences = parts.filter((_, i) => signature.every((token, offset) => parts[i + offset] === token));
  if (signature.length && occurrences.length > 1) {
    throw new Error("Repeated subject text is already in this image. Review the original before adding another layer.");
  }
  return { printed, marks };
}
