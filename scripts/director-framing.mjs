import sharp from "sharp";

// All dimensions use the compositor's portrait canvas and centre origin per layer.
function geometry(width, height) {
  const ratio = (9 * height) / (16 * width);
  return {
    pixels: [width, height],
    heightAtWidthOne: +ratio.toFixed(5),
    centeredCoverWidth: Math.ceil(1000 * Math.max(1, 1 / ratio)) / 1000,
  };
}

export async function framing(asset) {
  if (asset.kind !== "photo") return { framesAt30fps: asset.frames };
  const source = sharp(asset.bytes, {limitInputPixels: 20000000});
  const { width, height } = await source.metadata();
  const photo = geometry(width, height);
  if (!asset.matte) return { photo };
  const {data, info} = await sharp(asset.matte, {limitInputPixels: 20000000})
    .extractChannel(3).raw().toBuffer({resolveWithObject: true});
  if (info.width !== width || info.height !== height) throw Error("Mask size mismatch");
  // Mirror the stage's alpha intersection and trim, including transparent originals.
  const rgba = await source.toColourspace("srgb").ensureAlpha().raw().toBuffer();
  for (let i = 0; i < data.length; ++i)
    rgba[4*i+3] = Math.min(data[i], rgba[4*i+3]);
  const {info: box} = await sharp(rgba, {raw: {width,height,channels:4}})
    .trim({threshold:3}).raw().toBuffer({resolveWithObject:true});
  return {photo, isolatedSubject:geometry(box.width, box.height)};
}
