import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { decryptSecret } from "../src/lib/crypto.ts";
import { companyRegistration } from "./registration-fixture.mjs";
import { startLocalHttpTestServer } from "./local-http-test-server.mjs";

test("company documents require a key and a supported bounded file, and are stored together encrypted", async t => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "./crypto" && context.parentURL?.endsWith("/registration.ts")) return next("./crypto.ts",context);
      return next(specifier,context);
    },
  });
  t.after(() => hooks.deregister());
  const { companyDetails, registrationBody } = await import("../src/lib/registration.ts");
  const original = process.env.ADPILOT_LICENSE_KEY;
  t.after(() => {
    if (original === undefined) delete process.env.ADPILOT_LICENSE_KEY;
    else process.env.ADPILOT_LICENSE_KEY = original;
  });
  delete process.env.ADPILOT_LICENSE_KEY;
  assert.equal(companyDetails(companyRegistration).status, 503);
  const key = process.env.ADPILOT_LICENSE_KEY = randomUUID();
  for (const invalid of [{phone:"012"}, {licenseNumber:" "}, {licenseFile:""}, {licenseFile:"ZmFrZQ=="},
    {licenseFile: Buffer.alloc(5*1024*1024+1).toString("base64")}]) {
    assert.ok(companyDetails({...companyRegistration,...invalid}).error);
  }
  assert.equal(await registrationBody(new Request("http://localhost",{method:"POST",body:JSON.stringify({other:"x".repeat(8*1024*1024)})})), null);
  const { sealed } = companyDetails({...companyRegistration, phone:"+٩٧١ ٥٠ ٠٠٠ ٠٠٠٠"});
  assert.ok(sealed && !sealed.includes(companyRegistration.licenseNumber) && !sealed.includes(companyRegistration.licenseFile));
  const details = JSON.parse(decryptSecret(sealed,key));
  assert.equal(details.phone,"+971500000000");
  assert.equal(details.number,companyRegistration.licenseNumber);
  assert.equal(details.file,companyRegistration.licenseFile);
  assert.equal(details.mime,"image/png");
});

test("new accounts must select a type, company data stays private, and all six languages persist", { timeout: 180000 }, async t => {
  const server = await startLocalHttpTestServer();
  t.after(() => server.stop());
  let ip = 1;
  const request = async (path, body, status, session, method = "POST") => {
    const headers = {"content-type":"application/json","x-forwarded-for":"203.0.113."+ip++};
    if (session) Object.assign(headers,{authorization:"Bearer "+session.token,"x-csrf-token":session.csrf});
    const res = await fetch(server.origin + path,{method,headers,body:JSON.stringify(body)});
    const data = await res.json();
    assert.equal(res.status,status,path+" "+(data.error ?? ""));
    assert.doesNotMatch(JSON.stringify(data),/sealed_details|licenseFile|licenseNumber|TEST-0001|971500000000/);
    return data;
  };
  const existing = await request("/api/auth/login",{email:"demo@adpilot.local",password:"DemoPass123"},200);
  assert.equal(existing.customer.accountType,"company");
  const base = { name:"Test Co",password:"offline-test-only",email:"firm@local.test" };
  for (const fields of [{}, {accountType:"company"}, {...companyRegistration,licenseNumber:""},
      {...companyRegistration,phone:""}, {...companyRegistration,licenseFile:"aaa"}]) {
    await request("/api/auth/register",{...base,...fields},400);
  }
  for (const [index,language] of ["ar","en","zh","es","fr","ur"].entries()) {
    const email=index ? language+"@local.test" : base.email;
    const fields=index % 2 ? {accountType:"individual"} : companyRegistration;
    const account=await request("/api/auth/register",{...base,...fields,email,language},201);
    assert.equal(account.customer.accountType, fields.accountType);
    assert.equal(account.customer.preferredLanguage, language);
    const session=await request("/api/auth/login",{email,password:base.password},200);
    assert.equal(session.customer.preferredLanguage,language);
    if(index===1) {
      await request("/api/account",{accountType:"company"},403,session,"PATCH");
      await request("/api/account/language",{language:"ur"},200,session);
      assert.equal((await request("/api/auth/me",undefined,200,session,"GET")).customer.preferredLanguage,"ur");
    }
  }
});

test("web and native registration dictionaries include every required field", async () => {
  const dict=JSON.parse(await readFile(new URL("../src/lib/messages/locales.json",import.meta.url),"utf8"));
  for (const code of ["zh","es","fr","ur"]) {
    for (const key of ["Company or organization","Individual","License number","Phone number","Upload license","Email","Create account","Password"]) {
      assert.ok(dict[code][key] && dict[code][key] !== key,code+" "+key);
    }
  }
});

test("ad contact requires an explicit choice and preserves numbers across languages", async () => {
  const {parseContact} = await import("../src/lib/ad-contact.ts");
  for (const language of ["ar","en","fr","es","zh","ur"]) {
    const choose = (method, value = "") => parseContact({method,value,remember:true},language);
    assert.equal(choose("none").line, "");
    assert.ok(choose("dm").line);
    assert.equal(choose("phone","+٩٧١ ٥٠ ١٢٣ ٤٥٦٧").value, "+971501234567");
    assert.ok(choose("whatsapp","0501234567").line.includes("0501234567"));
    assert.ok(choose("website","https://example.com/ad").line.includes("example.com"));
    assert.equal(choose("website","javascript:alert(1)"), null);
    assert.equal(choose("website","https://person@example.com"), null);
    assert.equal(choose("dm","0501234567"), null);
    assert.equal(choose("phone","123"), null);
    assert.equal(choose("auto"), null);
    assert.equal(parseContact(undefined,language), null);
  }
});
