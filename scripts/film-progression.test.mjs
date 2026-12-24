import "./film-offline.mjs";
import test from "node:test";
import assert from "node:assert/strict";
const { editorialRisks } = await import("../src/lib/media/film-plan.ts");

// Test only the visual-progression predicate. The compiler validates the full
// scene contract independently. These minimal records are never rendered.
const flags = (...spans) => editorialRisks({
  scenes: spans.map(([layer, source, move = "steady"], index) => ({
    layer, source, move, copy: index === spans.length - 1 ? "action" : "",
  })),
}, ["action"]);
test("a close crop and a release on the same still are only reframing", () => {
  assert.deepEqual(flags(["detail","A","release"], ["hero","A","release"],
    ["hero","A"], ["close","brand"]), ["reframing-only"]);
});
test("one future generated still is flagged before asking to buy it", () => {
  assert.deepEqual(flags(["hero","need:generated-image"]), ["static-photo-only"]);
  assert.deepEqual(flags(["hero","need:generated-image","track"],
    ["close","brand"]), ["reframing-only"]);
});
test("a continuous moving take or a distinct source is not a crop of one still", () => {
  assert.deepEqual(flags(["take","clip"],["hero","A"]), []);
  assert.deepEqual(flags(["take","clip"],["close","brand"]), []);
  assert.deepEqual(flags(["detail","A","release"],["hero","A","release"],["hero","B"]), []);
  assert.deepEqual(flags(["take","need:generated-video"],["hero","A"]), []);
  assert.deepEqual(flags(["hero","need:photo"]), []);
});
test("matching the call to action alone does not resolve missing copy", () => {
  assert.deepEqual(editorialRisks({ scenes: [
    {layer:"hero",source:"A",copy:"action",move:"steady"}
  ]}, ["lead","action"]), ["unmapped-copy","static-photo-only"]);
});
