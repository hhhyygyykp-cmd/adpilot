import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const scratch = mkdtempSync(path.join(tmpdir(), "adpilot-video-format-"));
function stage(rel) {
  const code = readFileSync(path.resolve("src/lib", rel), "utf8").replace(
    /from "(\.[^"]+)"/g,
    (_, spec) => `from "${spec.endsWith(".ts") ? spec : `${spec}.ts`}"`,
  );
  const dest = path.join(scratch, rel);
  mkdirSync(path.dirname(dest), { recursive: true });
  writeFileSync(dest, code);
  return pathToFileURL(dest).href;
}
delete process.env.ADPILOT_CREATIVE_ENGINE;
delete process.env.ADPILOT_CREATIVE_TIER;
for (const rel of ["types.ts", "media/fal-models.ts", "media/fal-key.ts", "media/quote.ts", "media/image-layout.ts", "conversation/extract.ts", "creative/flag.ts", "creative/cost.ts", "creative/spec.ts", "creative/providers.ts"]) {
  stage(rel);
}
const { extractFormat } = await import(pathToFileURL(path.join(scratch, "conversation/extract.ts")).href);
const {
  FAL_VIDEO_SECONDS,
  FAL_VIDEO_USD_PER_SEC,
  buildMediaQuote,
  campaignWantsStill,
  campaignWantsVideo,
} = await import(pathToFileURL(path.join(scratch, "media/quote.ts")).href);

const gymVideo = [
  "Ad title: Gym",
  "Ad brief: A short film of the gym floor",
  "Requested format: video",
  "Creative: create a video for this ad. Do not start a paid generation until the customer confirms a price.",
  "No analyzed Instagram profile is on file. Do not invent Instagram metrics.",
  "This is a new ad request. Do not copy a product from an older campaign. Do not publish to Instagram.",
].join("\n");

test("an iPhone video request stays video even when the brief mentions an image", () => {
  assert.equal(extractFormat(gymVideo), "video");
  const withImageWord = gymVideo.replace("gym floor", "gym floor, not a stock image");
  assert.equal(extractFormat(withImageWord), "video");
  assert.equal(extractFormat("Requested format: image\nCreative: Do not buy a replacement image or video."), "image");
});

test("two separate images have an explicit quote without changing a normal still quote", () => {
  const campaign = { formatPreference: "image", conceptSet: null, paidImageCount: 0, paidVideoCount: 0 };
  const single = buildMediaQuote({ campaign, keyConfigured: true });
  const pair = buildMediaQuote({ campaign: { ...campaign, originalPrompt: "Ad brief: Use two editorial examples, an iced coffee ad and an unbranded sneaker ad." }, keyConfigured: true });
  assert.equal(pair.totalUsd, 0.006);
  assert.equal(pair.still.label, "Two photographs");
  assert.ok(single.totalUsd < pair.totalUsd);
});

test("a video brief is quoted as a Kling Reel and not as a still", () => {
  const quote = buildMediaQuote({
    campaign: { formatPreference: "video", conceptSet: null, paidImageCount: 0, paidVideoCount: 0 },
    keyConfigured: true,
  });
  assert.equal(campaignWantsStill({ formatPreference: "video" }), false);
  assert.equal(campaignWantsVideo({ formatPreference: "video", conceptSet: null }), true);
  assert.equal(quote.wantsVideo, true);
  assert.equal(quote.chargesStill, false);
  assert.equal(quote.chargesVideo, true);
  assert.equal(quote.still.usd, 0);
  assert.equal(quote.video?.label, "Kling 2.5 Turbo Pro");
  assert.equal(quote.video?.seconds, FAL_VIDEO_SECONDS);
  assert.equal(quote.totalUsd, Number((FAL_VIDEO_USD_PER_SEC * FAL_VIDEO_SECONDS).toFixed(4)));
});

test("image and both briefs still include the formats they name", () => {
  const image = buildMediaQuote({
    campaign: { formatPreference: "image", conceptSet: null, paidImageCount: 0, paidVideoCount: 0 },
    keyConfigured: true,
  });
  assert.equal(image.chargesStill, true);
  assert.equal(image.wantsVideo, false);
  assert.equal(image.video, null);
  assert.equal(campaignWantsStill({ formatPreference: "both" }), true);
  const both = buildMediaQuote({
    campaign: { formatPreference: "both", conceptSet: null, paidImageCount: 0, paidVideoCount: 0 },
    keyConfigured: true,
  });
  assert.equal(both.chargesStill, true);
  assert.equal(both.chargesVideo, true);
  assert.ok(both.totalUsd > both.still.usd);
});

test("a saved Kling clip can be edited without another video charge", () => {
  const quote = buildMediaQuote({
    campaign: { formatPreference: "video", conceptSet: null, paidImageCount: 0, paidVideoCount: 0 },
    keyConfigured: true,
    hasSavedVideo: true,
  });
  assert.equal(quote.canRecoverVideo, true);
  assert.equal(quote.chargesVideo, false);
  assert.equal(quote.video?.label, "Saved video");
  assert.equal(quote.totalUsd, 0);
});

test("paid generation does not buy a still for a video-only brief", () => {
  const source = readFileSync(new URL("../src/lib/queries/creatives.ts", import.meta.url), "utf8");
  assert.match(source, /const wantsStill = campaignWantsStill\(campaign\)/);
  assert.match(source, /if \(wantsStill && \(!alreadyHasStill \|\| input\.regenerateStill\)\)/);
  assert.match(source, /falGenerateVideo\(videoPrompt, campaign\.customerId, campaign\.id, \{ aspectRatio: "9:16" \}\)/);
  const videoCall = source.indexOf('falGenerateVideo(videoPrompt');
  const guard = source.indexOf("if (wantsStill && (!alreadyHasStill || input.regenerateStill))");
  const stillCall = source.indexOf("falGenerateStill(prompt, campaign.customerId)", guard);
  const panelCall = source.indexOf("generatePanelSource(campaign, buildPanelPrompt(", guard);
  assert.ok(guard !== -1 && guard < stillCall && stillCall < videoCall);
  assert.ok(guard < panelCall && panelCall < videoCall);
});
