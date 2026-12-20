import sharp from "sharp";

// Local screening, not a claim of semantic or trademark recognition.
// Evaluate the untouched center before applying lettering or a logo.
export function frameStats(rgb: Uint8Array, size: number) {
  const inset = Math.floor(size * .15);
  let sum=0, sum2=0, edges=0, n=0;
  for(let y=inset;y<size-inset;y++) for(let x=inset;x<size-inset;x++) {
    const k=(y*size+x)*3;
    const light=(rgb[k]*3+rgb[k+1]*6+rgb[k+2])/10;
    sum+=light; sum2+=light*light; n++;
    if (Math.abs(rgb[k+1]-rgb[k-2])+Math.abs(rgb[k+1]-rgb[k+1-size*3])>22) edges++;
  }
  return {mean:sum/n, contrast:Math.sqrt(Math.max(0,sum2/n-(sum/n)**2)), detail:edges/n};
}

export async function checkScene(bytes: Buffer) {
  const pixels=await sharp(bytes,{limitInputPixels:40000000}).rotate().removeAlpha().toColourspace("srgb")
    .resize(96,96,{fit:"fill"}).raw().toBuffer();
  const stats=frameStats(pixels,96);
  if (stats.contrast<3 || (stats.detail<.001 && stats.contrast<12))
    throw new Error("The image center appears empty. Check the saved source before continuing.");
}

// A compact chroma and edge distribution is stable under small camera moves.
// Never treat a match as proof that a product or logo is genuine.
export function visualSignature(rgb:Uint8Array, size:number) {
  const bins = Array<number>(18).fill(0);
  let total = 0;
  for (let y=6; y<size-6; y++) for(let x=6; x<size-6; x++) {
    const k=(y*size+x)*3, r=rgb[k], g=rgb[k+1], b=rgb[k+2];
    const max=Math.max(r,g,b), min=Math.min(r,g,b), delta=max-min;
    const hue=delta<26 ? 12+Math.min(2,Math.floor(max/86)) :
      Math.floor(2*((max===r?(g-b)/delta:max===g?2+(b-r)/delta:4+(r-g)/delta)+6))%12;
    const dx=Math.abs(g-rgb[k-2]),dy=Math.abs(g-rgb[k+1-size*3]);
    const weight=(x>size*.3 && x<size*.7 && y>size*.3 && y<size*.7)?2:1;
    bins[hue]+=weight;
    if (dx+dy>28) bins[dx>dy*2?15:dy>dx*2?16:17]+=weight;
    total+=weight;
  }
  return bins.map(v=>Math.round(v/total*1000));
}
export function visualDrift(a:number[], b:number[]) {
  const overlap=a.slice(0,15).reduce((sum,x,i)=>sum+Math.min(x,b[i]),0);
  const edgeChange=a.slice(15).reduce((sum,x,i)=>sum+Math.abs(x-b[15+i]),0);
  return overlap<180 || (overlap<360 && edgeChange>135);
}
