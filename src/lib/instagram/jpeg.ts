import sharp from "sharp";

export async function jpegForInstagram(buffer: Buffer, mime: string): Promise<Buffer> {
  if (mime === "image/jpeg") return buffer;
  return sharp(buffer, { failOn: "none" }).rotate().jpeg({ quality: 90 }).toBuffer();
}
