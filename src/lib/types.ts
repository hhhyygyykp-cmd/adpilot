export type Language = "en" | "ar" | "zh" | "es" | "fr" | "ur";

export type AccountType = "individual" | "company";

export type Customer = {
  id: string;
  email: string;
  name: string;
  preferredLanguage: Language;
  accountType: AccountType;
  isAdmin: boolean;
  paidGenerationApproved: boolean;
  createdAt: string;
};

export type BrandColors = {
  primary?: string;
  secondary?: string;
  accent?: string;
};

export type SavedAdPreview = { campaignId: string; creativeId: string };

export type ConversationSource = "provider" | "local_action" | "validation_error" | "provider_failure" | "server_error" | "fixture";

export type ChatMessage = {
  id: string;
  role: "agent" | "customer";
  text: string;
  at: string;
  field?: string;
  skipped?: boolean;
  advertisements?: SavedAdPreview[];
  reviewCampaignId?: string;
  responseSource?: ConversationSource;
};

export type Business = {
  id: string;
  customerId: string;
  name: string;
  category: string;
  description: string;
  productsServices: string;
  targetCustomers: string;
  location: string;
  website: string;
  publicContact: string;
  brandPersonality: string;
  marketingGoals: string;
  brandColors: BrandColors;
  preferredLanguage: Language;
  isActive: boolean;
  onboardingComplete: boolean;
  assistantPreferences?: AssistantPreferences;
  personalWorkspace?: boolean;
  onboardingState: BusinessOnboardingState;
  createdAt: string;
  updatedAt: string;
  assetCounts?: { logo: number; productPhoto: number };
};

export type AssistantConversation = {
  id: string;
  title: string;
  messages: ChatMessage[];
  campaignId: string | null;
  archived: boolean;
  updatedAt: string;
  pendingQuestion: { about: string; text: string } | null;
};

export type AssistantPreferences = {
  preferredName?: string;
  audience?: string;
  objective?: string;
  voice?: string;
  noOffers?: boolean;
};

export type BusinessOnboardingState = {
  messages: ChatMessage[];
  awaiting: string | null;
  marketingDraftId?: string | null;
  pendingQuestion?: AssistantConversation["pendingQuestion"];
};

export type BusinessAsset = {
  id: string;
  businessId: string;
  kind: "logo" | "product_photo";
  originalName: string;
  mimeType: string;
  byteSize: number;
  createdAt: string;
};

export type FormatPreference = "image" | "video" | "both" | "ai_recommend";

export type CampaignStatus = "drafting" | "brief_ready" | "confirmed";

export type CampaignFacts = {
  productName: string | null;
  offer: string | null;
  objective: string | null;
  formatPreference: FormatPreference | null;
  existingPhotosNote: string | null;
  mustAppear: string | null;
  audienceNote: string | null;
};

export type GenerationStatus = "not_started" | "generating" | "ready" | "failed" | "review_required";

export type InterpretedBrief = CampaignFacts & {
  businessName: string;
  sourcePrompt: string;
  missing: string[];
  interpreter: string;
  generation: GenerationStatus;
};

export type CampaignCreative = {
  id: string;
  campaignId: string;
  kind: "image" | "video";
  provider: string;
  prompt: string;
  mimeType: string;
  byteSize: number;
  originalName: string;
  note: string;
  fidelityReviewed?: boolean;
  previewApproved?: boolean;
  createdAt: string;
};

export type InstagramPublishStatus =
  | "pending_admin"
  | "authorized"
  | "publishing"
  | "published"
  | "failed"
  | "withdrawn"
  | "declined";

export type InstagramInsights = {
  views?: number;
  impressions?: number;
  reach?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  saves?: number;
};

export type CampaignPublication = {
  id: string;
  campaignId: string;
  creativeId: string;
  kind: "image" | "video";
  caption: string;
  requestedAt: string | null;
  customerApprovedAt: string | null;
  adminAuthorized: boolean;
  status: InstagramPublishStatus;
  igMediaId: string | null;
  permalink: string | null;
  publishedAt: string | null;
  lastError: string;
  insights: InstagramInsights | null;
  insightsUnavailable: string | null;
  insightsFetchedAt: string | null;
};

export type MediaQuoteLine = {
  provider: "fal";
  model: string;
  label: string;
  usd: number;
  remaining: number;
  limit: number;
  seconds?: number;
};

export type ReferenceElements = Record<"headline" | "support" | "cta", boolean>;

export type ReferenceTypography = Partial<Record<"headline" | "support" | "cta", {
  family?: "sans" | "editorial";
  weight?: "regular" | "bold";
  align?: "left" | "right" | "center";
  size?: number;
  colors?: string[];
  position?: "top" | "middle" | "bottom";
}>>;

