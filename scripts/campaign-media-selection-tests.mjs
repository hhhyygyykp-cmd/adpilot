import { companyRegistration } from "./registration-fixture.mjs";
import assert from 'node:assert/strict';
import sharp from 'sharp';
const BASE = process.env.ADPILOT_TEST_URL;
if (!BASE || !['127.0.0.1', 'localhost', '::1'].includes(new URL(BASE).hostname)) throw new Error('Set ADPILOT_TEST_URL to an isolated local test server. This test creates accounts and media.');
let token,csrf;
async function request(path,method='GET',body) {
 const headers={authorization:`Bearer ${token}`,'x-csrf-token':csrf};
 if (body && !(body instanceof FormData)) headers['content-type']='application/json';
 const res=await fetch(BASE+path,{method,headers,body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
 const data=await res.json(); return {status:res.status,data};
}
async function ok(path,method,body) { const r=await request(path,method,body); assert.ok(r.status>=200 && r.status<300, `${path} ${r.status} ${JSON.stringify(r.data)}`); return r.data; }
const a=await ok('/api/auth/register','POST',{...companyRegistration,name:'Test',email:`asset-${Date.now()}@local.test`,password:'testpassword123',language:'en'}); ({token,csrf}=a);
const business=(await ok('/api/businesses','POST',{})).business;
await ok(`/api/businesses/${business.id}/conversation`,'POST',{text:'Clothing Store'});
await ok(`/api/businesses/${business.id}`,'PATCH',{productsServices:'hoodies',description:'Soft hoodies',marketingGoals:'Promote hoodies'});
async function upload(color, filename = 'product.png') { const data=await sharp({create:{width:40,height:40,channels:3,background:color}}).png().toBuffer(); const form=new FormData(); form.set('kind','product_photo'); form.set('file',new Blob([data],{type:'image/png'}),filename); return (await ok(`/api/businesses/${business.id}/assets`,'POST',form)).assetId; }
const hoodie=await upload('#ff0000');
const laptop=await upload('#00ff00', 'المنتج.png');
const preview=await fetch(`${BASE}/api/assets/${laptop}`,{headers:{authorization:`Bearer ${token}`}});
assert.equal(preview.status,200);
assert.equal(preview.headers.get('content-type'),'image/png');
const screenshotPrompt='Ad title: Hi\nAd brief: 30% offer on macbook\nRequested format: image';
const screenshotCampaign=(await ok('/api/campaigns','POST',{businessId:business.id,prompt:screenshotPrompt})).campaign;
assert.equal(screenshotCampaign.productName.toLowerCase(),'macbook');
assert.equal(screenshotCampaign.objective.toLowerCase(),'promote macbook');
assert.equal(screenshotCampaign.offer,'30% offer');
const prompt='Ad title: Macbook offer\nAd brief: A silver MacBook on a wooden desk\nRequested format: image\nCreative: create an image for this ad.';
async function campaign(extra={}) {
 let c=(await ok('/api/campaigns','POST',{businessId:business.id,prompt,...extra})).campaign;
 assert.equal(c.productName,'Macbook offer');
 c=(await ok(`/api/campaigns/${c.id}/concept`,'POST',{useRecommended:true})).campaign;
 return (await ok(`/api/campaigns/${c.id}/confirm`,'POST',{adContact:{method:"none",value:"",remember:false}})).campaign;
}
let generated=await campaign();
assert.equal(generated.creativeSource,'generated');
assert.equal(generated.productPhotoAssetId,null);
assert.equal(generated.mediaQuote.chargesStill, false, 'legacy drafts must not offer a commercial Schnell still');
generated=(await ok(`/api/campaigns/${generated.id}/generate`,'POST',{authorizePaid:false})).campaign;
assert.equal(generated.creatives[0].provider,'local');
assert.match(generated.creatives[0].prompt,/Macbook offer/i);
assert.match(generated.creatives[0].prompt,/silver MacBook on a wooden desk/i);
assert.doesNotMatch(generated.creatives[0].prompt,/hoodie/i);
let photo=await campaign({productPhotoAssetId:hoodie});
assert.equal(photo.productPhotoAssetId,hoodie);
assert.equal(photo.mediaQuote.totalUsd,0);
photo=(await ok(`/api/campaigns/${photo.id}/generate`,'POST',{authorizePaid:false})).campaign;
assert.equal(photo.creatives[0].provider,'customer-photo');
const file=await fetch(`${BASE}/api/creatives/${photo.creatives[0].id}`,{headers:{authorization:`Bearer ${token}`}});
const bytes=Buffer.from(await file.arrayBuffer());
const pixel=await sharp(bytes).extract({left:500,top:400,width:1,height:1}).raw().toBuffer();
assert.ok(pixel[0]>200 && pixel[1]<50,`Selected red photo should be used; got ${pixel}`);
let second=await campaign({productPhotoAssetId:laptop});
assert.equal(second.productPhotoAssetId,laptop);
const video = await campaign({ productPhotoAssetId: laptop, prompt: prompt.replace('Requested format: image', 'Requested format: video') });
const generatedVideo = (await ok(`/api/campaigns/${video.id}/generate`,'POST',{authorizePaid:false})).campaign;
assert.deepEqual(generatedVideo.creatives.map(({kind,provider}) => [kind,provider]), [['video','customer-photo']]);
const bad=await request('/api/campaigns','POST',{businessId:business.id,prompt,productPhotoAssetId:'invalid'}); assert.equal(bad.status,400);
const another = (await ok('/api/businesses','POST',{})).business;
await ok(`/api/businesses/${another.id}/conversation`,'POST',{text:'Other Business'});
const wrongBusiness=await request('/api/campaigns','POST',{businessId:another.id,prompt,productPhotoAssetId:hoodie}); assert.equal(wrongBusiness.status,404);
const missing=await request('/api/campaigns','POST',{businessId:business.id,prompt:"Ad title: Test\nCreative: use the customer's uploaded product photo."}); assert.equal(missing.status,400);
const unauthorized=await request(`/api/campaigns/${generated.id}/generate`,'POST',{regenerateStill:true,authorizePaid:false}); assert.equal(unauthorized.status,400);
console.log('PASS: generated MacBook uses its own brief, not saved hoodie photos; exact selected photo and quote verified; invalid selections and unauthorized regeneration rejected.');
