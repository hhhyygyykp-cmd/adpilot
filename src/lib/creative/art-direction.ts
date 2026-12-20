import type { AdFormatName } from "./spec";
import type { ReferenceLook } from "./reference-direction";

export const artStyles = ["auto","product","lifestyle","luxury","promotion"] as const;
export type ArtStyle = typeof artStyles[number];
export type ImageFrame = "auto" | AdFormatName;
export type BrandFont = "auto" | "sans" | "editorial";
export type Backdrop = "auto" | "light" | "dark" | "brand";
export type ImageDirection = { backdrop?: Backdrop; artStyle?: ArtStyle; frame?: ImageFrame; brandFont?: BrandFont };

export function validDirection(input: ImageDirection) {
  return (input.backdrop === undefined || ["auto","light","dark","brand"].includes(input.backdrop)) &&
    (input.artStyle === undefined || artStyles.includes(input.artStyle)) &&
    (input.brandFont === undefined || ["auto","sans","editorial"].includes(input.brandFont)) &&
    (input.frame === undefined || ["auto","feed","square","story"].includes(input.frame));
}

const direction: Record<ArtStyle, [ReferenceLook | undefined,string]> = {
  auto: [undefined, ""],
  product: ["minimal","Studio product photography. Show the complete subject, crisp edges, accurate materials, natural contact shadow and neutral diffuse key light."],
  lifestyle: ["lifestyle","Show the subject in a believable moment of use. Natural side light, shallow background focus, unblocked view of the hero. No invented endorsement."],
  luxury: ["luxury","Premium editorial still life. Sculpted rim lighting, tactile surfaces, quiet reflections and one restrained color accent. Protect original finishes."],
  promotion: ["commercial","Bold retail composition. A single clear focal point, clean contrasting backdrop and ample space for a later offer. No sale graphics or typography."],
};
export function imageDirection(style: ArtStyle, colors:string[]) {
  const [look, scene] = direction[style];
  const palette = colors.filter(c => /^#[a-f0-9]{6}$/i.test(c)).slice(0,3);
  const art = [scene, palette.length && "Background accents only: " + palette.join(", ") +
    ". Keep true product colors and existing packaging unchanged."].filter(Boolean).join(" ");
  return {look,art};
}
