const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export function acceptImageAsset(input: {
  customerId: string;
  businessId: string;
  ownerCustomerId: string | null;
  ownerBusinessId: string | null;
  kind: string | null;
  expectedKind: "product_photo" | "logo";
  mime: string | null;
}): string | null {
  if (!input.ownerCustomerId || input.ownerCustomerId !== input.customerId || input.ownerBusinessId !== input.businessId) {
    return "The asset does not belong to this business.";
  }
  if (input.kind !== input.expectedKind) return "The asset is not the expected file type.";
  if (!input.mime || !IMAGE_TYPES.has(input.mime)) return "The file is not a jpeg, png, or webp image.";
  return null;
}
