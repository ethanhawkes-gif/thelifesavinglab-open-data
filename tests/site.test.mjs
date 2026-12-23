import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sinceRelease } from '../site/cinematic.mjs';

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

test('the later changes to the live site are applied to the approved files, and nothing else is touched', async () => {
  const old = '<h2>Train young leaders. Share the evidence. Support crews at sea.</h2>'; const mobile = await readFile('site/cinematic-mobile.css', 'utf8');
  assert.equal(sinceRelease('index.html', Buffer.from(`<main>${old}</main>`)).toString(), '<main><h2>We teach young people to lead and help people stay safe at sea.</h2></main>');
  assert.equal(sinceRelease('atlas-cinematic.css', Buffer.from('a{}\n')).toString(), 'a{}\n' + mobile);
  const photo = Buffer.from([0xff, 0xd8, 0x00]); assert.equal(sinceRelease('assets/hero-poster.jpg', photo), photo);
  assert.throws(() => sinceRelease('index.html', Buffer.from('<main></main>')), /must appear once, not 0/); assert.throws(() => sinceRelease('index.html', Buffer.from(old + old)), /must appear once, not 2/);
});

test('the site build publishes the kernel page with its data, and the agents\u2019 index points at both', async () => {
  const build = await readFile('site/build.mjs', 'utf8'); const llms = await readFile('site/src/llms.txt', 'utf8');
  for (const f of ['kernel.html', 'kernel.json']) { assert.ok(build.includes(`['kernel/${f}', '${f}']`), `build.mjs does not copy ${f}`); assert.ok(llms.includes(`/${f} `), `llms.txt does not name ${f}`); }
});
