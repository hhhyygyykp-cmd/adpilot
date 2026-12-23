# AI pipeline flow

This document traces what the code does with one customer message, and how a confirmed brief becomes a file. Prompts are quoted in `CURRENT_AI_PROMPTS.md`. Line numbers are from `origin/main`.

Two pipelines do not share a conversation:

1. **Business chat** on `POST /api/businesses/{id}/conversation` (`continueBusinessOnboarding`).
2. **Ad brief** on `POST /api/campaigns` (`startCampaign`), then messages on `POST /api/campaigns/{id}/message`.

A sentence in the business chat does not become the brief unless something calls `startCampaign`. The marketing chat’s `create_campaign_draft` tool can do that, and nothing in the live tool list calls it.

---

## Agent execution

```mermaid
flowchart TD
  subgraph phone [iPhone or web]
    A[Customer types in the business thread]
    B[Customer submits a new ad form]
  end

  A --> C["POST /api/businesses/id/conversation"]
  C --> D["continueBusinessOnboarding"]
  D --> E{Name saved and this is free text?}
  E -->|yes| F["replyAsBusinessAgent"]
  E -->|no, still on the name field| G[Save the name and stop the form]
  F --> H["planBusinessTurn: regex and yes or no"]
  H --> I{Decisive answer?}
  I -->|yes| J[Save only that fact and reply]
  I -->|no| K{Paid generation approved?}
  K -->|yes| L["askBusinessAgent gpt-4o-mini JSON"]
  K -->|no| M[Skip the model]
  L --> N{Model returned a reply?}
  M --> O{Text looks like a marketing request?}
  N -->|no| O
  N -->|yes| P[Use the model reply. Do not run marketing tools]
  O -->|yes| Q["runMarketingChat"]
  O -->|no| R["fallbackBusinessReply"]
  Q --> S{API key and paid approval?}
  S -->|yes| T["Responses API gpt-5.4-mini up to 6 tool turns"]
  S -->|no or HTTP error| U[Fixed tool order and template reply]
  T --> V[Append reply to onboarding messages]
  U --> V
  P --> V
  J --> V
  R --> V

  B --> W["POST /api/campaigns"]
  W --> X["startCampaign"]
  X --> Y["interpretCampaignPrompt: regex, then gpt-4o-mini if approved"]
  Y --> Z["completeFactsFromProfile fills objective, audience, format"]
  Z --> AA["reuseFromHistory"]
  AA --> AB{productName and objective present?}
  AB -->|no| AC[Ask the next hardcoded field]
  AB -->|yes| AD["runMarketingAgent"]
  AD --> AE[Profile, history, memory, one framework, template copy]
  AE --> AF["planStrategies: three fixed lanes"]
  AF --> AG[Status brief_ready. Customer picks one lane and confirms]
```

### One business-chat message, unapproved account

This is the path for a normal new account. `paid_generation_approved` defaults to false (`migrations/019_paid_generation_approval.sql` line 1).

1. `src/app/api/businesses/[id]/conversation/route.ts` `POST` (lines 7–22) loads the business and calls `continueBusinessOnboarding`.
2. If the business already has a name, `readyToTalk` is true (`businesses.ts` lines 575–588) and `replyAsBusinessAgent` runs (lines 378–444). The field-by-field form is not used after the name.
3. `recoverMissedFacts` (`business-agent.ts` lines 150–172) replays the last 20 messages with `planBusinessTurn` and fills empty profile fields only.
4. `planBusinessTurn` (lines 104–148) handles “yes” to “Should I add …”, “also {product}”, and regex facts such as `we sell …`. It does not call a model.
5. Because the account is not approved, `askBusinessAgent` is set to null (line 413). No OpenAI request.
6. If the text matches `isMarketingRequest` (lines 175–177: ad, campaign, marketing, promote, orders, sales, and Arabic equivalents) and is not a help request, `runMarketingChat` runs (lines 431–435).
7. `runMarketingChat` (`chat-agent.ts` lines 271–309) also requires approval before the Responses API, so it runs the fixed tool order and `replyFromTools`.
8. Those tools read the profile, the last 12 campaigns, and the latest Instagram analysis. `factsFor` (lines 46–56) sets `offer` to null, defaults `objective` to `"orders"` unless the text matches order, book, visit, or awareness, and sets format to video only if the text contains “video”.
9. `generate_ad_concepts` calls `planStrategies`. The reply lists three template titles and says it will not buy media or publish.
10. The reply is stored on `businesses.onboarding_state`. No row is inserted into `campaigns`. `create_campaign_draft` is not in the fixed order (lines 289–296) and is not in the Responses tool list (lines 319–328).

