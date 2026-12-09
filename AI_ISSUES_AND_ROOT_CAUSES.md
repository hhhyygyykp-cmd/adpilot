# AI issues and root causes

Confirmed means the source shows the behavior. Suspected means the code makes it likely and this audit did not observe it in production. No logs were invented. Severity is about the product, not about a crash.

The two problems this file explains: ads that do not look like agency work, and an agent that does not work as a marketing agent.

---

## Confirmed

### C1. The finished ad is a template layout on a cheap text-to-image still, or on the raw photo

**Severity:** critical  
**Where:** `generateCampaignMedia` and `generatePaid` in `src/lib/queries/creatives.ts` lines 251–344 and 416–584; `falGenerateStill` in `src/lib/media/fal.ts` lines 30–66; `composeStillAd` in `src/lib/media/compose-still.ts` lines 119–163.

**Evidence:** With no selected photo, the still is one `fal.subscribe` to `fal-ai/flux/schnell` at `num_inference_steps: 4`, `image_size: "square_hd"`, `num_images: 1`. The prompt is the string from `buildPrompt` (`src/lib/media/prompt.ts` lines 26–42). Sharp then covers that JPEG to 1080×1350, adds a dark gradient, and draws headline, offer, and CTA. Kling, when requested, is a second text-to-video call (`fal.ts` lines 69–82) and does not receive the still.

**Cause:** The pipeline never art-directs with a reference frame, a higher-step model, or a brand system. FLUX schnell at 4 steps is the fast draft model, asked for a square while the layout needs 4:5, so the crop throws away the sides. Type and logo are a single hardcoded poster. There is no review step that rejects a bad frame.

**Impact:** The file looks like a stock frame with a caption bar. It does not look like a designed ad. A video can show a different object than the still, because nothing ties them together.

### C2. Real product pixels are not inputs to the image or video model

**Severity:** critical  
**Where:** `falGenerateStill` and `falGenerateVideo` input objects, `src/lib/media/fal.ts` lines 33–40 and 77–82. `loadBrandMedia`, `src/lib/media/brand-assets.ts` lines 16–21. `generateReferenceAd`, `src/lib/queries/creatives.ts` lines 372–413.

**Evidence:** The fal input objects contain `prompt` and size or duration. They do not contain an image URL. `loadBrandMedia` returns photo bytes only when this campaign stored `productPhotoAssetId`. Those bytes go to Sharp or ffmpeg, and the fal functions are not called (`generateCampaignMedia` lines 290–291). Other photos on the business are not loaded. `directionFor` still says “Use the uploaded product photographs” (`src/lib/agent/tools.ts` lines 312–317).

**Cause:** Preservation was implemented as “skip the model and paste the photo,” not as image conditioning. The generated path has only text, so the model invents shape, label, and color.

**Impact:** A customer who does not attach a photo gets a different product. A customer who does attach one gets the real product in a plain frame, not a photographed ad. The logo, if uploaded, is a small overlay and is not integrated into the scene.

### C3. Copy and “strategy” are category templates, not a plan from the profile

**Severity:** critical  
**Where:** `planStrategies` in `src/lib/agent/strategies.ts` lines 22–98; `hooksFor` in `src/lib/agent/tools.ts` lines 237–288; `chooseFramework` in `src/lib/agent/knowledge.ts` lines 130–243.

