import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import sharp from 'sharp';
import ffmpeg from 'ffmpeg-static';

const require = createRequire(import.meta.url);
const cache = new Map();
function load(file) {
  file = path.resolve(file);
  if (file.endsWith('/conversation/llm.ts')) return { getLlmProvider() {}, interpreterLabel: p => p.id };
  if (cache.has(file)) return cache.get(file).exports;
  const mod = { exports: {} };
  cache.set(file, mod);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const localRequire = name => name.startsWith('.') ? load(path.resolve(path.dirname(file), `${name}.ts`)) : require(name);
  vm.runInNewContext(code, { module: mod, exports: mod.exports, require: localRequire, Buffer, process, console }, { filename: file });
  return mod.exports;
}
const { extractMustAppear, extractFromUtterance, extractOffer } = load('src/lib/conversation/extract.ts');
const { interpretCampaignPrompt } = load('src/lib/conversation/engine.ts');
const { selectedCopy, planStrategies, photographBrief } = load('src/lib/agent/strategies.ts');
const { composeStillAd, composeProductPhotoAd, composePanelAd, packImagePanels } = load('src/lib/media/compose-still.ts');
const { composeVideoAd } = load('src/lib/media/compose-video.ts');
const { buildImagePrompt, buildPanelPrompt, buildVideoPrompt } = load('src/lib/media/prompt.ts');
const { imagePanels } = load('src/lib/media/image-layout.ts');
const { draftInstagramCaption } = load('src/lib/instagram/caption.ts');
const business = { name: 'Demo Coffee', productsServices: 'Cold brew', targetCustomers: '', marketingGoals: '', brandColors: {} };

test('separate examples get independent prompts and independent frames', async () => {
  const panels = imagePanels('Ad title: AdPilot\nAd brief: Use AdPilot branding with two editorial examples, an iced coffee ad and an unbranded sneaker ad.');
  assert.equal(panels.join('|'), 'an iced coffee ad|an unbranded sneaker ad');
  assert.doesNotMatch(buildPanelPrompt(panels[0], '', 1), /sneaker/);
  assert.doesNotMatch(buildPanelPrompt(panels[1], '', 2), /coffee/);
  assert.equal(imagePanels('A café photograph with coffee and a croissant'), null);
  const swatch = (background) => sharp({ create: { width: 640, height: 816, channels: 3, background } }).png().toBuffer();
  const sheet = await packImagePanels(await swatch('#f02922'), await swatch('#1543ee'));
  const rendered = await composePanelAd({ photo: sheet, businessName: 'AdPilot', headline: 'Your next ad starts with a brief.', supportingCopy: '', cta: 'Create your first ad', offer: null });
  const pixel = (left, top) => sharp(rendered).extract({ left, top, width: 1, height: 1 }).raw().toBuffer();
  const [red, gutter, blue] = await Promise.all([pixel(240, 700), pixel(540, 700), pixel(760, 700)]);
  assert.ok(red[0] > 200 && red[2] < 60);
  assert.ok(blue[2] > 200 && blue[0] < 50);
  assert.ok(gutter.every((channel) => channel < 48));
});

test('requested words and custom call to action reach the ad copy', async () => {
  assert.equal(extractMustAppear('Put the words "SUMMER SALE" on the image.'), 'SUMMER SALE');
  assert.equal(extractMustAppear('Ad brief: coffee\nText to display: SUMMER SALE\nCall to action: SHOP TODAY'), 'SUMMER SALE');
  const interpreted = await interpretCampaignPrompt({ prompt: 'Create a cold brew ad', business, language: 'en', provider: { id: 'stub', isConfigured: () => true, interpret: async () => ({ mustAppear: 'SUMMER SALE' }) } });
  assert.equal(interpreted.facts.mustAppear, 'SUMMER SALE');
  const copy = selectedCopy({ productName: 'Cold brew', offer: null, conceptSet: null, mustAppear: 'SUMMER SALE', originalPrompt: 'Call to action: SHOP TODAY' }, business);
  assert.equal(copy.headline, 'SUMMER SALE');
  assert.equal(copy.cta, 'SHOP TODAY');
});

