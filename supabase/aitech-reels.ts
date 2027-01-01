// Daily short videos for TikTok and YouTube. Called only by the GitHub workflow in suhasgroup/Suhas-Reels;
// every request must carry that workflow's signed identity token.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { createRemoteJWKSet, jwtVerify } from 'https://esm.sh/jose@5';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const ISS = 'https://token.actions.githubusercontent.com';
const JWKS = createRemoteJWKSet(new URL(ISS + '/.well-known/jwks'));
const PLATFORMS = ['tiktok', 'youtube'] as const;
const out = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function allowed(req: Request) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, JWKS, { issuer: ISS, audience: 'aitech-reels' });
    return String(payload.repository).toLowerCase() === 'suhasgroup/suhas-reels' && payload.ref === 'refs/heads/main';
  } catch { return false; }
}

async function gql(query: string, variables: Record<string, unknown> = {}) {
  const r = await fetch('https://api.buffer.com', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + Deno.env.get('BUFFER_API_KEY') },
    body: JSON.stringify({ query, variables }),
  });
  const j = await r.json();
  if (j.errors?.length) throw new Error('Buffer: ' + j.errors[0].message);
  return j.data;
}

async function uploadVideo(publicUrl: string, filename: string, organizationId: string) {
  for (let i = 0; i < 5; i++) {
    const r = await fetch('https://uploads.buffer.com/uploads/url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + Deno.env.get('BUFFER_API_KEY') },
      body: JSON.stringify({ url: publicUrl, metadata: { filename, organizationId } }),
    });
    const t = await r.text();
    if (!r.ok) throw new Error('Buffer upload ' + r.status + ': ' + t.slice(0, 250));
    const j = JSON.parse(t);
    const id = j.id || j.asset?.id;
    if (id) return String(id);
    await sleep(5000);
  }
  throw new Error('Buffer upload: no asset id returned');
}

async function createPost(input: Record<string, unknown>) {
  let message = '';
  for (let i = 0; i < 8; i++) {
    const d = await gql('mutation P($input: CreatePostInput!) { createPost(input: $input) { __typename ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }', { input });
    const p = d.createPost;
    if (p.post) return p.post as { id: string; status: string };
    message = p.message || p.__typename;
    if (!/process|not ready|pending/i.test(message)) break;
    await sleep(6000);
  }
  throw new Error('Buffer post: ' + message);
}

async function checkPost(id: string) {
  const d = await gql('query S($input: PostInput!) { post(input: $input) { status externalLink error { message } } }', { input: { id } });
  return d.post as { status: string; externalLink: string | null; error: { message: string } | null };
}

async function getClaim(key: string) {
  const { data } = await db.from('aitech_settings').select('value').eq('key', key).maybeSingle();
  return (data?.value ?? null) as Record<string, string> | null;
}

async function job(dry: boolean) {
  const since = new Date(Date.now() - 20 * 3600e3).toISOString();
  const { data: posts, error } = await db.from('aitech_posts').select('id,text,meta,image_url')
    .eq('channel', 'facebook_page').eq('source', 'auto3').eq('status', 'published')
    .gte('published_at', since).order('published_at', { ascending: false }).limit(3);
  if (error) return out({ error: error.message }, 500);
  const post = (posts || []).find((p) => p.meta?.base || p.image_url);
  if (!post) return out({ skip: 'no new daily post to turn into a video' });
  const key = 'reel:' + post.id;
  if (!dry) {
    const c = await getClaim(key);
    if (c) {
      if (c.tiktok && c.youtube) return out({ skip: 'videos for this post are already published' });
      if (Date.now() - Date.parse(c.at) < 20 * 60e3) return out({ skip: 'another run is working on this post' });
      await db.from('aitech_settings').update({ value: { ...c, at: new Date().toISOString() } }).eq('key', key);
    } else {
      const { error: e } = await db.from('aitech_settings').insert({ key, value: { at: new Date().toISOString() } });
      if (e) return out({ skip: 'another run is working on this post' });
    }
  }
  return out({ key, text: post.text, image: post.meta?.base || post.image_url });
}

