import sharp from "sharp";
import { sunburstTextRequest } from "./ios-provider-requests.mjs";

export function workflowTextAd(request, language, history) {
  const app = /^(?:generate the ad|ولّد الإعلان)$/iu.test(request)
    && /advertise for yourself|سوّق لنفسك/iu.test(history);
  const service = /create an ad for clearview window cleaning|اعمل إعلان لخدمة تنظيف نوافذ نور/iu.test(request);
  if (!app && !service) return null;
  const ar = language === "ar";
  return {
    intent: app ? "request_production" : "create_ad",
    reply: ar ? "خلّينا نركّز على المشهد اللي بيشد انتباه الناس أولاً." : "Let’s lead with a visual that makes the idea easy to remember.",
    brief: {
      subject: app ? { name: "AdPilot", kind: "app" }
        : { name: ar ? "نور" : "Clearview", kind: "service" },
      products: [], format: "image", aspectRatio: "4:5", channel: "instagram",
      objective: ar ? "التعريف بالخدمة" : "Build awareness",
      audience: app ? "Owners of independent businesses" : ar ? "أصحاب المنازل" : "Local homeowners",
      concept: app ? "From idea to ad" : ar ? "الضوء أولاً" : "Let the light in",
      artDirection: "Use an editorial gradient and a restrained architectural silhouette.",
      composition: "Reserve continuous dark space in the top third for the headline.",
      lighting: "A soft violet glow from one side", mood: "Editorial minimal",
      headline: app ? "Give your next idea an ad." : ar ? "خلّي الضوء يدخل" : "A clearer view",
      caption: app ? "Start with what makes your business different. Use that idea to shape your next advertisement."
        : ar ? "خلّي شبابيك بيتك تستقبل ضوء النهار. راسلنا لمعرفة المزيد عن خدمة التنظيف."
        : "Introduce your windows to the morning light. Discover Clearview’s window cleaning service.",
      cta: ar ? "راسلنا للتفاصيل" : "Learn more",
    },
  };
}

export async function workflowGeneratedImage(options) {
  sunburstTextRequest(options);
  const [width, height] = JSON.parse(options.body).size.split("x").map(Number);
  const scene = await sharp(Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1280" width="${width}" height="${height}">
      <defs>
        <radialGradient id="light" cx=".74" cy=".7" r=".59" gradientTransform="scale(1 .84)">
          <stop stop-color="#7757bb"/><stop offset=".58" stop-color="#26203f"/><stop offset="1" stop-color="#111118"/>
        </radialGradient>
        <linearGradient id="edge" x1="0" x2="1" y1="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stop-color="#c5a9f8"/><stop offset=".48" stop-color="#65539b"/><stop offset="1" stop-color="#211c37"/>
        </linearGradient>
      </defs>
      <path fill="url(#light)" d="M0 0h1024v1280H0z"/>
      <ellipse cx="620" cy="1070" rx="400" ry="110" fill="#14101f" opacity=".55"/>
      <g transform="translate(540 759) rotate(-19)">
        <rect x="-202" y="-229" width="404" height="458" rx="31" fill="#302750" stroke="#9b85cb" stroke-width="2" transform="rotate(-13)"/>
        <rect x="-171" y="-235" width="342" height="470" rx="30" fill="#493879" stroke="url(#edge)" stroke-width="4" transform="rotate(8)"/>
        <rect x="-156" y="-218" width="312" height="436" rx="26" fill="url(#edge)" stroke="#beaae3" stroke-width="2" transform="translate(105 12) rotate(27)"/>
      </g>
    </svg>`)).png().toBuffer();
  return Response.json({ data: [{ b64_json: scene.toString("base64") }], usage: { input_tokens: 100, output_tokens: 2000 } },
    { headers: { "x-request-id": "offline-sunburst-generation" } });
}
