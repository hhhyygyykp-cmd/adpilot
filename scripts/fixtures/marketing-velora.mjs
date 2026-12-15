export const campaignId = "fixture-radiance-campaign";
export const productId = "fixture-velora-radiance-serum";
export const photoId = "fixture-velora-radiance-photo";
const audience = "البالغون المهتمون بالعناية بالبشرة في الإمارات";
const objective = "التعريف بسيروم راديانس";
export const prompt = "أحتاج موجز حملة قابل للتنفيذ لإعلان صورة واحد على إنستغرام بنسبة 4:5 للتعريف بسيروم راديانس من فيلورا للجمهور المهتم بالعناية بالبشرة في الإمارات. استخدم صورة المنتج من الكتالوج. أعطني فكرة إبداعية محددة، ووصف التكوين والإضاءة، وعنواناً ونداءً لاتخاذ إجراء، وكابشن عربي يشرح المنتج ويكمّل العنوان. التزم بالحقائق في الكتالوج ولا تضف سعراً أو عرضاً أو وعوداً عن النتائج. جهّز الموجز فقط.";
const facts = ["٣٠ مل", "عبوة زجاجية", "قطّارة بيضاء", "طوق ذهبي"];
export const snapshot = {
  customerId: "fixture-customer",
  businessId: "fixture-velora-business",
  name: "VELORA SKINCARE",
  category: "العناية بالبشرة",
  description: "علامة للعناية بالبشرة بهوية بسيطة وأنيقة.",
  productsServices: "منتجات للعناية بالبشرة",
  targetCustomers: audience,
  location: "الإمارات",
  website: "",
  brandPersonality: "هادئة، دقيقة، وأنيقة",
  marketingGoals: objective,
  brandColors: { primary: "#F5EFE6", accent: "#B89B62" },
  approvedOffer: null,
  assets: [
    { id: photoId, kind: "product_photo" },
    { id: "fixture-other-photo", kind: "product_photo" },
  ],
  products: [
    { id: productId, name: "سيروم راديانس", description: "سيروم راديانس من VELORA SKINCARE", photoAssetId: photoId, verifiedFacts: facts, createdAt: "2026-12-02T00:00:00Z" },
    { id: "fixture-other-product", name: "غسول فيلورا اللطيف", description: "منتج مختلف عن السيروم.", photoAssetId: "fixture-other-photo", verifiedFacts: [], createdAt: "2026-11-11T00:00:00Z" },
  ],
  campaigns: [{
    id: "fixture-historical-campaign", productName: "غسول فيلورا اللطيف", offer: "خصم 20% في حملة منتهية للغسول",
    objective: "التعريف بالغسول", status: "archived", originalPrompt: "حملة قديمة للغسول",
    createdAt: "2026-11-05T00:00:00Z", conceptTitle: null,
  }],
  paidImageCount: 0, paidVideoCount: 0, imageLimit: 3, videoLimit: 2, paidGenerationApproved: false,
  draftFacts: { productName: "سيروم راديانس", offer: null, objective, audience, format: "image" },
};
export const history = [{ role: "user", text: "خلّوا الأسلوب هادئ وأنيق، والعبوة الأصلية هي الأساس." }];
