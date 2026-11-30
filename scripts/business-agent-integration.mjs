import assert from 'node:assert/strict';
const base = process.env.ADPILOT_TEST_URL;
if (!base || !['127.0.0.1', 'localhost', '::1'].includes(new URL(base).hostname)) throw new Error('Use an isolated local server');
let token, csrf;
async function api(path, method='GET', body) {
 const headers={authorization:`Bearer ${token}`,'x-csrf-token':csrf,'content-type':'application/json'};
 const res=await fetch(base+path,{method,headers,body:body?JSON.stringify(body):undefined});
 const data=await res.json(); assert.ok(res.ok,`${path} ${res.status}: ${JSON.stringify(data)}`); return data;
}
({token,csrf}=await api('/api/auth/register','POST',{name:'Test Owner',email:`business-${Date.now()}@local.test`,password:'testpassword123',language:'en'}));
const b=(await api('/api/businesses','POST',{})).business;
const path=`/api/businesses/${b.id}/conversation`;
let result=(await api(path,'POST',{text:'Our business is called Moon Coffee. We sell espresso and pastries. We are based in Dubai. We serve students.'})).business;
assert.equal(result.name,'Moon Coffee'); assert.equal(result.productsServices,'espresso and pastries'); assert.equal(result.location,'Dubai'); assert.equal(result.targetCustomers,'students'); assert.equal(result.onboardingComplete,true);
assert.doesNotMatch(result.onboardingState.messages.at(-1).text,/1\./);
result=(await api(path,'POST',{text:'What do you know about my business?'})).business;
assert.match(result.onboardingState.messages.at(-1).text,/Moon Coffee.*espresso.*Dubai/);
result=(await api(path,'POST',{text:'Change the location to Abu Dhabi'})).business;
assert.equal(result.location,'Abu Dhabi'); assert.match(result.onboardingState.messages.at(-1).text,/Abu Dhabi/);
const campaigns=(await api('/api/campaigns')).campaigns;
assert.equal(campaigns.filter(x=>x.businessId===b.id).length,0);
console.log('PASS: natural onboarding, saved context, correction, and no unsolicited campaign');