If the account is approved and `askBusinessAgent` returns a reply, step 6 does not run. The customer gets the JSON assistant’s `reply` and never the three-idea tool loop (`businesses.ts` lines 425–426 and 431).

### One new-ad message

The iPhone form builds `requestPrompt` (`ios/AdPilot/Views.swift` lines 2093–2122) and `AppModel.startCampaign` posts it to `/api/campaigns`.

1. `src/app/api/campaigns/route.ts` `POST` (lines 24–76) requires a business name, and if the prompt contains `Creative: use the customer's uploaded product photo` it requires a real `product_photo` asset id.
2. `startCampaign` (`campaigns.ts` lines 369–457) loads up to 12 history rows.
3. `interpretCampaignPrompt` (`engine.ts` lines 259–291) runs regex extraction first (`extract.ts`). If approved, `OpenAiLlmProvider.interpret` may fill nulls. A model product name that is not in the title or brief is discarded.
4. `extractProduct` prefers an offer phrase, then `Ad title:`, then “advertise {product}”, then a product named in `productsServices` if that string appears in the brief. It does not read `business_products`.
5. `completeFactsFromProfile` fills objective and audience from the profile and sets format to `ai_recommend` when the prompt has no format line. The iPhone prompt does include `Requested format:`, so format usually comes from the form.
6. `reuseFromHistory` (`context.ts` lines 121–174) copies a missing product, offer, or objective from the latest similar confirmed brief. `isNewProductIntent` does not treat `This is a new ad request` as a new product, so the iPhone instruction does not by itself block reuse. A different product name does block it (`sameProductContext`, lines 43–64).
7. Required fields are `productName` and `objective` (`briefingFields`). Both are usually filled, so `runMarketingAgent` runs immediately and the hardcoded questions are skipped.
8. `runMarketingAgent` (`orchestrator.ts` lines 35–170) always calls, in order: `retrieveBusinessProfile`, `retrieveCampaignHistoryTool` on same-product history, `retrieveMemoryTool` (last 80 `business_memory` rows), `consultKnowledgeBase` / `chooseFramework`, `selectMarketingStrategy`, `writeCopy`. It then looks for `provider.plan`. `OpenAiLlmProvider` has no `plan` method, so hooks stay on the templates in `tools.ts`. `proposeConceptsTool` calls `planStrategies` and stores three concepts.
9. Memory and Instagram observations change the plan’s evidence lines. They do not change the three concept texts except the `{avoid}` sentence when a prior product name overlaps, and a 170-character style suffix later at generation time.
10. Status becomes `brief_ready`. The customer picks a concept (`chooseConcept`, lines 621–679) and confirms (`confirmCampaign`, lines 682–739). Confirm writes `business_memory` via `rememberConfirmedBrief`. It does not generate media.

---

## Ad generation pipeline

```mermaid
flowchart TD
  A["POST /api/campaigns/id/generate authorizePaid"] --> B{status confirmed?}
  B -->|no| Z[409]
  B -->|yes| C["generateCampaignMedia"]
  C --> D{Saved Kling file to finish?}
  D -->|yes| E[Compose that mp4 with ffmpeg and stop]
  D -->|no| F["loadBrandMedia: latest logo, selected product photo only"]
  F --> G{Selected product photo bytes?}
  G -->|yes| H["Sharp still 1080x1350 and optional Ken Burns mp4. No fal call"]
  G -->|no| I{authorizePaid and not a photo campaign?}
  I -->|no| J{FAL key present?}
  J -->|yes| K[Stop. Ask the customer to authorize. No fal call]
  J -->|no| L["32x32 local PNG stretched by Sharp. provider local"]
  I -->|yes| M{Key present?}
  M -->|no| N[Status not_started. No file from fal]
  M -->|yes| O{Prompt asks for two panels?}
  O -->|yes| P["Two FLUX schnell calls, pack side by side, composePanelAd"]
  O -->|no| Q["One FLUX schnell square_hd, 4 steps"]
  P --> R["Sharp type, logo, accent rule. 1080x1350 JPEG"]
  Q --> R
  R --> S{Video requested and none saved?}
  S -->|no| T[Done]
  S -->|yes| U["Kling 2.5 Turbo Pro text-to-video 5s 9:16. No still is sent in"]
  U --> V["ffmpeg scale-crop to 1080x1920, title and end card"]
```

