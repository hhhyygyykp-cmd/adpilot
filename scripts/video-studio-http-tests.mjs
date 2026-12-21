import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { startLocalHttpTestServer } from "./local-http-test-server.mjs";

test(
  "native video requests: upload, free render, leave/reopen, download and approval only",
  { timeout: 150000 },
  async (t) => {
    const studio = randomUUID();
    const server = await startLocalHttpTestServer({
      seed: async (query, owner) => {
        await query(
          "insert into businesses(id,customer_id,name,products_services,target_customers) values($1,$2,'Example Studio',$3,'everyone')",
          [
            studio,
            owner,
            "an AI advertising app that helps small businesses turn a short brief into image ads, short videos, and social posts.",
          ],
        );
      },
      openAIOnly: true, mockMedia:true, mockDirector:true,
      manualInstagram: true,
    });
    t.after(() => server.stop());
    const path = "/api/video-studio";
    async function call(url, session, body, expected = 200) {
      const headers = session
        ? {
            authorization: "Bearer " + session.token,
            "x-csrf-token": session.csrf,
          }
        : {};
      if (body && !(body instanceof FormData)) headers["content-type"] = "application/json";
      const res = await fetch(server.origin + url, {
        method: body ? "POST" : "GET",
        headers,
        body: body instanceof FormData ? body : JSON.stringify(body),
      });
      const raw = await res.text();
      assert.equal(res.status, expected, url + " " + raw.slice(0, 140));
      return JSON.parse(raw);
    }
    await t.test(
      "Premium, empty prompt: review a brief-to-ad demo without provider access",
      async () => {
        const user = await call("/api/auth/login", null, {
          email: "demo@adpilot.local",
          password: "DemoPass123",
        });
        const body = {
          tier: "premium",
          duration: 8,
          resolution: "1080p",
          aspect: "9:16",
          directed: true,
          smartDirector: true, planWithAI:true,
          soundtrack: true,
          style: "auto",
          language: "ar",
          inputMode: "text",
          references: [],
          requestKey: randomUUID(),
          businessId: studio,
          headline: "",
          prompt: "",
          offer: "",
          audio: false,
          adContact: { method: "none", value: "", remember: false },
          draftOnly: true,
        };
        await call(path,user,{...body,planWithAI:undefined},409);
        assert.deepEqual(await server.directedBriefs(),[]);
        const draft = await call(path, user, body);
        assert.equal(draft.source, "store");
        assert.match(draft.prompt, /continuous commercial shot/);
        assert.match(draft.prompt, /wristwatch/);
        assert.match(draft.proof,/الساعة/);
        assert.ok(draft.craft.transition && draft.craft.continuity);
        for(const key of ["transition","continuity","camera","lighting"])
          assert.ok(draft.prompt.includes(draft.craft[key]));
        assert.equal(draft.craft.soundCue,"");
        assert.doesNotMatch(
          draft.prompt,
          /Customer direction|If unspecified|Show a software interaction|everyone|short videos, a /,
        );
        assert.match(draft.titles[0], /ساعة يد/);
        assert.match(draft.titles[2], /إعلانك/);
        assert.equal(draft.narration, "");
        assert.equal(draft.maximumCost, 0.8);
        assert.ok(draft.reviewKey && !draft.quoteId);
        assert.equal((await call(path, user, body)).reviewKey, draft.reviewKey);
        const [evidence]=await server.directedBriefs();
        assert.equal((await server.directedBriefs()).length,1);
        assert.match(evidence.subject,/and social posts/);
        assert.equal(evidence.brand,"Example Studio");
        assert.equal(evidence.audience,"");
        assert.doesNotMatch(JSON.stringify(evidence),/adpilot.local|DemoPass|token|customerId|businessId/);
        await call(path,user,{...body,audio:true},409);
        for (const prompt of ["broken","offline"]){
          const invalid={...body,prompt,requestKey:randomUUID()};
          await call(path,user,invalid,422);
          await call(path,user,invalid,409);
        }
        assert.equal((await server.directedBriefs()).length,3);
        assert.ok(server.directorDiagnostic("generic_action"));
        const narrated={...body,requestKey:randomUUID(),audio:true,autoNarrate:true,dialect:"msa"};
        const recorded=await call(path,user,narrated);
        assert.equal(recorded.source,"store");
        assert.equal(recorded.idea,"A watch brief comes to life");
        assert.equal(recorded.proof,"The finished shot matches the written request");
        assert.equal(recorded.scenes[0],"Enter the brief");
        for (const note of [recorded.idea, recorded.proof, ...recorded.scenes]) {
          assert.ok(!recorded.prompt.includes(note));
        }
        assert.equal(recorded.narration,"مع آد بايلوت، فكرتك تصير إعلان.");
        assert.match(recorded.prompt,/Modern Standard Arabic/);
        assert.ok(recorded.prompt.includes(recorded.narration));
        assert.equal(recorded.maximumCost,1.2);
        assert.equal(recorded.opening,undefined);
        assert.deepEqual(recorded.titles,["إعلان ساعة يد","","","اصنع إعلانك"]);
        assert.deepEqual(await call(path,user,narrated),recorded);
        assert.equal((await server.directedBriefs()).length,4);
        const custom = await call(path, user, {
          ...body,
          smartDirector:false,planWithAI:false,requestKey:randomUUID(),
          prompt: "A paper airplane crosses a blue sky",
        });
        assert.match(custom.prompt, /Customer direction: A paper airplane/);
        assert.doesNotMatch(custom.prompt, /griddle|sample commercial/);
        assert.notEqual(custom.reviewKey, draft.reviewKey);
        assert.equal((await call(path, user)).jobs.length, 0);
      },
    );
    const register = (name) =>
      call(
        "/api/auth/register",
        null,
        {
          name,
          email: name + "@local.test",
          password: "offline-tests-only",
          accountType: "individual",
          language: "ar",
        },
        201,
      );
    const owner = await register("Studio"),
      other = await register("Other");
    const { id } = await call("/api/account/personal-workspace", owner, {
      unnamed: true,
    }, 201);
    const form = new FormData();
    form.set(
      "file",
      new Blob(
        [await readFile("benchmarks/creative/operator/perfume-bottle.png")],
        { type: "image/png" },
      ),
      "product.png",
    );
    form.set("kind", "product_photo");
    const { assetId } = await call(
      "/api/businesses/" + id + "/assets",
      owner,
      form,
      201,
    );
    const request = {
      requestKey: randomUUID(),
      tier: "basic",
      references: [assetId],
      businessId: id,
      duration: 5,
      resolution: "720p",
      aspect: "9:16",
      audio: false,
      headline: "عطر الورد",
      offer: "AED 199",
      adContact: { method:"whatsapp", value:"+971501234567", remember:true },
    };
    assert.equal((await call(path, owner)).paidEnabled, false);
    await call(path, other, request, 404);
    const proposal={...request,tier:"premium",duration:8,style:"auto",directed:true,separateOpening:true,
      inputMode:"text",prompt:"",references:[],audio:true,language:"ar",draftOnly:true};
    const draft=await call(path,owner,proposal);
    assert.ok(draft.reviewKey && draft.prompt.includes(request.headline) && draft.opening.includes(request.headline));
    assert.equal(draft.quoteId,undefined);
    await call(path,other,proposal,404);
    await call(path,owner,{...proposal,authorizePaid:true},400);
    await call(path,owner,{...proposal,quoteOnly:true},400);
    await call(path,owner,{...request,draftOnly:true},400);
    assert.equal((await call(path,owner)).jobs.length,0);
    const paid = { ...request, tier: "economy", quoteOnly: true, prompt: "عطر" };
    await call(path, owner, paid, 400);
    await call(path, owner, { ...paid, inputMode: "text" }, 400);
    await call(path, owner, { ...paid, inputMode: "images", references: [] }, 400);
    await call(path, owner, { ...paid, inputMode: "images" }, 503);
    await call(path, owner, { ...paid, references: [] }, 503);
    await call(path,owner,{...request,style:"unknown"},400);
    await call(path,owner,{...request,style:"business",recording:"bogus"},400);
    await call(path,owner,{...request,style:"auto",voiceover:"مرحبا"},400);
    const edit={...request,style:"luxury",directed:true,soundtrack:true,language:"ar"};
    await call(path,owner,{...request,previewOnly:true},400);
    await call(path,owner,{...edit,adContact:undefined},400);
    const preview=await call(path,owner,{...edit,previewOnly:true});
    const optionsPath = "/api/ad-contact?businessId=" + id;
    assert.ok(preview.titles.at(-1).includes(request.adContact.value));
    assert.equal((await call(optionsPath, owner)).saved,null);
    await call(optionsPath,other,undefined,404);
    assert.equal(preview.maximumCost,0);
    assert.equal(preview.titles.length,4);
    assert.equal((await call(path,owner)).jobs.length,0);
    await call(path,other,{...edit,previewOnly:true},404);
    const smart={...edit,smartDirector:true};
    assert.equal((await call(path,owner)).smartDirector,true);
    const plan=await call(path,owner,{...smart,previewOnly:true});
    assert.ok(plan.reviewKey && plan.idea && plan.sound);
    assert.equal(plan.maximumCost,0);
    assert.equal(plan.thumbs.length,4);
    assert.ok(plan.thumbs.every(t=>t.startsWith("/9j/")));
    await call(path,owner,smart,409);
    const consent={...smart,reviewKey:plan.reviewKey,approvePlan:true};
    await call(path,owner,{...consent,headline:"Changed"},409);
    await call(path,other,{...consent},404);
    assert.equal((await call(path,owner)).jobs.length,0);
    const voiceDraft=await call(path,owner,{...proposal,smartDirector:true,planWithAI:true,autoNarrate:true,dialect:"jordan",speaker:"female"});
    assert.ok(voiceDraft.narration && voiceDraft.prompt.includes(voiceDraft.narration));
    assert.ok(!voiceDraft.opening.includes(voiceDraft.narration));
    assert.ok(voiceDraft.maximumCost>1.2);
    assert.ok(!voiceDraft.narration.includes(request.adContact.value));
    const job = await call(path, owner, consent, 202);
    assert.deepEqual((await call(optionsPath, owner)).saved, request.adContact);
    let video;
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      video = (await call(path, owner)).jobs.find((x) => x.id === job.id);
      if (video?.status === "ready" || video?.status === "failed") break;
    }
    assert.equal(video?.status, "ready");
    assert.equal((await call(path, other)).jobs.length, 0);
    await call(path, owner, request, 409);
    await call("/api/creatives/" + video.creativeId, other, undefined, 404);
    const download = await fetch(
      server.origin + "/api/creatives/" + video.creativeId + "?download=1",
      { headers: { authorization: "Bearer " + owner.token } },
    );
    assert.match(download.headers.get("content-type"), /^video\/mp4/);
    assert.equal(
      Buffer.from(await download.arrayBuffer()).toString("ascii", 4, 8),
      "ftyp",
    );
    const media = server.origin + "/api/creatives/" + video.creativeId;
    const read = (range, user = owner, method = "GET") => fetch(media, {
      method, headers: { authorization: "Bearer " + user.token, ...(range && { range }) },
    });
    const full = await read();
    const bytes = Buffer.from(await full.arrayBuffer());
    assert.equal(full.status, 200);
    assert.equal(full.headers.get("accept-ranges"), "bytes");
    assert.match(full.headers.get("cache-control"), /private/);
    const head = await read(null, owner, "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("accept-ranges"), "bytes");
    // Next's Node adapter strips Content-Length when streaming. Validate
    // framing against the exact body and Content-Range on the wire.
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    for (const [range, first, last] of [
      ["bytes=0-1", 0, 1], ["bytes=2-", 2, bytes.length - 1],
      ["bytes=-24", bytes.length - 24, bytes.length - 1],
      ["bytes=6-999999999", 6, bytes.length - 1],
    ]) {
      const part = await read(range);
      assert.equal(part.status, 206);
      assert.equal(part.headers.get("content-range"), `bytes ${first}-${last}/${bytes.length}`);
      if (part.headers.has("content-length"))
        assert.equal(Number(part.headers.get("content-length")), last - first + 1);
      assert.deepEqual(Buffer.from(await part.arrayBuffer()), bytes.subarray(first, last + 1));
    }
    for (const range of ["bytes=4-1", "bytes=-0", `bytes=${bytes.length}-`]) {
      const bad = await read(range);
      assert.equal(bad.status, 416);
      assert.equal(bad.headers.get("content-range"), `bytes */${bytes.length}`);
    }
    assert.equal((await read("bytes=0-1", other)).status, 404);
    assert.equal((await fetch(media, { headers: { range: "bytes=0-1" } })).status, 401);
    const ads = await call("/api/campaigns", owner);
    assert.ok(
      ads.campaigns
        .find((x) => x.id === video.campaignId)
        ?.creatives.some((x) => x.id === video.creativeId),
    );
    assert.equal(video.publication, null);
    const review = await call(
      "/api/campaigns/" + video.campaignId + "/approve",
      owner,
      { creativeId: video.creativeId, caption: "عطر الورد" },
    );
    assert.equal(review.publication.status, "pending_admin");
    assert.equal((await call("/api/reels", owner)).reels.length, 0);
  },
);
