import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { startLocalHttpTestServer } from "./local-http-test-server.mjs";

test(
  "native video requests: upload, free render, leave/reopen, download and approval only",
  { timeout: 150000 },
  async (t) => {
    const server = await startLocalHttpTestServer({
      openAIOnly: true,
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
      if (body && !(body instanceof FormData))
        headers["content-type"] = "application/json";
      const res = await fetch(server.origin + url, {
        method: body ? "POST" : "GET",
        headers,
        body: body instanceof FormData ? body : JSON.stringify(body),
      });
      const raw = await res.text();
      assert.equal(res.status, expected, url + " " + raw.slice(0, 140));
      return JSON.parse(raw);
    }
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
      cta: "اطلب الآن",
    };
    assert.equal((await call(path, owner)).paidEnabled, false);
    await call(path, other, request, 404);
    await call(
      path,
      owner,
      { ...request, tier: "economy", quoteOnly: true },
      503,
    );
    const job = await call(path, owner, request, 202);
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
