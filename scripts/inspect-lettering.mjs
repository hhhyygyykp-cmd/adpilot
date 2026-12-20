// One isolated offline scan. No shared files, downloads, customer IDs or image logs.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { buffer } from "node:stream/consumers";
import Tesseract from "tesseract.js";

const require = createRequire(import.meta.url);
const lang = process.argv[2];
if (!["eng", "ara", "urd", "chi_sim", "spa", "fra"].includes(lang)) throw Error("Unknown language");
const langPath = join(dirname(require.resolve("@tesseract.js-data/" + lang)), "4.0.0_best_int");
const image = await buffer(process.stdin);
const worker = await Tesseract.createWorker(lang, Tesseract.OEM.LSTM_ONLY, {
  langPath, cacheMethod: "none", gzip: true,
});
try {
  await worker.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.SPARSE_TEXT });
  const { data } = await worker.recognize(image, {}, { tsv: true, text: false });
  if (!data.tsv) throw Error("No scan result");
  process.stdout.write(data.tsv);
} finally {
  await worker.terminate();
}
