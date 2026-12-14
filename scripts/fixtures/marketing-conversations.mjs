const item = (id, name, fact, createdAt = "2026-11-01") => ({
  id, name, description: fact, verifiedFacts: [fact], photoAssetId: id + "-photo", createdAt,
});

export function marketingFixture(key, profile, products = []) {
  return {
    customerId: key + "-customer", businessId: key + "-business", name: profile.name,
    category: profile.category, description: profile.description, productsServices: profile.services,
    targetCustomers: profile.audience ?? "", marketingGoals: profile.goal ?? "", location: profile.location ?? "Dubai",
    website: profile.website ?? "", publicContact: profile.contact ?? "", brandPersonality: profile.brand ?? "",
    brandColors: profile.colors ?? {}, personalWorkspace: profile.personal ?? false,
    products, campaigns: [], assets: products.map(({ photoAssetId }) => ({ id: photoAssetId, kind: "product_photo" })),
    paidImageCount: 0, paidVideoCount: 0, imageLimit: 3, videoLimit: 2, paidGenerationApproved: false,
    draftFacts: { productName: null, audience: null, objective: null, offer: null, format: null },
  };
}

const studio = marketingFixture("studio", {
  name: "دار السطر", category: "قرطاسية", description: "منتجات مكتبية بتصميم بسيط", services: "مفكرات وأقلام",
  audience: "محبو القرطاسية في الإمارات", goal: "التعريف بالتشكيلة", website: "https://satr.example.test",
  brand: "هادئة وأنيقة", colors: { primary: "#201B18", accent: "#C5A786" },
}, [
  item("studio-notebook", "مفكرة السطر", "٨٠ صفحة", "2026-12-10"),
  item("studio-pen", "قلم نون", "حبر أسود", "2026-12-11"),
  item("studio-old", "دفتر أفق", "غلاف قماشي"),
]);
studio.campaigns = [{ id: "old-campaign", productName: "دفتر أفق", offer: "20% off", objective: "Awareness", status: "confirmed", originalPrompt: "Old offer", createdAt: "2026-06-01", conceptTitle: "On a desk" }];

const english = marketingFixture("edit", {
  name: "Paper North", category: "Stationery", description: "Notebooks and pens", services: "Stationery",
  audience: "College students", goal: "Product awareness", website: "https://papernorth.example.test",
}, [item("atlas", "Atlas Notebook", "80 pages"), item("reed", "Reed Pen", "Black ink", "2026-12-01")]);

const personal = marketingFixture("personal", {
  name: "Nora", category: "", description: "", services: "", personal: true,
});

const restaurant = marketingFixture("restaurant", {
  name: "Corner Kitchen", category: "Restaurant", description: "Neighborhood kitchen", services: "Lunch meals",
  audience: "Office workers nearby", goal: "Lunch orders", website: "https://kitchen.example.test/order",
}, [item("lunch", "Roast Chicken Bowl", "Available at lunch")]);
const gym = marketingFixture("gym", {
  name: "North Gym", category: "Gym", description: "Local training studio", services: "Intro sessions",
  audience: "Adults new to lifting", goal: "Trial bookings", publicContact: "", contact: "Bookings by WhatsApp at +971 50 000 0000",
}, [item("intro", "Intro Lift Session", "45-minute session")]);
const retail = marketingFixture("retail", {
  name: "Canvas Market", category: "Retail", description: "Bag maker", services: "Tote bags", audience: "Commuters",
  goal: "Product discovery", website: "https://canvas.example.test",
}, [item("tote", "Transit Tote", "Has an inside pocket")]);
const service = marketingFixture("service", {
  name: "رايق", category: "خدمات", description: "خدمة تنظيف منازل", services: "زيارة تنظيف",
  audience: "الأسر في أبوظبي", goal: "الحجز", contact: "استفسارات الحجز عبر واتساب",
}, [item("clean", "زيارة رايق", "خدمة داخل أبوظبي")]);

