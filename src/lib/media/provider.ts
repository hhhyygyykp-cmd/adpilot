export type GeneratedMedia = {
  buffer: Buffer;
  mimeType: string;
  provider: string;
  kind: "image" | "video";
};
