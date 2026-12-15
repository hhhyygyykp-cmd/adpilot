import assert from "node:assert/strict";
import test from "node:test";
import { publicInstagramRequestAllowed } from "./instagram-public-gateway.mjs";

test("the public gateway allows only Instagram media fetch and the login callback", () => {
  assert.equal(publicInstagramRequestAllowed("GET", "/api/instagram/media/abcdefghijklmnopqrstuvwxyz012345"), true);
  assert.equal(publicInstagramRequestAllowed("HEAD", "/api/admin/instagram/callback"), true);
  assert.equal(publicInstagramRequestAllowed("POST", "/api/admin/instagram/callback"), false);
  assert.equal(publicInstagramRequestAllowed("GET", "/api/admin/instagram"), false);
  assert.equal(publicInstagramRequestAllowed("GET", "/api/admin/instagram/intake"), false);
  assert.equal(publicInstagramRequestAllowed("GET", "/api/admin/overview"), false);
  assert.equal(publicInstagramRequestAllowed("GET", "/api/campaigns"), false);
  assert.equal(publicInstagramRequestAllowed("GET", "/api/local-test-mode"), false);
  assert.equal(publicInstagramRequestAllowed("GET", "/api/instagram/media/short"), false);
  assert.equal(publicInstagramRequestAllowed("GET", "/"), false);
});
