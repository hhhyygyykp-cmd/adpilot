// Offline responses for authenticated Video Studio requests. No network.
export const watchStory = {
  idea: "طلب مكتوب يتحوّل إلى إعلان حي لساعة",
  proof: "يظهر نص طلب الساعة ثم يشاهد العميل نتيجة فكرته وهي تتحرك",
  anchor: "advertising app",
  subject: "A single steel wristwatch rests on graphite slate in a dim atelier.",
  action: "The seconds hand sweeps through a shaft of light that travels across the dial.",
  payoff: "The moving reflection reveals the whole watch and the ticking second hand.",
  camera: "One slow lateral macro dolly tracking the reflection.",
  lighting: "A single narrow softbox traces polished steel against the matte slate.",
  transition: "A slender reflection moves across the bezel into the dial.",
  continuity: "The round case and crown hold their position.",
  soundCue: "",
  opening: "",
  notes: ["كتابة الفكرة", "انطلاق العقرب", "مرور الضوء", "ظهور الإعلان المكتمل"],
  titles: ["إعلان ساعة يد", "اكتب فكرتك", "شاهد إعلانك", "جرّب الآن"],
  voice: "",
};
export function fixtureStory(brief) {
  if (brief.subject === "broken")
    return { ...watchStory, action: "Show the initial need in context" };
  if (brief.subject === "عطر الورد")
    return {
      ...watchStory,
      idea: "من ضغطة العطر إلى رذاذ مضيء",
      proof: "الرذاذ يلتقط الضوء ثم يكشف الزجاجة",
      anchor: "عطر الورد",
      subject: "A single rose perfume bottle in a patch of warm daylight.",
      action: "A finger presses the atomizer and fine mist lifts into the beam.",
      payoff: "Droplets disperse, revealing the unchanged bottle.",
      lighting: "A golden beam crosses the glass.",
      camera: "A short lateral tracking move.",
      transition: "Light follows the drifting mist and settles on the base.",
      continuity: "The facets, neck and glass base stay aligned.",
      soundCue: brief.requestSound ? "A brief soft hiss with the spray." : "",
      opening: brief.separateOpening
        ? "A glint catches the atomizer rim as a fingertip approaches."
        : "",
      notes: ["انعكاس الضوء", "ضغطة العطر", "الرذاذ في الهواء", "الزجاجة كاملة"],
      titles: ["لحظة عطر", "رشة واحدة", "", "اكتشفه"],
      voice: brief.requestVoice ? "رشة واحدة من عطر الورد." : "",
    };
  return watchStory;
}
