import "./film-offline.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import sharp from "sharp";
import { portableMatte } from "../src/lib/media/director-matte.ts";

const alpha = (png) => sharp(png).extractChannel("alpha").raw().toBuffer();
const picture = (body) =>
  sharp(Buffer.from(`<svg width="240" height="240" xmlns="http://www.w3.org/2000/svg">${body}</svg>`))
    .png().toBuffer();
const paper = '<rect width="240" height="240" fill="white"/>';

test("portable isolation preserves source transparency, including partial opacity", async () => {
  const png = await picture('<circle cx="120" cy="120" r="75" opacity=".78"/>');
  const result = await portableMatte(png);
  assert.ok(result);
  assert.deepEqual(await alpha(result), await alpha(png));
});

test("enclosed highlights survive an opaque background cutout", async () => {
  const png = await picture(paper + '<rect x="48" y="48" width="144" height="144"/><circle cx="120" cy="120" r="45" fill="white"/>');
  const result = await portableMatte(png);
  assert.ok(result);
  const mask = await alpha(result);
  assert.equal(mask[120 * 240 + 120], 255);
  assert.equal(mask[120 * 240 + 12], 0);
});

test("blank, multiple and clipped subjects fall back to the complete still", async () => {
  for (const shapes of [
    "",
    '<circle cx="55" cy="120" r="41"/><circle cx="185" cy="120" r="41"/>',
    '<rect x="0" y="50" width="142" height="90"/>',
  ]) {
    assert.equal(await portableMatte(await picture(paper + shapes)), undefined);
  }
});

for (const file of ["second-product.png", "perfume-bottle.png"]) {
  test("portable matte on original studio photo " + file, async () => {
    const source = await readFile(new URL("../benchmarks/creative/operator/" + file, import.meta.url));
    const { width, height } = await sharp(source).metadata();
    const png = await portableMatte(source);
    assert.ok(png);
    const meta = await sharp(png).metadata();
    assert.deepEqual([meta.width, meta.height, meta.channels], [width, height, 4]);
    const mask = await alpha(png);
    const fraction = mask.filter((v) => v > 128).length / mask.length;
    assert.ok(fraction > 0.2 && fraction < 0.55);
    for (const y of [0.15, 0.45, 0.65, 0.85]) {
      const row = Math.floor(y * height) * width;
      assert.equal(mask[row + (width >> 1)], 255);
      assert.equal(mask[row + 20], 0);
      assert.equal(mask[row + width - 20], 0);
    }
  });
}