Entry: `src/app/api/campaigns/[id]/generate/route.ts` `POST` (lines 12–52). `maxDuration` is 800 seconds. Paid authorization is rejected with 403 unless `paid_generation_approved` is true, except photo campaigns (lines 25–27). `regenerateStill` requires `authorizePaid` and `creativeSource === "generated"` (lines 28–30).

`generateCampaignMedia` is `src/lib/queries/creatives.ts` lines 251–344.

### Inputs that reach the model

| Input | Where it goes |
| --- | --- |
| `Ad brief:` line, 400 characters | fal prompt via `buildPrompt` |
| `Ad title:` / product name, 100 characters | fal prompt subject; also the headline if the concept headline is generic |
| `Product details:` line | fal prompt, only if that line exists. The iPhone form does not write it |
| Selected concept `visualConcept` | fal prompt direction, unless the subject matches a service regex |
| Instagram theme and visual identity, 170 characters | fal prompt suffix, only if `advertisingThisBusiness` |
| Offer, headline, supporting copy, CTA | Sharp or ffmpeg overlay via `selectedCopy`. Not painted by the model on purpose |
| Logo file | Sharp/ffmpeg overlay of the latest `logo` asset. Not sent to fal |
| Selected product photo | Replaces fal. The bytes are composited. They are not sent as a reference image |
| Brand colors | One 6px rule if `accent` or `primary` is `#rrggbb`. Else `#e6c27a`. Not in the fal prompt |
| Catalog `business_products` | Not read by generation |
| Unselected product photos | Not read. `loadBrandMedia` loads a photo only when `productPhotoAssetId` is set (`brand-assets.ts` lines 16–21) |

### Concept, strategy, and copy

The customer has already picked one of the three `planStrategies` lanes. `photographBrief` (`strategies.ts` lines 100–117) puts that lane’s `visualConcept` into the fal prompt. `selectedCopy` (lines 119–151) chooses headline, supporting line, offer, and CTA for the overlay. It drops supporting copy that repeats the brand, mentions another product from `productsServices`, or contains internal phrases such as “verified offer” and “no verified price”.

`writeCopy` hooks are on the marketing plan. They are not the strings drawn on the image.

### Image

`falGenerateStill` (`src/lib/media/fal.ts` lines 30–66) calls `fal.subscribe` on `FAL_IMAGE_MODEL`, default `fal-ai/flux/schnell`.

- One image, 4 inference steps, JPEG, safety checker on.
- Campaign still size is `square_hd` (1024×1024 in the cost table, `fal-models.ts` lines 19–20). The prompt asks for a 4:5 frame. The model is not given 4:5.
- Panel size is 640×816 (`image-layout.ts` line 1). Two calls run in series inside `generatePaid` (`creatives.ts` lines 470–474), then `packImagePanels` places them side by side.

The returned JPEG is stored in `campaign_media_sources` and then passed to Sharp. It is not the file the customer sees.

### Reference images and product identity

fal campaign calls have no `image_url`, `image_urls`, or strength parameter (`fal.ts` lines 33–40 and 77–82). Identity is whatever the text prompt describes.

If a product photo was selected:

- `creative_source` is `photo` (`campaigns.ts` lines 453–454).
- `generateReferenceAd` (`creatives.ts` lines 372–413) calls `composeProductPhotoAd`. Provider is `customer-photo`. Note: `Finished still using your selected product photograph.`
- The photo is resized with `fit: "inside"` into a 912×704 area on a `#171411` canvas (`compose-still.ts` lines 77–116). It is not regenerated.
- A video request on this path uses the same photo as ffmpeg `zoompan` (`compose-video.ts` lines 35–37). Kling is not called. The note says `No fal video charge.`

`realProductRequired` (`brand-assets.ts` lines 34–37) blocks paid generation only when the note matches a “use my uploaded photo” regex or a photo is already loaded. The iPhone sentence uses “customer’s uploaded product photo”, which does not match that regex. The create route blocks the missing id separately (`campaigns/route.ts` lines 60–61).

### Logo, type, and color

`composeStillAd`, `composeProductPhotoAd`, and `composePanelAd` (`compose-still.ts`):

- Canvas 1080×1350.
- Logo: latest logo, contained in a 96×96 (still), 58×58 (product photo), or 72×72 circle (panels). Missing logo means no logo. A failed logo read throws (`brand-assets.ts` lines 49–53).
- Type: Sharp text with `Noto Sans`, `Instrument Serif` for the editorial headline, or `Noto Sans Arabic` (`renderText`, lines 173–188). Font files are under `assets/fonts`. Text longer than 250 characters throws.
- Colors: paper `#ffffff` or `#faf2e4`, ink `#070b12` / `#171411` / `#14110e`. The brand accent is only the short rule (`adAccent`, lines 165–167).
- Scrim gradient covers the lower half of a generated still so type can sit on it. Model-drawn letters inside the photograph are not removed.

