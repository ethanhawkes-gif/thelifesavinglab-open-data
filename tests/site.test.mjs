import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { items, render } from '../site/innovation.mjs';
import { designFiles } from '../site/cinematic.mjs';
import * as agents from '../site/agents.mjs';
import * as site from '../site/worker.mjs';
const { default: worker, serveMap } = site; const MAP_ORIGIN = 'https://drowning-watch.vercel.app';

// The site mirrors a few checks in plain browser scripts (it loads no modules). These tests keep the mirrors honest.
const pii = await readFile('src/lib/pii.js', 'utf8');
const lend = await readFile('site/src/lend.js', 'utf8');
const register = await readFile('site/src/register.js', 'utf8');
const bundles = await readFile('src/lib/bundles.js', 'utf8');
const mini = await readFile('src/lib/minischema.js', 'utf8');

const literal = (name) => { const m = pii.match(new RegExp(`\\['${name}', (/.*?/[a-z]*)\\],`)); assert.ok(m, `pattern ${name} not found in pii.js`); return m[1]; };

test('the site carries the same personal-data patterns as the library', () => {
  for (const name of ['email', 'phone', 'phone_intl', 'us_ssn', 'street_address', 'named_person_marker']) {
    const lit = literal(name);
    assert.ok(lend.includes(lit), `lend.js lacks the ${name} pattern ${lit}`);
    if (!['credential'].includes(name)) assert.ok(register.includes(lit), `register.js lacks the ${name} pattern ${lit}`);
  }
});

test('the site carries the same bundle rules as the library', () => {
  for (const snippet of [
    'MAX_QUOTE_WORDS = 25',
    "'bbc.co.uk', 'bbc.com', 'cnn.com', 'reuters.com', 'apnews.com'",
    "status \"done\" with no rows and no corrections",
    "status \"not-found\" without a list of what was tried",
    'which reports figures rather than producing them',
  ]) {
    assert.ok(bundles.includes(snippet), `bundles.js lacks: ${snippet}`);
    assert.ok(lend.includes(snippet), `lend.js lacks: ${snippet}`);
  }
  for (const snippet of ["JSON.stringify(schema.const)", "unexpected field", "additionalProperties === false", "maxItems", "pattern"]) {
    assert.ok(lend.includes(snippet), `lend.js validator lacks: ${snippet}`);
    assert.ok(mini.includes(snippet), `minischema.js lacks: ${snippet}`);
  }
});

test('the public pages live in this repository, link to the map and the kernel, and disclose the visit tracker', async () => {
  const files = await designFiles(); for (const f of ['index.html', 'evidence.html', 'solver.html', 'youth-lab.html', 'wisdom.html', 'about.html', 'support.html', 'atlas-cinematic.css']) assert.ok(files.includes(f), f);
  for (const f of ['index.html', 'evidence.html']) { const h = await readFile(`site/design/${f}`, 'utf8'); assert.match(h, /href="map\/"/); assert.match(h, /href="kernel\.html"/); }
  assert.match(await readFile('site/design/index.html', 'utf8'), /This site records visits/); assert.match(await readFile('kernel/kernel.html', 'utf8'), /This site records visits/);
});

test('a deploy never claims the domain: the Worker in front owns it and adds the tracker', async () => {
  const t = (await readFile('site/wrangler.toml', 'utf8')).split('\n').filter((l) => !l.startsWith('#')).join('\n'); assert.doesNotMatch(t, /routes|custom_domain|pattern/); assert.match(t, /name = "thelifesavinglab-proxy"/);
});

test('the map route serves the map repository, passes no visitor data, and fails politely', async () => {
  const seen = []; const get = async (u, o) => { seen.push([u, o]); return new Response('ok', { headers: { 'content-type': 'text/html', 'set-cookie': 'a=1' } }); };
  const req = (p, o = {}) => new Request('https://thelifesavinglab.org' + p, o);
  const r = await serveMap(req('/map/api/who?x=1', { headers: { cookie: 's=1', 'user-agent': 'me', 'cf-connecting-ip': '1.2.3.4' } }), get);
  assert.equal(seen[0][0], MAP_ORIGIN + '/api/who?x=1'); assert.deepEqual(Object.keys(seen[0][1].headers), ['accept']); assert.equal(r.headers.get('set-cookie'), null);
  assert.equal((await serveMap(req('/map'), get)).status, 301); assert.equal((await serveMap(req('/map/', { method: 'POST' }), get)).status, 405);
  const bad = await serveMap(req('/map/'), async () => { throw new Error('down'); }); assert.equal(bad.status, 502); assert.match(await bad.text(), /VHF channel 16 or 911/);
  await serveMap(req('/map//evil.example/x'), get); assert.equal(new URL(seen.at(-1)[0]).host, new URL(MAP_ORIGIN).host);
  let asset = 0; await worker.fetch(req('/mapping.html'), { ASSETS: { fetch: async () => { asset++; return new Response('x'); } } }); assert.equal(asset, 1);
});