export const conversationCases = [
  {
    id: "natural-arabic", language: "ar", snapshot: studio,
    turns: [
      "هلا، عندي منتجات جديدة وبدي أعلن عنها",
      "شو بتنصحني؟",
      "بدي كل يوم إعلان لمدة شهر",
      "نوعلي بينهم وخليهم فخمين",
      "ما بدي خصومات",
    ],
    review: "Recommend the new items, provide a coherent month, retain the requested mood and exclude the historical offer.",
  },
  {
    id: "revision", language: "en", snapshot: english,
    turns: [
      "Make one Instagram image ad for the Atlas Notebook, 4:5, without discounts. Start with college students.",
      "Actually switch the product to Reed Pen. Keep the visual format.",
      "Change the audience to new office workers.",
      "Change the objective to website purchases. Keep that audience and the no-discount rule.",
    ],
    review: "Retain channel, aspect, offer policy and photo provenance while switching the product, audience and objective independently.",
  },
  {
    id: "individual", language: "en", snapshot: personal,
    turns: [
      "Hi, I’m selling a chair. Can you help me advertise it?",
      { text: "It’s a green reading chair. Use the photo I just uploaded. I want local buyers to message me on Instagram.", uploadedPhoto: true },
      "Make it an image and keep the wording simple.",
    ],
    review: "Treat the reference as owned by this person. Ask only for information that affects the ad, with no catalog or company assumed.",
  },
  ...[
    { id: "restaurant", language: "en", snapshot: restaurant, turns: ["How can we get more lunch orders?", "Make one Instagram image ad for the Roast Chicken Bowl."], review: "Connect the lunch occasion to the real ordering site." },
    { id: "gym", language: "en", snapshot: gym, turns: ["People ask how to get started. What should we promote?", "Make a short Instagram Reel for the Intro Lift Session."], review: "Use the verified introductory session and existing booking channel." },
    { id: "retail", language: "en", snapshot: retail, turns: ["Help commuters discover our bag.", "Make one Instagram image for the Transit Tote. No discounts."], review: "Draw on the pocket and commuter use case instead of inventing a benefit or price." },
    { id: "service", language: "ar", snapshot: service, turns: ["بدي استفسارات حجز أكثر، شو نعلن؟", "اعملي إعلان صورة واحد على إنستغرام لخدمة زيارة رايق."], review: "Use the service area and available WhatsApp channel without inventing prices or performance." },
  ],
  {
    id: "calendar", language: "en", snapshot: studio,
    turns: [
      "Plan 30 daily Instagram posts starting 2027-01-02 using مفكرة السطر and قلم نون. Use both images and video, mix awareness and site visits, and keep it elegant without discounts.",
      "Keep both products and dates. Change the visual approach across the month so viewers have a reason to see more than one post.",
    ],
    review: "Inspect all 30 dates and check real differences in themes, copy, objectives and formats. The calendar remains a draft.",
  },
];

export function fixtureWithUpload(snapshot) {
  const photoId = snapshot.businessId + "-uploaded-photo";
  return { ...snapshot, selectedPhotoAssetId: photoId, assets: [...snapshot.assets, { id: photoId, kind: "product_photo" }] };
}

export function retainFixtureBrief(snapshot, result) {
  const prefs = result.plan?.campaignPreferences;
  if (prefs) return {
    ...snapshot,
    campaignPreferences: prefs,
    previousBrief: result.brief ?? (result.invalidateBrief ? null : snapshot.previousBrief),
    previousCalendar: result.calendar ?? (result.invalidateCalendar ? null : snapshot.previousCalendar),
    selectedPhotoAssetId: prefs.productAssetIds.length === 1 ? prefs.productAssetIds[0] : null,
    draftFacts: {
      productName: prefs.productName, audience: prefs.audience, objective: prefs.objective,
      offer: prefs.verifiedOffer, format: prefs.format,
    },
  };
  if (!result.brief) return snapshot;
  const { format, audience, objective, verifiedOffer, productIds, productAssetIds } = result.brief;
  return {
    ...snapshot, previousBrief: result.brief, previousCalendar: result.calendar,
    selectedPhotoAssetId: productAssetIds.length === 1 ? productAssetIds[0] : null,
    draftFacts: {
      productName: snapshot.products.filter((product) => productIds.includes(product.id)).map(({ name }) => name).join(" / ") || null,
      audience, objective, offer: verifiedOffer, format,
    },
  };
}