`composeVideoAd` (`compose-video.ts` lines 19–59) writes a 1080×1920 H.264 file, CRF 19, about 6.4 seconds: the clip is trimmed to 5 seconds and padded 1.4 seconds. An opening overlay fades out by 2.9 seconds. A closing overlay with logo, business name, CTA, and offer fades in at 4.45 seconds. A still photo uses `zoompan` instead of real motion.

### Resolution and aspect

| Stage | Size |
| --- | --- |
| FLUX campaign still | `square_hd`, then Sharp `cover` to 1080×1350 (`composeStillAd` line 120). Square is cropped. |
| FLUX panel | 640×816 each, sheet 1280×816, then two tiles about 445×565 on a 1080×1350 board |
| Product photo still | Photo fit inside 912×704, canvas 1080×1350, JPEG quality 95 |
| Kling | `9:16`, 5 seconds. ffmpeg `scale` and `crop` to 1080×1920 |
| Local preview | 32×32 PNG (`local-still.ts` lines 23–48) resized by the same 1080×1350 cover |

### Quality checks and regeneration

There is no second model, no score, and no automatic retry for taste or brand fit. Checks that do exist:

- fal `enable_safety_checker: true`.
- MIME sniff: still must be an image, video must be `video/mp4` (`fal.ts` lines 58–59 and 118).
- Sharp text length.
- Paid slot counters: 3 images and 2 videos per campaign (`quote.ts` lines 18–19). A failed call releases the slot (`creatives.ts` lines 496–498 and 541–543).
- A 15-minute lock while `generation_status` is `generating` (lines 265–272).

`regenerateStill: true` discards the saved still source and buys another FLUX image until the limit (`creatives.ts` lines 464–468). It does not change the prompt builder. Existing videos are left as they are (lines 507–510).

If FLUX fails after a previous success, the old image stays and status returns to `ready` (lines 331–334). If only a local preview exists, a later failure still reports `ready` and says the picture is the local preview (lines 336–339).

### Is the final ad one model image?

No. The file the customer approves is a separate render:

- **Generated still:** FLUX photograph, then Sharp layout. Two models are not chained. One image model plus a local compositor.
- **Two-panel still:** two FLUX photographs, packed, then Sharp.
- **Product-photo still:** no image model. Sharp only.
- **Generated video:** Kling text-to-video, then ffmpeg overlays. The still is not an input frame. The video can show a different product than the still.
- **Product-photo video:** ffmpeg Ken Burns of the photo plus overlays. No Kling.
- **No key and no authorization:** Sharp over the 32×32 local PNG. Provider `local`. That file cannot be approved for Instagram (`approve/route.ts` lines 28–30).

### Studio path, separate from this pipeline

`POST /api/generate-image`, `/api/generate-logo`, and `/api/generate-video` (`fal-route.ts`) send the customer’s raw prompt to fal and store a job. They do not read the brief, do not composite, and do not attach the file to a campaign. Logo uses `recraft/v4.1/flash/text-to-image` by default. Image uses FLUX schnell. Video uses Kling. Defaults and caps are in `fal-input.ts` and `fal-models.ts`.

### After the file exists

1. Customer `POST /api/campaigns/{id}/approve` with `creativeId`, optional `caption`, optional `requestedAt` (`approve/route.ts`).
2. `approveCreative` (`publications.ts` lines 137–200) sets `customer_approved_at` and `publish_status = 'pending_admin'`. `requested_at` is stored (`parseRequestedAt`, lines 96–100). No worker reads it.
3. Admin `authorizePublication` (lines 287–317) requires `customer_approved_at` and sets `authorized`.
4. Admin publish action calls `publishAuthorizedAd` (`src/lib/instagram/publish.ts` lines 25–125). `markPublishing` requires customer approval (publications.ts lines 368–374). Meta container create/publish runs only then.
5. The connected agency token is whatever `selectAgencyAccount` stored. It prefers `@adpilot.ae` and otherwise keeps the first account Meta returned (`oauth.ts` lines 88–94). Publish does not check the username again.

Customer Instagram OAuth rejects publish permissions (`customer-oauth.ts` lines 28–33 and 100–103). That connection never calls `publishAuthorizedAd`.