export type ReferencePreviewRequest = import("./creative/art-direction").ImageDirection & (
  | { action: "generate"; imageMode?: "reference" | "text"; campaignRevision?: string; model: string; usd: number; assetId?: string; assetIds?: string[] }
  | { action: "render"; typography?: ReferenceTypography; headline?: string; supportingCopy?: string; elements?: Partial<ReferenceElements>; look?: import("./creative/reference-direction").ReferenceLook | "auto" });

export type MediaQuote = {
  textImage?: { model: string; label: string; usd: number; available: boolean; illustrative?: boolean };
  referenceEdit?: { model: string; label: string; usd: number; available: boolean };
  /** Why the assistant image pipeline cannot quote this campaign yet. */
  imageBlocker?: "video_only" | "needs_subject" | "provider_unavailable";
  keyConfigured: boolean;
  waitingForKey: boolean;
  wantsVideo: boolean;
  chargesStill: boolean;
  chargesVideo: boolean;
  canRecoverVideo: boolean;
  still: MediaQuoteLine;
  video: MediaQuoteLine | null;
  totalUsd: number;
};

export type MemoryKind =
  | "verified_fact"
  | "preference"
  | "campaign_history"
  | "measured_insight"
  | "hypothesis"
  | "instagram_observation";

export type MemoryEntry = {
  id: string;
  businessId: string;
  sourceCampaignId: string | null;
  kind: MemoryKind;
  label: string;
  value: string;
  evidence: string;
  source?: string;
  confidence?: string;
  retrievedAt?: string | null;
  createdAt: string;
};

export type HistoryItem = {
  campaignId: string;
  productName: string | null;
  offer: string | null;
  objective: string | null;
  status: CampaignStatus;
  originalPrompt: string;
  createdAt: string;
};

export type VerifiedFact = {
  fact: string;
  source: string;
};

export type ConceptLane = "appetite" | "offer" | "lifestyle";

export type ConceptId = ConceptLane | `strategy-${number}`;

export type MarketingConcept = {
  id: ConceptId;
  lane: ConceptLane | "strategy";
  title: string;
  hook: string;
  headline?: string;
  supportingCopy?: string;
  coreMessage: string;
  audienceBenefit: string;
  creativeDirection: string;
  recommendedFormat: "image" | "video";
  cta: string;
};

export type ConceptSet = {
  concepts: MarketingConcept[];
  recommendedId: ConceptId | "";
  recommendationReason: string;
  selectedId: ConceptId | null;
  chosenBy: "customer" | "ai" | null;
};

export type MarketingPlan = {
  adContact?: import("./ad-contact").AdContact;
  objective: string | null;
  verifiedFacts: VerifiedFact[];
  preferences: Array<{ label: string; value: string }>;
  history: HistoryItem[];
  measuredInsights: Array<{ label: string; value: string; available: boolean }>;
  hypotheses: Array<{ claim: string; basis: string }>;
  audience: string;
  angle: string;
  framework: {
    id: string;
    name: string;
    reason: string;
  } | null;
  hooks: string[];
  creativeDirection: string;
  cta: string;
  missing: string[];
  evidence: string[];
  toolsUsed: string[];
  orchestrator: string;
  reusedFromHistory: string[];
  historyNote: string;
  creativeBrief?: import("./agent/brief").CreativeBrief | null;
  contentCalendar?: import("./agent/brief").ContentCalendar | null;
  referenceRenderCopy?: import("./creative/art-direction").ImageDirection & { headline: string; supportingCopy: string; typography?: ReferenceTypography; elements?: ReferenceElements; look?: import("./creative/reference-direction").ReferenceLook };
  campaignPreferences?: import("./agent/campaign-preferences").CampaignPreferences;
};

export type Campaign = {
  id: string;
  customerId: string;
  businessId: string;
  businessName?: string;
  status: CampaignStatus;
  originalPrompt: string;
  creativeSource: "generated" | "photo";
  productPhotoAssetId: string | null;
  referenceAssetIds?: string[];
  productName: string | null;
  offer: string | null;
  objective: string | null;
  formatPreference: FormatPreference | null;
  existingPhotosNote: string | null;
  mustAppear: string | null;
  audienceNote: string | null;
  conversation: ChatMessage[];
  interpretedBrief: InterpretedBrief | Record<string, never>;
  marketingPlan: MarketingPlan | null;
  conceptSet: ConceptSet | null;
  creatives: CampaignCreative[];
  publications: CampaignPublication[];
  suggestedCaption?: string;
  generationStatus: GenerationStatus;
  generationNote: string;
  hasSavedReference?: boolean;
  paidImageCount: number;
  paidVideoCount: number;
  mediaQuote: MediaQuote;
  interpreter: string;
  awaiting: string | null;
  createdAt: string;
  updatedAt: string;
};

export const SESSION_COOKIE = "adpilot_session";
export const CSRF_COOKIE = "adpilot_csrf";
export const LANG_COOKIE = "adpilot_lang";
export const SESSION_DAYS = 14;