async function publish(req: Request) {
  const form = await req.formData();
  const key = String(form.get('key') || '');
  const dry = String(form.get('dry')) !== '0';
  const postId = key.replace(/^reel:/, '');
  if (!/^[0-9a-f-]{36}$/.test(postId)) return out({ error: 'bad key' }, 400);
  const { data: post } = await db.from('aitech_posts').select('id,text').eq('id', postId).maybeSingle();
  if (!post) return out({ error: 'post not found' }, 404);
  const claim = await getClaim(key);
  if (!dry && !claim) return out({ error: 'job not claimed' }, 409);

  const day = new Date().toISOString().slice(0, 10);
  const urls: Record<string, string> = {};
  for (const p of PLATFORMS) {
    const f = form.get(p);
    if (!(f instanceof File) || f.size < 10000 || f.size > 40e6) return out({ error: 'missing or invalid video: ' + p }, 400);
    const path = `reels/${day}/${postId}-${p}.mp4`;
    const { error } = await db.storage.from('aitech-posters').upload(path, f, { contentType: 'video/mp4', upsert: true });
    if (error) return out({ error: 'storage: ' + error.message }, 500);
    urls[p] = db.storage.from('aitech-posters').getPublicUrl(path).data.publicUrl;
  }
  if (dry) return out({ ok: true, dry: true, urls });

  const done: Record<string, string> = { ...claim! };
  const results: Record<string, unknown> = {};
  let ok = true;
  for (const p of PLATFORMS) {
    if (done[p]) {
      try { results[p] = { already: done[p], ...(await checkPost(done[p])) }; }
      catch (e) { results[p] = { already: done[p], check: String((e as Error).message).slice(0, 200) }; }
      continue;
    }
    const text = String(post.text);
    const title = text.split('\n')[0].replace(/[<>]/g, '').trim();
    // Buffer's free plan cannot publish to YouTube by itself: it reminds the owner, who taps publish
    const manual = p === 'youtube';
    try {
      const org = (await gql('query { account { organizations { id } } }')).account.organizations[0].id;
      const channels = (await gql('query C($input: ChannelsInput!) { channels(input: $input) { id service isDisconnected } }', { input: { organizationId: org } })).channels;
      const ch = channels.find((c: { service: string; isDisconnected: boolean }) => c.service === p && !c.isDisconnected);
      if (!ch) throw new Error(p + ' is not connected in Buffer');
      const asset = await uploadVideo(urls[p], `${postId}-${p}.mp4`, org);
      const metadata = manual
        ? { youtube: { title: title.slice(0, 90) + ' #Shorts', categoryId: '27', privacy: 'public', madeForKids: false, isAiGenerated: true } }
        : { tiktok: { title: title.slice(0, 90), isAiGenerated: true } };
      const made = await createPost({ channelId: ch.id, text: text.slice(0, 2100), assets: [{ video: { id: asset } }], metadata, mode: 'shareNow', schedulingType: manual ? 'notification' : 'automatic', needsApproval: false });
      if (manual) {
        await sleep(4000);
        const state = await checkPost(made.id);
        if (state.status === 'error') {
          const why = 'Buffer could not notify your phone: ' + (state.error?.message || 'unknown error');
          await db.from('aitech_posts').insert({ channel: p, text, source: 'reel', status: 'failed', error: why.slice(0, 400), image_url: urls[p] });
          await db.from('aitech_events').insert({ who: 'Social Media Manager', text: 'YouTube short is waiting: install the Buffer app on your phone and sign in.', kind: 'error' });
          results[p] = { waiting: why };
          continue;
        }
      }
      done[p] = made.id;
      await db.from('aitech_settings').update({ value: done }).eq('key', key);
      await db.from('aitech_posts').insert({ channel: p, text, source: 'reel', status: manual ? 'skipped' : 'published', result: (manual ? 'Ready in the Buffer app, waiting for your tap: ' : 'Buffer post ') + made.id, image_url: urls[p], published_at: manual ? null : new Date().toISOString() });
      await db.from('aitech_events').insert({ who: 'Social Media Manager', text: manual ? 'YouTube short is ready in the Buffer app. Open the notification and tap publish.' : `Short video sent to ${p} through Buffer`, kind: manual ? 'info' : 'success' });
      results[p] = made;
    } catch (e) {
      ok = false;
      const msg = String((e as Error).message || e).slice(0, 400);
      results[p] = { error: msg };
      await db.from('aitech_posts').insert({ channel: p, text, source: 'reel', status: 'failed', error: msg, image_url: urls[p] });
      await db.from('aitech_events').insert({ who: 'Social Media Manager', text: `Short video for ${p} failed: ${msg}`, kind: 'error' });
    }
  }
  // free the post for another run if something failed
  if (!ok) await db.from('aitech_settings').update({ value: { ...done, at: new Date(0).toISOString() } }).eq('key', key);
  return out({ ok, results });
}

Deno.serve(async (req) => {
  if (!(await allowed(req))) return out({ error: 'not allowed' }, 401);
  const u = new URL(req.url);
  const a = u.searchParams.get('a');
  try {
    if (a === 'job' && req.method === 'GET') return await job(u.searchParams.get('dry') !== '0');
    if (a === 'publish' && req.method === 'POST') return await publish(req);
    return out({ error: 'unknown action' }, 404);
  } catch (e) {
    return out({ error: String((e as Error).message || e).slice(0, 300) }, 500);
  }
});

