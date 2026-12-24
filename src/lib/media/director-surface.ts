import { W, H, type Sprite } from "./film-art";
import type { Pose } from "./director-motion";

// Grounding is an explicit material decision. Work only behind the cutout, never
// deform or regenerate a customer's product or its typography.
export function contact(dst: Sprite, item: Sprite, p: Pose, wet: boolean, seconds: number) {
  const width = p.width * W, height = width * item.height / item.width;
  const x = p.x * W, base = p.y * H + height / 2;
  if (base < 1 || base > H + 50 || !p.opacity || p.rotate !== 0) return;
  const b = dst.data, w = item.width, h = item.height;
  const l = Math.max(0, Math.floor(x-width*1.3)), r = Math.min(W, Math.ceil(x+width*1.3));
  const depth = Math.min(H - base, height*.55);
  if (wet && depth > 1) {
    // A foreshortened reflection, broken up with depth-dependent slopes.
    for (let j = Math.ceil(base); j < base + depth; j++) {
      const z = (j-base)/depth;
      const wave = Math.sin(j*.107 - seconds*3.6) + .4*Math.sin(j*.63+seconds*5);
      const row = Math.floor(h-1-((j-base)*1.19 + 9*z*wave)*h/height);
      if (row < 0 || row >= h) continue;
      const strength = .58*(1-z)*(1-z)*p.opacity;
      for(let i=l;i<r;i++) {
        const dx = (i-x) + (1+7*z)*wave + 8*z*Math.sin((i-x)*.049+seconds*2+j*.3);
        const u = Math.floor((.5+dx/width)*w);
        if (u<0 || u>=w) continue;
        const a = (w*row+u)*4, k = (j*W+i)*4;
        const f = strength*item.data[a+3]/255;
        for(let c=0;c<3;c++) b[k+c] += (.78*item.data[a+c]-b[k+c])*f;
      }
    }
  }
  const radius = Math.max(3, width*.038);
  for (let j=Math.max(0,Math.floor(base-radius*3)); j<Math.min(H,base+radius*3); j++) {
    const dy=(j-base)/radius;
    for(let i=l;i<r;i++){
      const dx=(i-x)/width, k=(j*W+i)*4;
      const shade=p.opacity*(.52*Math.exp(-8*dx*dx-2.6*dy*dy)+.25*Math.exp(-3*dx*dx-.42*dy*dy));
      const ring=wet ? .16*Math.exp(-Math.pow((Math.hypot(dx,dy*.15)-.63-.06*Math.sin(seconds*3))/.016,2)) : 0;
      for(let c=0;c<3;c++) b[k+c]=Math.min(255,b[k+c]*(1-shade) + ring*p.opacity*[255,208,137][c]);
    }
  }
}
