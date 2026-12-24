import "./film-offline.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";

const { prepareStage } = await import("../src/lib/media/director-stage.ts");
const picture = async (id, background) => ({
  id, kind: "photo",
  bytes: await sharp({ create: { width: 80, height: 80, channels: 4, background } }).png().toBuffer(),
});
const red = await picture("P1", "#ff0000");
const blue = await picture("G1", "#0000ff");
const hole = {
  id: "G2", kind: "photo",
  bytes: await sharp(Buffer.from('<svg width="80" height="80"><path fill="blue" fill-rule="evenodd" d="M0 0H80V80H0Z M39 39H41V41H39Z"/></svg>')).png().toBuffer(),
};
const layer = (source, overrides = {}) => ({
  source, color: "#ffbbcc", path: "", x: ".5", y: ".5", width: ".35", rotate: "0", opacity: "1",
  ...overrides,
});
const stage = (layers, frames = 60) => prepareStage({
  scenes: [{ from: 0, to: frames, program: { layers, transition: "", line: "", background: "#000000" } }],
}, [red, blue, hole]);

test("prepareStage stops an animated photo under an opaque image before rendering", async () => {
  await assert.rejects(stage([
    layer("P1", { rotate: "t*360", x: ".4+.2*t" }),
    layer("G1", { width: "1.5", rotate: "15*t" }),
  ]), /P1 fully obscured/);
  await assert.rejects(stage([layer("P1"), layer("G1")]), /P1 fully obscured/);
});

test("the covering sprite can change during the scene", async () => {
  const top = { width: "1" };
  await assert.rejects(stage([
    layer("P1"), layer("G1", { ...top, x: ".5+t" }), layer("G1", { ...top, x: ".98-t*.6" }),
  ]), /P1 fully obscured/);
});

test("a single visible frame defeats the occlusion proof", async () => {
  const draw = await stage([
    layer("P1"), layer("G1", { width: "1", opacity: "1-Math.exp(-1000000*(t-.4)*(t-.4))" }),
  ], 201);
  const center = (index) => {
    const image = draw(0, index);
    const offset = ((image.height / 2) * image.width + image.width / 2) * 4;
    return [...image.data.subarray(offset, offset + 3)];
  };
  assert.deepEqual(center(79), [0, 0, 255]);
  assert.deepEqual(center(80), [255, 0, 0]);
  assert.deepEqual(center(81), [0, 0, 255]);
});

test("holes, translucent overlays, visible macro edges and uncovered rotated corners survive", async () => {
  await stage([layer("P1"), layer("G2", { width: "1" })]);
  await stage([layer("P1"), layer("G1", { opacity: ".999" })]);
  await stage([layer("P1", { width: "3" }), layer("G1", { width: "1.5" })]);
  await stage([layer("P1"), layer("G1", { width: ".4", rotate: "45" })]);
});

test("accents and decorative paths are not tested as photos, but an opaque path can cover one", async () => {
  const art = layer("path", { path: "M0 0H100V100H0Z", width: "1" });
  await stage([art, layer("light"), layer("spark"), layer("P1", { width: "2" })]);
  await assert.rejects(stage([layer("P1"), art]), /P1 fully obscured/);
});
