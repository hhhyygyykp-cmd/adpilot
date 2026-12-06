import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('the shared feed and media gate agree on which ads are published', async () => {
  const db = new PGlite();
  const migrationDir = new URL('../migrations/', import.meta.url);
  for (const file of (await readdir(migrationDir)).filter((x) => x.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, migrationDir), 'utf8'));
  }
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.endsWith('/queries/showcase.ts')) {
        if (specifier === '../db') return { shortCircuit: true, url: 'data:text/javascript,export const sql=(...args)=>globalThis.testReelsQuery(...args)' };
        if (specifier === 'server-only') return { shortCircuit: true, url: 'data:text/javascript,export {}' };
        if (specifier === './catalog-validation') return next('./catalog-validation.ts', context);
      }
      if (context.parentURL?.endsWith('/media/route.ts')) {
        if (specifier === '@/lib/http') return next(new URL('../src/lib/http.ts', import.meta.url).href, context);
        if (specifier === '@/lib/queries/showcase') return next(new URL('../src/lib/queries/showcase.ts', import.meta.url).href, context);
        if (specifier === '@/lib/storage') return { shortCircuit: true, url: 'data:text/javascript,export const readUpload=()=>Buffer.from([1,2,3,4])' };
      }
      if (context.parentURL?.endsWith('/lib/http.ts')) {
        if (specifier === './types') return next('./types.ts', context);
        if (specifier === 'next/headers') return { shortCircuit: true, url: 'data:text/javascript,export const cookies=()=>{throw new Error("Unexpected cookie read")};' };
      }
      return next(specifier, context);
    },
  });
  globalThis.testReelsQuery = async (...args) => (await db.query(...args)).rows;
  try {
    const { addReelComment, advertiserProfile, listReelComments, listReels, publishedReelMedia, setReelLike, sharedReel } = await import('../src/lib/queries/showcase.ts');
    const { GET: fetchSharedMedia } = await import('../src/app/reels/[id]/media/route.ts');
    const owner = randomUUID(), company = randomUUID(), campaign = randomUUID();
    await db.query(`insert into customers (id, email, name, password_hash) values ($1, 'private@example.test', 'Owner', 'unused')`, [owner]);
    await db.query(`insert into businesses (id, customer_id, name, storefront_url) values ($1, $2, 'Shop', 'https://shop.example.com/order')`, [company, owner]);
    await db.query(`insert into campaigns (id, customer_id, business_id, original_prompt) values ($1, $2, $3, 'Private brief')`, [campaign, owner, company]);
    async function seed(status, mediaId, provider, approved = true) {
      const id = randomUUID(), creative = randomUUID();
      await db.query(`insert into campaign_creatives (id, customer_id, campaign_id, kind, provider, prompt, mime_type, byte_size, storage_key, original_name)
        values ($1,$2,$3,'image',$4,'Private prompt','image/png',1,$1::uuid::text,'ad.png')`, [creative, owner, campaign, provider]);
      await db.query(`insert into instagram_publications (id, customer_id, business_id, campaign_id, creative_id, kind, caption,
        customer_approved_at, admin_authorized_at, publish_status, ig_media_id, published_at)
        values ($1,$2,$3,$4,$5,'image','Public caption',now(),case when $8 then now() end,$6,$7,now())`, [id, owner, company, campaign, creative, status, mediaId, approved]);
      return { id, creative };
    }
    const published = await seed('published', 'instagram-post-1', 'fal');
    const blocked = await Promise.all([
      seed('pending_admin', null, 'fal'), seed('failed', null, 'fal'), seed('published', null, 'fal'),
      seed('published', 'test-preview', 'local'), seed('published', 'unapproved', 'fal', false),
    ]);
    const { reels } = await listReels(null, null);
    assert.deepEqual(reels, [{ id: published.id, kind: 'image', caption: 'Public caption', advertiserId: company, advertiserName: 'Shop', orderUrl: 'https://shop.example.com/order', liked: false, likeCount: 0, commentCount: 0 }]);
    assert.equal((await listReels(company, null)).reels.length, 1);
    assert.equal((await listReels(randomUUID(), null)).reels.length, 0);
    assert.equal((await publishedReelMedia(published.id)).storage_key, published.creative);
    for (const { id } of blocked) {
      assert.equal(await publishedReelMedia(id), undefined);
      assert.equal(await sharedReel(id), null);
      assert.equal(await setReelLike(id, owner, true), null);
      assert.equal(await addReelComment(id, owner, randomUUID(), 'Hidden'), null);
    }
    assert.equal((await sharedReel(published.id)).advertiserName, 'Shop');
    const shareMedia = (id, headers) => fetchSharedMedia(new Request(`https://example.test/reels/${id}/media`, { headers }), { params: Promise.resolve({ id }) });
    const range = await shareMedia(published.id, { range: 'bytes=1-2' });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), 'bytes 1-2/4');
    assert.deepEqual(new Uint8Array(await range.arrayBuffer()), new Uint8Array([2,3]));
    assert.equal((await shareMedia(published.id, { range: 'bytes=45-48' })).status, 416);
    assert.equal((await shareMedia(blocked[0].id)).status, 404);
    const product = randomUUID();
    await db.query('insert into business_products(id, business_id, name, description) values ($1, $2, $3, $4)', [product, company, 'Linen Set', 'Sand colored linen']);
    assert.deepEqual(await advertiserProfile(company), { name: 'Shop', isIndividual: false, orderUrl: 'https://shop.example.com/order', products: [{ id: product, name: 'Linen Set', description: 'Sand colored linen' }] });
    assert.deepEqual(await setReelLike(published.id, owner, true), { liked: true, likeCount: 1 });
    assert.deepEqual(await setReelLike(published.id, owner, true), { liked: true, likeCount: 1 });
    assert.equal((await listReels(null, null, owner)).reels[0].liked, true);
    assert.equal((await listReels(null, null)).reels[0].liked, false);
    const commentId = randomUUID();
    await addReelComment(published.id, owner, commentId, 'Love the color');
    const page = await addReelComment(published.id, owner, commentId, 'Love the color');
    assert.equal(page.commentCount, 1);
    assert.equal(page.comments[0].author, 'Owner');
    assert.equal(page.comments[0].body, 'Love the color');
    assert.equal((await listReels(company, null, owner)).reels[0].commentCount, 1);
    assert.deepEqual(await setReelLike(published.id, owner, false), { liked: false, likeCount: 0 });
    await db.query(`update instagram_publications set publish_status = 'withdrawn' where id = $1`, [published.id]);
    assert.equal((await listReels(null, null)).reels.length, 0);
    assert.equal(await publishedReelMedia(published.id), undefined);
    assert.equal(await listReelComments(published.id, null), null);
    assert.equal(await advertiserProfile(company), null);
  } finally {
    hook.deregister();
    delete globalThis.testReelsQuery;
    await db.close();
  }
});