test('the site build publishes the kernel page with its data, and the agents\u2019 index points at both', async () => {
  const build = await readFile('site/build.mjs', 'utf8'); const llms = await readFile('site/src/llms.txt', 'utf8');
  for (const f of ['kernel.html', 'kernel.json']) { assert.ok(build.includes(`['kernel/${f}', '${f}']`), `build.mjs does not copy ${f}`); assert.ok(llms.includes(`/${f} `), `llms.txt does not name ${f}`); }
});

test('the Worker exports only functions besides its handler: Cloudflare refuses to start one that exports anything else', () => {
  for (const [name, v] of Object.entries(site)) if (name !== 'default') assert.equal(typeof v, 'function', `${name} must not be exported`);
});

test('the map, the hypothesis tree and the innovation scan are in the top navigation of every public page', async () => {
  const nav = (h) => h.match(/<nav class="primary-nav"[\s\S]*?<\/nav>/)[0];
  for (const f of (await designFiles()).filter((n) => /^[^/]+\.html$/.test(n))) { const h = nav(await readFile(`site/design/${f}`, 'utf8')); for (const u of ['map/', 'kernel.html#tree', 'innovation.html']) assert.ok(h.includes(`href="${u}"`), `${f} lacks ${u}`); }
  const k = await readFile('kernel/kernel.html', 'utf8'); for (const u of ['/map/', '#tree', '/innovation.html']) assert.ok(k.includes(`href="${u}"`), `kernel lacks ${u}`);
});

test('the innovation scan shows every watch item once and says which ones have no source', async () => {
  const k = JSON.parse(await readFile('kernel/kernel.json', 'utf8')), all = items(k), h = render(k, await readFile('site/design/about.html', 'utf8'));
  assert.ok(all.length > 50); assert.equal(h.split('class="scan-card"').length - 1, all.length);
  assert.equal(h.split('data-src="1"').length - 1, all.filter((w) => w.basis === 'source').length); assert.equal(h.split('Unchecked lead').length - 1, all.filter((w) => w.basis === 'lead').length);
  assert.match(h, /no rescue professional has reviewed it/); assert.equal(h.split('aria-current="page"').length - 1, 1);
});

test('search engines may list every public page (Ethan, Dec 23 2026), and each names its own address', async () => {
  for (const f of (await designFiles()).filter((n) => /^[^/]+\.html$/.test(n))) { const h = await readFile(`site/design/${f}`, 'utf8'); assert.doesNotMatch(h, /noindex/, f); assert.ok(h.includes(`<link rel="canonical" href="https://thelifesavinglab.org/${f === 'index.html' ? '' : f}">`), f); }
  const k = JSON.parse(await readFile('kernel/kernel.json', 'utf8')), i = render(k, await readFile('site/design/about.html', 'utf8')); assert.match(i, /canonical" href="https:\/\/thelifesavinglab\.org\/innovation\.html"/); assert.match(i, /no rescue professional has reviewed it/);
});

test('the agents\u2019 front door is built from the data, publishes each schema at its own $id, and claims nothing that is not live', async () => {
  const d = await agents.load('.'), m = agents.manifest(d), h = agents.render(d, await readFile('site/design/about.html', 'utf8'));
  for (const [from, to] of agents.SCHEMAS) assert.equal(JSON.parse(await readFile(from, 'utf8')).$id, `https://thelifesavinglab.org/${to}`, `${from} $id`);
  assert.ok(m.files.find((f) => f.path === '/data/ledger.json').what.includes(String(d.ledger.rows.length)));
  assert.ok(m.not_live.some((x) => x.thing.includes('/v1/bundles'))); assert.match(m.starter_prompt, /VHF channel 16/);
  assert.match(h, /Not an emergency service/); assert.match(h, /canonical" href="https:\/\/thelifesavinglab\.org\/agents\.html"/); assert.equal(h.split('aria-current="page"').length - 1, 0); assert.doesNotMatch(h, /undefined|NaN/);
  const llms = await readFile('site/src/llms.txt', 'utf8'); assert.match(llms, /\/agents\.json/); assert.doesNotMatch(llms, /#lend|staging candidate/);
});
