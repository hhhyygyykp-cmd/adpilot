import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import sharp from 'sharp';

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
const { composeStillAd } = load('src/lib/media/compose-still.ts');
const business = { name: 'Demo Coffee', productsServices: 'Cold brew', targetCustomers: '', marketingGoals: '', brandColors: {} };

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
  const pixel = await sharp(image).extract({ left: 70, top: 70, width: 1, height: 1 }).raw().toBuffer();
  assert.ok(pixel[0] > 230 && pixel[1] < 25 && pixel[2] < 25);
  const accent = await sharp(image).extract({ left: 300, top: 1250, width: 1, height: 1 }).raw().toBuffer();
  assert.ok(accent[1] > 220 && accent[0] < 40);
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
  const { channels } = await sharp(image).extract({ left: 64, top: 825, width: 700, height: 100 }).stats();
  assert.ok(channels[0].max > 220, 'offer text should be visibly rendered');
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