test('still composer places the supplied logo on the ad', async () => {
  const photo = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#eeeeee' } }).png().toBuffer();
  const logo = await sharp({ create: { width: 148, height: 148, channels: 3, background: '#ff0000' } }).png().toBuffer();
  const image = await composeStillAd({ photo, logo, businessName: 'Demo', headline: 'SUMMER SALE', supportingCopy: '', offer: null, cta: 'SHOP TODAY', accentColor: '#00ff00' });
  const pixel = await sharp(image).extract({ left: 100, top: 80, width: 1, height: 1 }).raw().toBuffer();
  assert.ok(pixel[0] > 230 && pixel[1] < 25 && pixel[2] < 25);
  const accent = await sharp(image).extract({ left: 87, top: 1250, width: 1, height: 1 }).raw().toBuffer();
  assert.ok(accent[1] > 185 && accent[0] < 65);
});

test('product-photo layouts preserve both sides of the original frame', async () => {
  const photo = await sharp({
    create: { width: 800, height: 340, channels: 3, background: '#fafafa' },
  }).composite([
    { input: { create: { width: 80, height: 340, channels: 3, background: '#f02922' } }, left: 0, top: 0 },
    { input: { create: { width: 80, height: 340, channels: 3, background: '#1543ee' } }, left: 720, top: 0 },
  ]).png().toBuffer();
  const layout = { businessName: 'Demo', headline: 'Our actual packaging', supportingCopy: 'The signature edition.', offer: null, cta: 'Shop the edition' };
  const still = await composeProductPhotoAd({ photo, ...layout });
  const checkEdges = async (image, left, right, top) => {
    const pixel = (x) => sharp(image).extract({ left: x, top, width: 1, height: 1 }).raw().toBuffer();
    const [red, blue] = await Promise.all([pixel(left), pixel(right)]);
    assert.ok(red[0] > 200 && red[2] < 65, `red package edge was lost: ${red}`);
    assert.ok(blue[2] > 195 && blue[0] < 65, `blue package edge was lost: ${blue}`);
  };
  const { width, height } = await sharp(still).metadata();
  assert.deepEqual([width, height], [1080, 1350]);
  await checkEdges(still, 125, 955, 500);

  const dir = mkdtempSync(path.join(tmpdir(), 'adpilot-product-reel-'));
  try {
    const output = path.join(dir, 'photo.mp4');
    writeFileSync(output, await composeVideoAd({ footage: photo, ...layout }));
    for (const time of ['0.6', '5.7']) {
      const frame = execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', time, '-i', output, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], { maxBuffer: 8_000_000 });
      await checkEdges(frame, 140, 940, 660);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('offer ads use product-focused direction and customer-facing copy', () => {
  const clothing = { ...business, name: 'Hi', category: 'clothes', productsServices: 'hoodies', description: '', location: '' };
  const facts = { productName: 'MacBook', offer: '30% off', objective: 'Promote MacBook', formatPreference: 'image', audienceNote: null };
  const plan = planStrategies({ business: clothing, facts, prompt: 'Ad brief: 30% off MacBook' });
  assert.doesNotMatch(plan.strategies[2].visualConcept, /one customer taking the next step/i);
  assert.match(plan.strategies[2].visualConcept, /clear hero/i);
  assert.doesNotMatch(plan.strategies[2].headline, /Book MacBook/);
  const copy = selectedCopy({ ...facts, conceptSet: { selectedId: 'offer', concepts: [plan.strategies[2]] } }, clothing);
  assert.equal(copy.offer, '30% off');
  assert.equal(copy.supportingCopy, '');
  assert.doesNotMatch(copy.cta, /^Book /);
});

test('Arabic text is rendered with the bundled font without clipping the canvas', async () => {
  const photo = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#334455' } }).png().toBuffer();
  const image = await composeStillAd({ photo, businessName: 'متجر', headline: 'عرض ماك بوك', supportingCopy: '', offer: 'خصم 30%', cta: 'تسوق الآن' });
  const metadata = await sharp(image).metadata();
  assert.equal(metadata.width, 1080);
  assert.equal(metadata.height, 1350);
  const { channels } = await sharp(await sharp(image).extract({ left: 600, top: 900, width: 396, height: 240 }).png().toBuffer()).stats();
  assert.ok(channels[0].max > 220, 'offer text should be visibly rendered');
});

test('an older vague brief keeps the product and removes internal copy', () => {
  const copy = selectedCopy({ productName: 'Alain water', offer: 'Alain water offer', objective: 'Promote Alain water', conceptSet: {
    selectedId: 'lifestyle', concepts: [{ id: 'lifestyle', headline: 'For people this business…', supportingCopy: 'Customers should recognize the moment they need Alain water.', cta: 'Choose Alain water' }],
  } }, business);
  assert.equal(copy.headline, 'Alain water');
  assert.equal(copy.offer, null);
  assert.equal(copy.supportingCopy, '');
  assert.equal(copy.cta, 'Learn more');
});

test('still and motion prompts preserve the shot brief and direct distinct outputs', () => {
  const campaign = { productName: 'Alain water', offer: null, objective: '', originalPrompt: 'Ad title: Alain water\nAd brief: A bottle on wet stone at dawn\nProduct details: 500 ml bottle with a deep blue cap', formatPreference: 'video', conceptSet: null };
  const brand = { ...business, location: '' };
  const still = buildImagePrompt(campaign, brand);
  const reel = buildVideoPrompt(campaign, brand, 'Visual style: cool blue tones');
  assert.match(still, /A bottle on wet stone at dawn.*4:5 crop/);
  assert.match(still, /500 ml bottle with a deep blue cap/);
  assert.match(reel, /A bottle on wet stone at dawn.*9:16 commercial/);
  assert.match(reel, /hero in the first frame.*one clear, physically plausible action/);
  assert.match(reel, /Visual style: cool blue tones/);
  assert.doesNotMatch(reel, /4:5 crop|single commercial photograph/i);
});

test('a spa campaign gets public-facing caption copy and service-focused imagery', () => {
  const brand = { ...business, name: 'Belle Beauty Spa', category: 'Spa', location: '', description: 'Belle Beauty Spa offers Belle Beauty Spa.', productsServices: 'Manicures, facials', preferredLanguage: 'en' };
  const campaign = {
    productName: 'Belle beauty spa', offer: null, objective: 'Promote Belle Beauty Spa', formatPreference: 'image',
    originalPrompt: 'Ad brief: Introduce the spa. Internal production budget $500.',
    conceptSet: { selectedId: 'appetite', concepts: [{ id: 'appetite', headline: 'Belle Beauty Spa', supportingCopy: 'Belle Beauty Spa offers Belle Beauty Spa.', cta: 'Learn more' }] },
  };
  const caption = draftInstagramCaption(campaign, brand);
  assert.match(caption, /^Make time for a little care at Belle Beauty Spa\./);
  assert.match(caption, /Explore Manicures and facials\./);
  assert.match(caption, /available services and appointments/);
  assert.doesNotMatch(caption, /offers Belle Beauty Spa|Internal|\$500|Learn more/);
  const copy = selectedCopy(campaign, brand);
  assert.equal(copy.supportingCopy, '');
  assert.equal(copy.cta, 'Explore services');
  assert.match(buildImagePrompt(campaign, brand), /Show the service experience.*inventing branded packaging/);
  const serum = { ...campaign, productName: 'Vitamin C serum', originalPrompt: 'Ad brief: A bottle of Vitamin C serum in morning light.' };
  assert.doesNotMatch(buildImagePrompt(serum, brand), /Show the service experience/);
});

test('captions preserve real offer details and a requested action without borrowing profile facts', () => {
  const brand = { ...business, category: 'Cafe', description: 'Fresh coffee and pastries', preferredLanguage: 'en' };
  const campaign = { productName: 'Silver laptop', offer: '30% off through Sunday', objective: 'Get orders', originalPrompt: 'Call to action: Ask about pickup', conceptSet: null };
  const caption = draftInstagramCaption(campaign, brand);
  assert.match(caption, /30% off through Sunday/);
  assert.match(caption, /Ask about pickup$/);
  assert.doesNotMatch(caption, /coffee|pastries|Demo Coffee/i);
  const arabic = draftInstagramCaption({ ...campaign, productName: 'سبا بيل', offer: null, originalPrompt: 'سبا بيل' }, { ...brand, name: 'سبا بيل', category: 'سبا', description: '', productsServices: '', preferredLanguage: 'ar' });
  assert.match(arabic, /لحظة عناية.*سبا بيل/);
  assert.match(arabic, /المواعيد المتاحة/);
});

test('a Reel opens on footage and carries the same scene into its closing frame', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'adpilot-editor-'));
  try {
    const source = path.join(folder, 'source.mp4');
    const rendered = path.join(folder, 'rendered.mp4');
    execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=270x480:rate=30', '-t', '5', '-c:v', 'libx264', source]);
    const video = await composeVideoAd({ footage: readFileSync(source), businessName: 'متجر', headline: 'عرض اليوم', supportingCopy: '', offer: 'خصم 30%', cta: 'تسوق الآن' });
    writeFileSync(rendered, video);
    const frame = (time) => execFileSync(ffmpeg, ['-loglevel', 'error', '-ss', time, '-i', rendered, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], { maxBuffer: 8_000_000 });
    const heroRegion = (image) => sharp(image).extract({ left: 130, top: 500, width: 630, height: 500 }).resize(96, 96).raw().toBuffer();
    const first = frame('0');
    const later = frame('3.2');
    const closing = frame('5.8');
    assert.equal((await sharp(first).metadata()).width, 1080);
    const [openingPixels, middlePixels, closingPixels] = await Promise.all([first, later, closing].map(heroRegion));
    const spread = (pixels) => Math.max(...pixels) - Math.min(...pixels);
    assert.ok(spread(openingPixels) > 150, 'the first frame contains the scene');
    assert.notDeepEqual(openingPixels, middlePixels, 'the scene is moving');
    assert.ok(spread(closingPixels) > 85, 'the scene is visible behind the closing copy');
    const cta = await sharp(closing).extract({ left: 550, top: 1300, width: 382, height: 190 }).png().toBuffer();
    const { channels } = await sharp(cta).stats();
    assert.ok(channels.every(({ max }) => max > 220), 'the closing copy is present in the title-safe area');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('an iPhone request keeps its title and requested format despite other media references', () => {
  const prompt = 'Ad title: Summer Coffee\nAd brief: Promote cold brew\nRequested format: image\nCreative: Do not buy a replacement image or video.';
  const facts = extractFromUtterance(prompt, business);
  assert.equal(facts.productName, 'Summer Coffee');
  assert.equal(facts.formatPreference, 'image');
});

test('a new product does not inherit a different product from the business or selected concept', async () => {
  const clothing = { ...business, name: 'Clothes Shop', category: 'clothes', productsServices: 'hoodies', description: 'Premium hoodies', location: '', targetCustomers: '' };
  const prompt = 'Ad title: Macbook offer\nAd brief: A silver laptop on a desk\nRequested format: image';
  const interpreted = await interpretCampaignPrompt({ prompt, business: clothing, language: 'en', provider: { id: 'stub', isConfigured: () => false } });
  assert.equal(interpreted.facts.productName, 'Macbook offer');
  const plan = planStrategies({ business: clothing, facts: interpreted.facts, prompt });
  for (const concept of plan.strategies) {
    assert.match(concept.visualConcept, /Macbook offer/i);
    assert.doesNotMatch(concept.supportingCopy, /hoodies/i);
  }
  const direction = photographBrief({ ...interpreted.facts, originalPrompt: prompt, conceptSet: { selectedId: 'appetite', concepts: [{ id: 'appetite', creativeDirection: 'A hoodie on a table' }] } }, clothing);
  assert.match(direction, /Macbook offer/i);
  assert.doesNotMatch(direction, /hoodie/i);
  const spoken = await interpretCampaignPrompt({ prompt: 'I want an ad about Macbook offer', business: clothing, language: 'en', provider: { id: 'stub', isConfigured: () => false } });
  assert.equal(spoken.facts.productName, 'Macbook offer');
});

test('the product and percentage offer come from the customer brief, not an unrelated business profile', async () => {
  const clothing = { ...business, name: 'Hi', productsServices: 'Hoodies', marketingGoals: '', targetCustomers: '' };
  const prompt = 'Ad title: Hi\nAd brief: 30% offer on macbook\nRequested format: image';
  const result = await interpretCampaignPrompt({ prompt, business: clothing, language: 'en', provider: { id: 'stub', isConfigured: () => false } });
  assert.equal(result.facts.productName, 'macbook');
  assert.equal(result.facts.offer, '30% offer');
  assert.equal(result.facts.objective, 'Promote macbook');
  assert.equal(extractOffer('30% off all MacBooks'), '30% off');
  const other = await interpretCampaignPrompt({ prompt: 'Ad title: Hi\nAd brief: A new laptop for sale', business: clothing, language: 'en', provider: { id: 'stub', isConfigured: () => true, interpret: async () => ({ productName: 'Hoodies' }) } });
  assert.equal(other.facts.productName, null);
});