**Evidence:** Every brief gets the same three ids: `appetite` (“Show the work”), `lifestyle` (“The customer's moment”), `offer` (“The verified offer” or “The next step”). The visual sentences are fixed, with `{subject}`, `{audience}`, location, and an optional history “avoid” clause interpolated (lines 42–80). Separately, `hooksFor` emits food lines for every non-fragrance product, including `The {product}, hot off the press` and `When lunch has to be the {product}` (lines 265–283). `detectCategory` only returns `fragrance`, `food`, or `general` (`src/lib/agent/context.ts` lines 5–9). The winning framework is stored on the plan (`orchestrator.ts` lines 140–144) and is not the source of the three concepts (`concepts.ts` lines 26–46). `provider.plan` is never implemented (`src/lib/conversation/llm.ts` lines 47–96), so the orchestrator’s copy rewrite (lines 93–114) does not run.

**Cause:** The product rule says strategies come from the saved profile, offer, audience, and history. The code scores a generic framework, then ignores it for the cards and for the pixels. History is a boolean plus one sentence. Offer text is inserted only into the third card.

**Impact:** A gym, a clinic, and a shop get the same three scenes and can get lunch wording. The ad does not read as if someone studied the business. Three cards exist, so the UI can say there are three strategies, while the strategic content is one template family.

### C4. Brand color and catalog do not reach the picture

**Severity:** high  
**Where:** `adAccent` in `src/lib/media/compose-still.ts` lines 165–167; canvases at lines 78 and 114 and in `compose-video.ts` line 64. `readCatalog` in `src/lib/queries/catalog.ts` lines 5–16. No import of `catalog.ts` from `src/lib/agent` or `src/lib/media`.

**Evidence:** `accent` or `primary` is used only when it matches `^#[0-9a-f]{6}$`. Otherwise the rule is `#e6c27a`. Backgrounds are `#171411`, `#14110e`, and `#070b12`. `buildPrompt` has no color variable (`prompt.ts` lines 26–42). `business_products` has name and description and no image (`migrations/015_advertiser_catalog.sql` lines 3–9). Generation never queries that table.

**Cause:** Brand was implemented as a text overlay theme, not as art direction. Catalog was implemented as a public list for the Reels advertiser page (`src/lib/queries/showcase.ts`).

**Impact:** Two businesses with different colors get the same dark poster. The model cannot pick the product the customer added to the catalog unless that name was also typed into the brief or into `products_services`.

### C5. No quality gate

**Severity:** high  
**Where:** `generatePaid` in `src/lib/queries/creatives.ts` lines 464–584. Safety checker flag in `src/lib/media/fal.ts` lines 39 and 81.

**Evidence:** After fal returns bytes, the code sniffs the MIME type and composites. It does not look at the image. `regenerateStill` repeats the same builder until `PAID_IMAGE_LIMIT` (3) or `PAID_VIDEO_LIMIT` (2) in `src/lib/media/quote.ts` lines 18–19. A failed later call can leave status `ready` so the local preview or the old still stays on screen (`creatives.ts` lines 327–339).

**Cause:** There is no judge prompt, no checklist, and no loop.

**Impact:** A malformed product, extra fingers, or text baked into the photo is delivered as the ad. The customer has to notice and spend another generation.

### C6. The marketing agent does not run for a normal account, and when a model does run it is a different assistant

**Severity:** critical  
**Where:** `hasPaidGenerationApproval` in `src/lib/paid-generation.ts` lines 13–18; default column in `migrations/019_paid_generation_approval.sql` line 1; `replyAsBusinessAgent` in `src/lib/queries/businesses.ts` lines 413–435; `runMarketingChat` in `src/lib/agent/chat-agent.ts` lines 284–309.

**Evidence:** Paid generation, the business model, the brief model, the marketing Responses API, and Instagram vision all require `paid_generation_approved`. New customers are false. On the business thread, an approved customer calls `askBusinessAgent` first. `runMarketingChat` runs only when that call was not made or did not return ok (line 431). The business system prompt is a general assistant that returns `reply` and `updates` (`businesses.ts` lines 334–336). It is not the marketing tool prompt.

**Cause:** Approval was wired as the switch for every model, including conversation. The business assistant and the marketing tool loop are mutually exclusive on success.

**Impact:** Most customers get regex plus canned sentences. Approved customers get a short JSON chat that can talk about marketing without loading history, without three strategies, and without the tool trace. That matches “the agent is not working as a marketing agent.”

### C7. Follow-ups are hardcoded, and the brief path usually skips them

**Severity:** high  
**Where:** `CAMPAIGN_FIELDS` and `completeFactsFromProfile` in `src/lib/conversation/engine.ts` lines 19–68 and 383–402; `startCampaign` in `src/lib/queries/campaigns.ts` lines 397–427.

**Evidence:** Questions are fixed strings (“What are we promoting in this ad?” and five more). `briefingFields` asks only required keys: product and objective. `completeFactsFromProfile` sets objective from `marketingGoals` or `Promote {productName}`, copies `targetCustomers` into `audienceNote`, and sets format to `ai_recommend` when missing. `startCampaign` calls `runMarketingAgent` as soon as those two fields exist.

**Cause:** The interview was a form. Profile fallbacks were added so the form can be skipped. Nothing generates a question from what is still ambiguous.

**Impact:** The agent does not ask what is actually missing (offer, who the ad is for, what must be in the picture) when the profile already has a goal and an audience. Those stored strings become the brief even for a new product.

### C8. Chat does not become a brief

**Severity:** high  
**Where:** `runMarketingChat` tool order, `src/lib/agent/chat-agent.ts` lines 289–296; Responses tool list, lines 319–328; `create_campaign_draft` implementation, lines 183–198.

**Evidence:** `create_campaign_draft` calls `startCampaign`, but neither the fixed order nor the model’s tool list includes it. `replyFromTools` (lines 250–268) returns three titles and “I will not buy an image or video, and I will not publish, until you confirm.” The reply is stored on the business, not on a campaign. The iPhone creates a campaign only from the new-ad form (`ios/AdPilot/Views.swift` `requestPrompt`, lines 2093–2122, posted by `startCampaign`).

`scripts/marketing-agent-tests.mjs` lines 59–74 expects a campaign after “I want more orders for my burger restaurant.” The current tool order cannot insert that row. This audit did not run the test.

**Cause:** Draft creation was written and then left off the tools the runner actually uses. The product rule says the chat plans and waits for confirmation. The code waits, and it also never opens the plan the confirm step needs.

**Impact:** The conversation can sound like planning and still leave the customer with no brief, no concept choice, and no path to an ad except the separate form.

### C9. “New ad” from the phone is not treated as a new product

**Severity:** high  
**Where:** `isNewProductIntent` in `src/lib/agent/context.ts` lines 12–16; iPhone prompt in `ios/AdPilot/Views.swift` line 2121; `reuseFromHistory` lines 126–133 of `context.ts`.

**Evidence:** The phone always appends `This is a new ad request. Do not copy a product from an older campaign.` `isNewProductIntent` matches phrases such as `a new product` and `launching`, not `a new ad request`. `reuseFromHistory` returns immediately only when that regex matches. Otherwise it can copy offer and objective from a similar product name.

**Cause:** The client instruction is prose. The server’s guard is a different regex.

**Impact:** A second ad for a similar name can inherit the previous offer and objective. A genuinely new category is not detected unless the words hit the regex or the product strings fail `similarProduct`.

### C10. Structured onboarding can save facts the customer did not say

**Severity:** medium  
**Where:** `applySense` and `senseForTurn` in `src/lib/queries/businesses.ts` lines 446–479 and 635–637; `TRADES` in `src/lib/conversation/business-sense.ts` lines 8–78.

**Evidence:** A category answer that matches salon, cafe, gym, and the other trades writes that trade’s services, description, and customers into empty fields. Example services string: `Food and drinks served on site`. The free-text path after the name does not call `applySense`. The field path still does, before the name handoff returns.

**Cause:** `senseBusiness` was built to pre-fill a form from a keyword.

**Impact:** A one-word category can store a target audience and a service list the customer never said. Later ads treat those strings as the profile (`completeFactsFromProfile`, `audienceOf`).

### C11. A requested date does not schedule, and there is no campaign subscription

**Severity:** high for anyone reading the UI as a calendar. The code is consistent; the label is ahead of the code.  
**Where:** `parseRequestedAt` and `approveCreative` in `src/lib/instagram/publications.ts` lines 96–100 and 160–188. UI string `requestedDate` in `src/lib/messages/en.ts` line 106 and `src/components/publication-panel.tsx` line 62. Jobs stub in `src/app/admin/jobs/page.tsx` and `en.ts` line 210.

**Evidence:** `requested_at` is written on customer approval. Publish runs only in `publishAuthorizedAd` (`src/lib/instagram/publish.ts` lines 25–40), which is the admin POST. `markPublishing` requires customer approval and does not compare dates. No cron exists (`src/instrumentation.ts` lines 1–5). There is no subscription table. Quotas are 3 stills and 2 videos per campaign, plus a default `$1` test budget (`src/lib/media/fal-models.ts` lines 47–54).

**Cause:** Approval queue and a date field were added. A scheduler was not.

**Impact:** Choosing a date records a wish. The post goes out when an admin presses publish, or not at all. Ads are not produced on a cadence, and each ad replans from scratch (C3).

### C12. Agency publish prefers `@adpilot.ae` and can store another account

**Severity:** high  
**Where:** `TARGET_INSTAGRAM_USERNAME` and `selectAgencyAccount` in `src/lib/instagram/oauth.ts` lines 7 and 88–94; `storeConnection` in `src/lib/instagram/connection.ts` lines 160–166.

**Evidence:** The preferred username is `adpilot.ae`. If it is absent, `accounts[0]` is stored. `publishAuthorizedAd` uses the stored token and does not check the username. Customer connect refuses publish scopes (`src/lib/instagram/customer-oauth.ts` lines 28–33) and refuses the agency username (`customer.ts` lines 369–372). Both human approvals are required before publish (`publications.ts` `markPublishing` and `authorizePublication`).

**Cause:** Account selection is best-effort. The “only @adpilot.ae” rule is a preference plus a settings warning (`src/app/admin/settings/page.tsx`), not a publish-time reject.

**Impact:** If Meta returns a different professional account and the admin continues, later publish uses that account. This audit did not see which account production has connected.

### C13. README denies paid media that the code calls

**Severity:** low  
**Where:** `README.md` lines 3–5. fal imports in `src/lib/media/fal.ts` line 3.

**Evidence:** The README says this tree has no Runway or paid media calls. Runway is absent. fal.ai is not.

**Cause:** The README was not updated when fal was added.

**Impact:** An architect who trusts the README will miss the real pipeline. The code is the source of truth for this audit.

---

## Suspected

### S1. `gpt-5.4-mini` may be rejected, so approved marketing chat still uses the template

**Where:** `MODEL` in `src/lib/agent/chat-agent.ts` line 14; `if (!response.ok) return null` line 363.

**Why suspected:** The id is hardcoded. This audit did not call OpenAI. A non-OK response falls through to `replyFromTools`, which is the same text an unapproved account gets.

**If true:** Turning on paid approval would not produce a marketing agent. It would produce the same three template lines, after a failed request.

### S2. Instagram “visual style” in the fal prompt is too small to change the picture, and it is often omitted

**Where:** `creativeStyle` in `src/lib/queries/creatives.ts` lines 45–48; `buildPrompt` slice `visualStyle.slice(0, 170)` in `src/lib/media/prompt.ts` line 41; `savedInstagramCreativeNotes` in `src/lib/instagram/customer.ts` lines 901–912.

**Why suspected:** The code path is confirmed. Whether it changes pixels depends on the model and on `advertisingThisBusiness`, which is false when the product category does not match the business (`context.ts` lines 66–80). This audit did not generate.

**If true:** Connected Instagram does not visibly steer most ads, so analysis feels unused.

### S3. Square-to-4:5 cover crop cuts off the subject the prompt asked to keep clear of the edges

**Where:** `composeStillAd` resize `fit: "cover"` to 1080×1350, `compose-still.ts` line 120, after `square_hd` in `fal.ts` line 35.

**Why suspected:** The geometry is confirmed. Subject loss depends on the generated frame. There is no attention-safe check after the crop. `position: "attention"` is Sharp’s attention crop, not a guarantee.

### S4. Production may already be on the agency fallback account

**Where:** C12.

**Why suspected:** The fallback is confirmed. The connected username is not in the repo. Do not treat the settings warning as proof that the live account is wrong.

---

## Why ad quality is not agency quality

The causes stack. None of them require a bad prompt day.

1. **C3.** The picture is ordered with one of three generic visual sentences, plus at most 400 characters of the customer’s brief. Food and service clichés leak in from a second copywriter that does not even drive the image.
2. **C2 and C4.** The model does not see the product photo, the logo, the catalog, or the brand colors. It invents a product. The layout then pastes type in one dark theme.
3. **C1.** The image model is FLUX schnell at 4 steps, square, then cropped. The video model is a separate text-to-video. The “design” is Sharp and ffmpeg.
4. **C5.** Nothing rejects the result.

A professional sequence would be: strategy from this business, a frame that uses the real product, type and logo in the brand system, then a check. The code does the middle step only when a photo was selected, and it does that step by skipping the model. The other steps are templates.

When a photo is selected, quality fails in a different way: the real product survives, and the ad is a letterboxed photo plus the same poster chrome (`composeProductPhotoAd`, lines 77–116). That is honest and still not an agency layout.

## Why the agent is not a marketing agent

1. **C6.** The default account never calls a model. The approved account calls a general assistant and then skips the marketing tools.
2. **C7.** The brief does not interview. It fills gaps from the profile.
3. **C8.** The chat that says “three ideas” does not open a brief. The form that opens a brief does not use that chat.
4. **C3 and C9.** The brief’s “plan” is three fixed lanes, and a new ad can still reuse an old offer. Memory is loaded and then reduced to a boolean (`concepts.ts` lines 26–32).
5. The refusal to buy media or publish is working (`chat-agent.ts` lines 199–207, generate route approval checks). The miss is the planning, not the safety lock.

---

## Recommendations

Do not treat this list as a change set. Nothing here was implemented.

### Critical bugs

1. Give the marketing tool loop to every business-chat turn that is about advertising, including approved accounts. Do not let `askBusinessAgent` replace it (`businesses.ts` lines 413–435).
2. Put `create_campaign_draft` on the tool list only after the customer confirms, and keep image and video tools refused until `POST /api/campaigns/{id}/generate`. The test in `scripts/marketing-agent-tests.mjs` already expects a draft; the runner does not create one.
3. Treat the iPhone line `This is a new ad request` as a new brief in `isNewProductIntent` or, better, as an explicit flag from the client. Do not copy offer or objective across that boundary (`context.ts` `reuseFromHistory`).
4. Stop `applySense` from writing services, description, or customers (`businesses.ts` lines 454–479).
5. At publish time, refuse any Instagram user id whose username is not `adpilot.ae` (`oauth.ts` `selectAgencyAccount`).
6. Either schedule on `requested_at` or stop showing it as a date the system will honor (`publication-panel.tsx`).

### Prompt changes

1. Replace `planStrategies` visual sentences and `hooksFor` food lines with one writer that receives only the saved profile, the verified offer, the audience, and same-product history. Ask for three strategies that differ in angle, not in stock scene.
2. Delete the dead `provider.plan` branch or implement it on `OpenAiLlmProvider` and use its copy on the image, not a second unused hook list.
3. Put brand colors, the literal product description, and “do not draw letters” in the fal prompt only as constraints. Keep type in Sharp so the model is not the typesetter.
4. Pass `savedInstagramCreativeNotes` as data, not as a 170-character suffix that is dropped when categories differ.

### Model changes

1. Stop using FLUX schnell at 4 steps for the delivered still. Use a still model and step count meant for a final commercial frame, and request the real 4:5 size instead of `square_hd` plus a crop (`fal.ts` lines 33–37).
2. When a product photo exists, send it as a reference to the image model and, for video, as the start frame to an image-to-video model. Do not only letterbox it, and do not run text-to-video beside an unrelated still.
3. Keep Recraft on logos the customer asked to generate. Do not send a campaign still through Recraft. Uploaded logos should stay overlays or references, not a new generated mark.
4. Confirm `OPENAI_AGENT_MODEL` against the provider before relying on `gpt-5.4-mini` (S1).

### Agent architecture

1. One thread: business facts, then a brief, then three strategies, then confirm, then a quote, then generate. Today those are two stores (`onboarding_state` and `campaigns`).
2. Questions should be the empty slots that regex and the profile could not fill, written for this business, not `CAMPAIGN_FIELDS` for every customer.
3. Load catalog rows and the selected photo id into the profile tool. `retrieveBusinessProfile` currently omits both (`tools.ts` lines 59–76).
4. Let memory text into the strategy step. `performanceOnFile` is not a strategy (`concepts.ts` lines 26–32).
5. Keep the rule that chat cannot spend or publish. Approval stays on the generate route and the two-step Instagram queue.

### Generation pipeline

1. One ordered pipeline per ad: strategy → prompt → conditioned still → Sharp type and logo using brand colors → optional video from that still → a checklist (product recognizable, no extra label, type readable, offer matches the brief). Fail the checklist without incrementing the paid counter if the provider call itself failed; do not mark a local preview `ready` after a paid failure (`creatives.ts` lines 336–339).
2. Share one strategy id across the still and the video so they are not two unrelated prompts.
3. Map `brand_colors` into the layout (background, type, rule), not only `adAccent`.

### Longer-term architecture

1. A campaign is a series: one strategy, a quota, and a calendar. The schema has none of those. `requested_at` is the only date, and it is inert. Build a real schedule or remove the date from the UI.
2. Replace the admin jobs stub with the `fal_generations` rows that already exist (`migrations/006_fal_generations.sql`), so spend is visible.
3. Point the catalog at asset ids so “this product” means a row plus its photographs.
4. Update `README.md` lines 3–5 so it describes fal.ai and the approval gates. Leave Runway out until a client exists.
5. Do not add another image vendor beside fal until the reference-image path exists. A second vendor will not fix C2.
