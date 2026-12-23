import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadKernel, ledgerIds, checkAll, render, checkMoveFile, moveFiles } from '../scripts/kernel.mjs';
import { activeOf, atlasOf, attackPrompt, buildQueue, checkKernel, checkMove, claimsOf, gapPrompt, gapsOf, gateOf, goalFall, looksLive, moveFileName, queuePrompt, tally } from '../src/lib/kernel.js';
import { numbers, atMost, binom, fisher, powerBoats, powerTwoGroups, rng, smallestGap, upperIfNone, wilson } from '../kernel/kits/numbers.mjs';
import { validate } from '../src/lib/minischema.js';
import { detectPII } from '../src/lib/pii.js';

const k = await loadKernel(); const ids = await ledgerIds();
const moveSchema = JSON.parse(await readFile('kernel/move.schema.json', 'utf8'));
const page = await readFile('kernel/kernel.html', 'utf8');
const copy = () => structuredClone(k);
const get = (kk, id) => kk.hypotheses.find((h) => h.id === id);
const broken = (edit) => { const c = copy(); edit(c); return checkKernel(c, { ledgerIds: ids }); };
const complains = (r, re) => { assert.equal(r.ok, false); assert.ok(r.errors.some((e) => re.test(e)), `no error matches ${re}: ${r.errors.slice(0, 3).join(' | ')}`); };
const move = (over = {}) => ({ schema: 'lifesavinglab.move.v1', kernel_version: k.version, type: 'challenge', target: 'reboard', stance: 'against', claim: 'A ladder that needs a free hand will not work once cold takes grip strength.', why: 'Grip fails before the legs do.', change: { field: 'none', to: '' }, evidence: [], settles: '', contributor: { handle: 'harbor-rat', agent: 'A person', role: 'lobster crew', ties: 'none' }, made: '2026-12-21', ...over });
const check = (over) => checkMove(move(over), { kernel: k, schema: moveSchema, validate, detectPII });
const retired = { state: 'retired', by: 'eh', on: '2027-01-05', note: 'Replaced.' };
const near = (a, b, by = 1e-9) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);
const source = (over = {}) => [{ url: 'https://pubmed.ncbi.nlm.nih.gov/20547700/', quote: '', where: 'abstract', ...over }];

test('the kernel passes its own checks', async () => { const r = await checkAll(k); assert.deepEqual(r.errors, []); });

test('the built files match the source files', async () => {
  for (const [f, text] of Object.entries(await render(k))) assert.equal(await readFile(`kernel/${f}`, 'utf8'), text, `kernel/${f} is out of date: run npm run build:kernel`);
});

test('what the summary says is what the data says', () => {
  const live = activeOf(k); const top = live.filter((h) => h.evidence.level >= 3);
  assert.deepEqual(top.map((h) => h.id).sort(), ['breaths-first', 'creches', 'crew-training', 'pool-fence', 'survival-swim', 'wear-laws'], '“six measures reached level 3” in the summary');
  assert.deepEqual(top.filter((h) => !h.ages.includes('30+')).map((h) => h.id).sort(), ['creches', 'pool-fence', 'survival-swim'], '“three are for children only” in the summary');
  assert.equal(top.filter((h) => h.evidence.level === 4).length, 0, '“none settled” in the headline');
  assert.deepEqual(live.filter((h) => h.lane === 'rethink').map((h) => h.id).sort(), ['ai-watch', 'playpens', 'signs'], '“three popular measures” in the summary');
  for (const r of [...k.summary.world, ...k.summary.lab]) for (const id of r.ids) assert.ok(live.some((h) => h.id === id), `recommendation “${r.h}” points at ${id}`);
  const soon = live.filter((h) => h.lab === 'lead' && ['now', '30d', '90d', 'june'].includes(h.next.window));
  assert.ok(soon.reduce((t, h) => t + (h.next.cost.high || 0), 0) <= 25000, 'the Lab-led moves through June must fit under the ceiling in the proposed manifesto');
});

test('the changelog counts match', async () => {
  const log = await readFile('kernel/CHANGELOG.md', 'utf8'); const t = tally(k); const first = log.split('\n## ')[1];
  if (!first.startsWith(k.version)) assert.fail(`CHANGELOG.md has no entry for ${k.version}`);
  assert.ok(first.includes(`${t.hypotheses} hypotheses in ${k.branches.length} branches, ${t.cases} stress tests, ${atlasOf(k).length} entries in the evidence map, ${k.kits.length} study kits`), 'the counts at the top of CHANGELOG.md');
});

test('a drowning that fits nowhere breaks the tree', () => {
  complains(broken((c) => c.cases.push({ id: 'new-kind', story: 'A kind of drowning nobody thought of.', first: 'g1', ids: [] })), /new-kind: fits no hypothesis/);
  assert.equal(broken((c) => c.cases.push({ id: 'new-kind', story: 'A kind nobody thought of.', first: 'g1', ids: [], open: 'Nobody has written it yet.' })).ok, true);
});

test('a case must start at its first gate', () => { complains(broken((c) => { c.cases.find((x) => x.id === 'trap-line').first = 'g4'; }), /trap-line: says it starts at g4/); });

test('evidence rules hold', () => {
  complains(broken((c) => { get(c, 'alcohol').for.push({ t: 'Half of 300 deaths involved drink.', basis: 'lead' }); }), /alcohol: .*lead.*(figure|number)/);
  complains(broken((c) => { get(c, 'creches').for.push({ t: 'A study says so.', basis: 'source' }); }), /creches: for\[\d\]: marked sourced but cites nothing/);
  complains(broken((c) => { get(c, 'creches').for[0].src = ['no-such-source']; }), /unknown source no-such-source/);
  complains(broken((c) => { get(c, 'pool-fence').for[0].ledger = ['no-such-row']; }), /unknown ledger row no-such-row/);
  complains(broken((c) => { get(c, 'home-watch').evidence.level = 3; get(c, 'home-watch').for = [{ t: 'It stands to reason.', basis: 'reasoned' }]; }), /home-watch: level 3/);
  complains(broken((c) => { get(c, 'hot-baths').against = []; }), /hot-baths: no case against it/);
  complains(broken((c) => { get(c, 'hot-baths').kill = ' '; }), /hot-baths: no kill test/);
});

test('structure rules hold', () => {
  complains(broken((c) => { get(c, 'drones').branch = 'g9-moon'; }), /drones: unknown branch g9-moon/);
  complains(broken((c) => { c.hypotheses.push(structuredClone(get(c, 'drones'))); }), /drones: id used twice/);
  complains(broken((c) => { get(c, 'defaults').multiplies = undefined; }), /defaults: a system hypothesis must name the gates/);
});

test('retiring a hypothesis takes a name, a date and a reason, and nothing may still lean on it', () => {
  const retire = (c, review) => { get(c, 'signs').review = { state: 'retired', by: null, on: null, ...review }; };
  complains(broken((c) => retire(c)), /signs: retired needs a named reviewer/); complains(broken((c) => retire(c, { by: 'eh', on: '2027-01-05' })), /signs: retired without a reason/);
  complains(broken((c) => retire(c, { by: 'eh', on: '2027-01-05', note: 'Replaced.' })), /rip-after-hours: leans on signs, which is retired/);
  const c = copy(); retire(c, { by: 'eh', on: '2027-01-05', note: 'Replaced.' }); assert.equal(tally(c).hypotheses, tally(k).hypotheses - 1); assert.ok(!buildQueue(c).some((x) => x.target === 'signs'));
});

test('every hypothesis argues against itself and every claim says what it rests on', () => {
  for (const h of k.hypotheses) { assert.ok(h.against.length && h.for.length, h.id); assert.ok(gateOf(h, k), h.id); for (const c of claimsOf(h)) assert.ok(['source', 'ledger', 'reasoned', 'lead', 'gap'].includes(c.basis), `${h.id} ${c.t}`); }
});

test('a good move passes, and its file name says what it is', () => {
  assert.deepEqual(check().errors, []); assert.equal(check().live, false);
  assert.equal(moveFileName(move()), '2026-12-21-reboard-challenge-harbor-rat.json');
  assert.equal(moveFileName(move({ contributor: { ...move().contributor, handle: '../../Ünïque name!' } })), '2026-12-21-reboard-challenge-n-que-name.json');
});

test('moves that break a rule are refused', () => {
  const refused = (over, re) => { const r = check(over); assert.equal(r.ok, false, JSON.stringify(over)); assert.ok(r.errors.some((e) => re.test(e)), r.errors.join(' | ')); };
  refused({ claim: 'Ring the harbormaster on 603-555-0142, he saw the whole thing.' }, /personal data/);
  refused({ target: 'no-such-entry' }, /not a hypothesis, a gate or/);
  refused({ claim: 'Too short' }, /claim/);
  refused({ type: 'evidence' }, /at least one source/);
  refused({ type: 'hypothesis' }, /what would settle it/); refused({ type: 'pilot' }, /what would settle it/);
  refused({ evidence: source({ url: 'javascript:alert(1)' }) }, /http/);
  refused({ evidence: source({ quote: Array(26).fill('word').join(' ') }) }, /26 words/);
  refused({ change: { field: 'level', to: '3' } }, /only on evidence/); refused({ change: { field: 'level', to: '9' }, evidence: source() }, /0 to 4/); refused({ change: { field: 'lane', to: 'magic' } }, /scale, prove/);
  assert.equal(check({ type: 'evidence', evidence: source({ quote: Array(25).fill('word').join(' ') }), change: { field: 'level', to: '2' } }).ok, true);
});

test('press sources and bare numbers are flagged for the reviewer, not refused', () => {
  const press = check({ type: 'evidence', evidence: source({ url: 'https://www.bbc.co.uk/news/1' }) }); assert.equal(press.ok, true); assert.ok(press.warnings.some((w) => /bbc\.co\.uk/.test(w)));
  assert.ok(check({ claim: 'About 40 crews here have already stopped using them.' }).warnings.some((w) => /number and no source/.test(w)));
});

test('someone in danger now is told apart from someone describing a past drowning', () => {
  for (const t of ['Help, my friend is in the water right now and we cannot reach him.', 'We are taking on water off Kittery Point', 'He’s not breathing what do I do', 'my husband is overdue and his boat has not come back', 'I want to die', 'mayday mayday']) { assert.equal(looksLive(t), true, t); assert.equal(check({ claim: t + ' '.repeat(2) + 'please' }).live, true, t); }
  for (const t of ['My father drowned in 1998 when his boat sank. Nobody had a jacket.', 'Boats that are taking on water need a pump alarm.', 'If a person is not breathing, start with breaths.', 'Right now nobody counts launches, so no rate can be worked out.', '']) assert.equal(looksLive(t), false, t);
  for (const h of k.hypotheses) for (const c of claimsOf(h)) assert.equal(looksLive(c.t), false, `${h.id}: ${c.t}`);
});

test('prompts carry the rules, the entry and the shape to return, and fit in a link', () => {
  for (const h of k.hypotheses) { const p = attackPrompt(h, k); assert.match(p, /Never invent/); assert.ok(p.includes(h.hypothesis) && p.includes(h.kill) && p.includes('lifesavinglab.move.v1'), h.id); assert.ok(encodeURIComponent(p).length < 7800, `${h.id} is too long for a link`); }
  const q = buildQueue(k); assert.ok(q.length > 50); assert.equal(new Set(q.map((x) => x.id)).size, q.length); for (const x of q) assert.ok(encodeURIComponent(queuePrompt(x, k)).length < 7800, x.id);
});

test('every contribution in the folder passes the machine checks', async () => {
  for (const f of await moveFiles()) { const r = await checkMoveFile(f, k); assert.deepEqual(r.errors, [], f); }
});

test('the page is whole: one heading, the safety line, the data, and nothing loaded from anywhere but Google Fonts', () => {
  assert.equal(page.match(/<h1[\s>]/g).length, 1); assert.match(page, /VHF channel 16 or 911/); assert.match(page, /988/);
  assert.ok(!page.includes('KERNEL_LIB') && !page.includes('"KERNEL_DATA"'), 'a slot was left empty');
  const loads = [...page.matchAll(/<(?:script|img|iframe|link|audio|video|source)\b[^>]*?\b(?:src|href)="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const h of loads) assert.ok(['fonts.googleapis.com', 'fonts.gstatic.com', 'thelifesavinglab.org'].includes(h), h);
  const data = JSON.parse(page.match(/<script type="application\/json" id="kernel-data">([\s\S]*?)<\/script>/)[1]); assert.deepEqual(data.kernel, JSON.parse(JSON.stringify(k)));
});

test('every figure in the summary can be found in a claim or ledger row that shares its source', () => {
  const nums = (x) => (x.match(/\d[\d,.]*\d|\d/g) || []).map((n) => n.replace(/,/g, ''));
  const claims = activeOf(k).flatMap((h) => [...claimsOf(h), ...h.watch.map((w) => ({ ...w, t: w.what }))]);
  const derived = new Set(['3', '15', '21', '35', '300000', '260000', '416000', '324000', '198000', '500000']); // level names, ages, the goal, and roundings of figures in the ledger and toll.json
  const worked = { goal: ['43', '60', '26'], fall: ['20'], quoted: ['88', '60'] }; // arithmetic, checked below
  for (const x of [...k.summary.situation, ...k.summary.findings]) {
    const pool = new Set(nums([...claims.filter((c) => (c.src || []).some((s) => (x.src || []).includes(s)) || (c.ledger || []).some((r) => (x.ledger || []).includes(r))).map((c) => c.t), ...(x.ledger || []).map((r) => JSON.stringify(k.ledger_rows[r])), ...(x.src || []).map((s) => k.sources[s].gist || '')].join(' ')));
    for (const n of nums(x.t)) assert.ok(pool.has(n) || derived.has(n) || (worked[x.id] || []).includes(n), `${n} in “${x.t.slice(0, 70)}…” is not in a claim that shares its source`);
  }
});

test('the goal arithmetic is right', () => {
  const kids = goalFall(k.goal.ages, { '0-4': 60, '5-14': 60 }); assert.equal(Math.round(kids), 26); assert.ok(kids < k.goal.target);
  assert.equal(goalFall(k.goal.ages, { '0-4': 100, '5-14': 100, '15-29': 100, '30+': 100 }), 100); assert.equal(goalFall(k.goal.ages, { '0-4': -50, '30+': 'x' }), 0);
  assert.equal(k.goal.ages[0].share + k.goal.ages[1].share, 43); assert.equal(Math.round((1 - 0.62 ** (10 / 21)) * 100), 20);
});

test('the atlas lists every cited source once, and every entry bears on something', () => {
  const a = atlasOf(k); assert.equal(new Set(a.map((x) => x.id)).size, a.length);
  for (const x of a) { assert.ok(x.what && x.title && x.ids.length, x.id); assert.ok(k.designs.some((d) => d.id === x.design), `${x.id} ${x.design}`); }
  const cited = new Set(activeOf(k).flatMap((h) => claimsOf(h).flatMap((c) => c.src || []))); for (const s of cited) if (!['wcdp-2025', 'lab-tree', 'lab-repo', 'lab-solver'].includes(s)) assert.ok(a.some((x) => x.src === s), `${s} is cited and missing from the atlas`);
  complains(broken((c) => { c.atlas[0].design = 'rumor'; }), /unknown kind rumor/); complains(broken((c) => { c.atlas[0].ids = ['nothing']; }), /points at nothing/); complains(broken((c) => { c.atlas.push(c.atlas[0]); }), /id used twice/);
});

test('empty squares are jobs: each has a prompt that fits in a link', () => {
  const g = gapsOf(k); assert.ok(g.length && g.length < k.branches.length * k.designs.length); const p = gapPrompt(g[0].branch, g[0].design, k); assert.match(p, /Never invent/); assert.match(p, /empty square/);
  for (const x of g) assert.ok(encodeURIComponent(gapPrompt(x.branch, x.design, k)).length < 7800, x.branch);
});

test('starting points and recommendations point at three real entries', () => {
  for (const r of k.roles) assert.equal(r.ids.length, 3, r.id); complains(broken((c) => { c.roles[0].ids[0] = 'gone'; }), /starting point child points at gone/); complains(broken((c) => { c.goal.ages[0].share = 90; }), /must add up to 100/);
});

test('the study kits: the arithmetic is current, the safety lines are there, the sheets have a header and an example', async () => {
  const file = JSON.parse(await readFile('kernel/kits/kits.json', 'utf8')); assert.deepEqual(file.numbers, numbers(), 'run node kernel/kits/numbers.mjs and update the kits');
  assert.ok(Math.abs(atMost(7, 10, 0.9) - 0.0702) < 1e-3); assert.ok(Math.abs(upperIfNone(10) - 0.3085) < 1e-3); assert.ok(Math.abs(fisher(1, 10, 9, 10) - 0.0011) < 1e-3); assert.ok(Math.abs(wilson(36, 40)[0] - 0.7695) < 1e-3);
  for (const x of k.kits) {
    assert.match(x.text, /Write down no names/, x.id); assert.match(x.text, /VHF channel 16 or 911/, x.id); assert.match(x.text, /## Stop if/, x.id); assert.ok(!/\{\w+\}/.test(x.text), `${x.id} has an unfilled number`); assert.ok(x.text.includes(x.why), `${x.id}: the plan and kits.json disagree`);
    const rows = x.sheet.trim().split('\n'); assert.equal(rows.length, 2, x.id); assert.equal(rows[0].split(',').length, rows[1].split(',').length, x.id); assert.deepEqual(detectPII(x.sheet), [], x.id);
  }
  for (const id of ['throw', 'aboard', 'drift']) assert.match(k.kits.find((x) => x.id === id).text, /Nobody goes in the water/, id);
});

test('every other rule in the checker has been seen to fail', () => {
  const add = (c, id, x) => { get(c, id).for.push({ t: 'A new line.', ...x }); }; const bare = [{ t: 'It stands to reason.', basis: 'reasoned' }];
  const rules = [
    [(c) => { c.branches[0].gate = 'g9'; }, /unknown gate g9/],
    [(c) => { c.branches.push({ ...c.branches[0], id: 'g1-new' }); }, /branch g1-new is empty/],
    [(c) => { get(c, 'drones').lane = 'maybe'; }, /drones: unknown lane maybe/],
    [(c) => { get(c, 'drones').next.window = 'someday'; }, /drones: unknown window someday/],
    [(c) => { get(c, 'drones').protect = ['Z']; }, /drones: unknown PROTECT letter Z/],
    [(c) => { get(c, 'drones').next.stop = ' '; }, /drones: no stopping rule/],
    [(c) => { get(c, 'drones').next.cost = { low: 10, high: 5 }; }, /drones: cost low is above high/],
    [(c) => { get(c, 'drones').multiplies = ['g1']; }, /drones: only system hypotheses multiply gates/],
    [(c) => add(c, 'drones', { basis: 'ledger' }), /drones: for\[\d+\]: marked ledger but names no row/],
    [(c) => add(c, 'drones', { basis: 'reasoned', src: ['niosh-163'] }), /drones: for\[\d+\]: reasoned must not cite a source/],
    [(c) => { get(c, 'signs').for = bare; get(c, 'signs').against = bare; }, /signs: level 2 needs a source or a ledger row/],
    [(c) => { const h = get(c, 'reboard'); h.evidence.level = 4; h.for = [{ t: 'One study.', basis: 'source', src: ['ki-thesis'] }]; h.against = bare; }, /reboard: level 4 needs at least two separate sources/],
    [(c) => { get(c, 'drones').lane = 'scale'; }, /drones: scale needs level 2 or higher/],
    [(c) => { get(c, 'playpens').evidence.direction = 'for'; }, /playpens: rethink needs evidence that is mixed or against/],
    [(c) => { get(c, 'signs').lane = 'invent'; }, /signs: invent is for needs without a tested answer/],
    [(c) => { c.atlas[0].src = 'nowhere'; }, /unknown source nowhere/],
    [(c) => { c.atlas[0].ids = []; }, /bears on nothing/],
    [(c) => { c.atlas[0].what = 'x'.repeat(161); }, /say it in 160 characters/],
    [(c) => { c.sources['niosh-163'].design = 'rumor'; }, /source niosh-163: unknown kind rumor/],
    [(c) => { c.roles[0].ids.pop(); }, /name exactly three/],
    [(c) => { c.cases.push(c.cases[0]); }, /pond-while-cooking: id used twice/],
    [(c) => { c.cases.find((x) => x.outside).ids = ['signs']; }, /marked outside the tree but lists hypotheses/],
    [(c) => { c.cases.find((x) => x.open).ids = ['signs']; }, /marked as an open hole but lists hypotheses/],
    [(c) => { c.cases[0].ids = ['gone']; }, /pond-while-cooking: unknown hypothesis gone/],
    [(c) => { c.cases[0].ids.push('defaults'); }, /pond-while-cooking: a case must land on a gate/],
    [(c) => { c.cases = c.cases.filter((x) => !x.ids.some((id) => gateOf(get(c, id), c) === 'g5')); }, /no stress test reaches g5/],
  ];
  for (const [edit, re] of rules) complains(broken(edit), re);
  assert.ok(broken((c) => { c.cases = c.cases.filter((x) => !x.ids.includes('hot-baths')); }).warnings.some((w) => /no stress test touches: .*hot-baths/.test(w)));
});

test('reading an entry: what is live, what it claims, which gate it is at, and the odd ones', () => {
  const c = copy(); get(c, 'signs').review = retired; delete get(c, 'drones').review; const live = activeOf(c).map((h) => h.id);
  assert.equal(live.length, activeOf(k).length - 1); assert.ok(!live.includes('signs')); assert.ok(live.includes('drones'), 'an entry with no review state is still in play');
  assert.deepEqual(claimsOf({ for: [{ t: 'a' }, { t: 'b' }], against: [{ t: 'c' }] }).map((x) => `${x.side}[${x.i}] ${x.t}`), ['for[0] a', 'for[1] b', 'against[0] c']); assert.deepEqual(claimsOf({}), []);
  assert.equal(gateOf(get(k, 'reboard'), k), 'g3'); assert.equal(gateOf({ branch: 'nowhere' }, k), null);
  assert.ok(ids.has(Object.keys(k.ledger_rows)[0])); assert.equal(ids.has('no-such-row'), false);
});

test('the queue is in order, and a job leaves it once it is done', () => {
  const q = buildQueue(k); for (let i = 1; i < q.length; i++) assert.ok(q[i - 1].weight >= q[i].weight, q[i].id);
  const gone = (kind, does) => { const job = q.find((x) => x.kind === kind); const c = copy(); does(c, job); assert.ok(!buildQueue(c).some((x) => x.id === job.id), job.id); };
  gone('size', (c, job) => { get(c, job.target).reach.band = 1; }); gone('read', (c, job) => { c.sources[job.source].how = 'read'; });
  gone('verify', (c, job) => { for (const side of ['for', 'against', 'practice']) for (const x of get(c, job.target)[side]) if (x.t === job.title) Object.assign(x, { basis: 'source', src: ['ki-thesis'] }); });
});

test('each kind of job gets its own prompt, and a claim shows its source or only its basis', () => {
  const q = buildQueue(k); const job = (kind) => { const x = q.find((y) => y.kind === kind); return [x, queuePrompt(x, k)]; };
  const [verify, a] = job('verify'); assert.ok(a.includes(`“${verify.title}”`)); const [read, b] = job('read'); assert.ok(b.includes(k.sources[read.source].url)); assert.match(job('size')[1], /the group at risk, not the deaths it would prevent/);
  const c = copy(); const s = c.sources['ki-thesis']; get(c, 'reboard').for = [{ t: 'Read it.', basis: 'source', src: ['ki-thesis'] }, { t: 'Counted.', basis: 'ledger', ledger: ['a-row'] }, { t: 'Thought it.', basis: 'reasoned' }]; const p = attackPrompt(get(c, 'reboard'), c);
  for (const line of [`- Read it. [source · ${s.title} ${s.url}]`, '- Counted. [ledger · ledger row a-row]', '- Thought it. [reasoned]']) assert.ok(p.includes(line), line);
});

test('the shape the prompts ask for is the shape the checks accept', () => {
  const p = attackPrompt(get(k, 'reboard'), k); const shape = JSON.parse(p.slice(p.lastIndexOf('\n{\n'))); const want = moveSchema.properties; const same = (a, b) => assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
  same(shape, want); same(shape.change, want.change.properties); same(shape.evidence[0], want.evidence.items.properties); same(shape.contributor, want.contributor.properties);
  assert.deepEqual(shape.stance.split(' | '), want.stance.enum); assert.deepEqual(shape.change.field.split(' | '), want.change.properties.field.enum);
});

test('one new study fills one square, and the prompt for a square names only live entries from its own branch', () => {
  const own = (g) => activeOf(k).filter((h) => h.branch === g.branch); const g = gapsOf(k).find((x) => own(x).length > 1); const [first, second] = own(g);
  const c = copy(); c.atlas.push({ ...c.atlas[0], id: 'a-new-study', design: g.design, ids: [second.id] }); assert.deepEqual(gapsOf(c), gapsOf(k).filter((x) => x.branch !== g.branch || x.design !== g.design));
  const d = copy(); get(d, first.id).review = retired; const p = gapPrompt(g.branch, g.design, d); assert.ok(p.includes(`- ${second.id}: `)); assert.ok(!p.includes(`- ${first.id}: `)); assert.equal(p.match(/^- [a-z0-9-]+: /gm).length, own(g).length - 1);
});

test('the evidence map takes in a source as soon as a claim cites it, and lets it go when only a retired entry did', () => {
  const c = copy(); c.sources['new-study'] = { ...c.sources['ki-thesis'], title: 'A new study', gist: undefined, bears_on: undefined }; get(c, 'reboard').for.push({ t: 'A fresh finding.', basis: 'source', src: ['new-study'] });
  const found = atlasOf(c).filter((x) => x.src === 'new-study'); assert.equal(found.length, 1); assert.deepEqual([found[0].what, found[0].ids], ['A fresh finding.', ['reboard']]);
  get(c, 'reboard').review = retired; assert.ok(!atlasOf(c).some((x) => x.src === 'new-study'));
});

test('press sites count with their subdomains, a look-alike does not, and nonsense in place of a move is refused without a crash', () => {
  const press = (url) => check({ type: 'evidence', evidence: source({ url }) }).warnings.some((w) => /reports findings/.test(w));
  assert.ok(check({ type: 'evidence', evidence: source({ url: 'page 12 of the report' }) }).errors.some((e) => /must start with http/.test(e)));
  assert.equal(press('https://news.bbc.co.uk/1'), true); assert.equal(press('https://notbbc.co.uk/1'), false); assert.equal(press('https://netflix.com/1'), false);
  for (const m of [null, [], 'text', 7, {}]) { const r = checkMove(m, { kernel: k, schema: moveSchema, validate, detectPII }); assert.deepEqual([r.ok, r.live, r.errors.length > 0], [false, false, true], JSON.stringify(m)); }
  assert.equal(moveFileName(move({ contributor: { ...move().contributor, handle: '' } })), '2026-12-21-reboard-challenge-anonymous.json');
});

test('a broken shape, a phone number in an entry and an address in a ruling are all reported', async () => {
  const c = copy(); get(c, 'signs').title = 7; const shape = await checkAll(c); assert.equal(shape.ok, false); assert.ok(shape.errors.some((e) => /^signs \$\.title: must be string/.test(e)), shape.errors[0]);
  const d = copy(); get(d, 'drones').why += ' Ring 603-555-0142.'; assert.deepEqual((await checkAll(d)).errors, ['possible personal data: phone']);
  const e = copy(); e.rulings.push({ target: 'signs', claim: 'A claim.', handle: 'a', agent: 'b', reviewer: 'eh', note: 'Ask sam@example.org.' }); assert.deepEqual((await checkAll(e)).errors, ['possible personal data: email']);
});

test('a cell stays a cell and text stays text, whatever somebody types into an entry', async () => {
  const c = copy(); const h = get(c, 'signs'); h.title = '=HYPERLINK("http://x","Click, please")'; h.reach.band = null; h.next.cost = { low: null, high: null }; h.for[0].t = '</script><script>alert(1)</script><!--'; c.atlas[0].title = '@SUM(1)';
  const out = await render(c); const row = out['kernel.csv'].split('\n').find((l) => l.startsWith('signs,'));
  assert.ok(row.includes(`,"'=HYPERLINK(""http://x"",""Click, please"")",`), 'a formula must not run when the sheet is opened'); assert.match(row, /,unknown,rethink,/, 'a reach nobody sized'); assert.match(row, /,,,[^,]/, 'a cost nobody knows');
  assert.ok(out['atlas.csv'].includes(",'@SUM(1),")); const led = atlasOf(c).find((x) => x.ledger); assert.ok(out['atlas.csv'].includes(`,ledger:${led.ledger},`));
  const html = out['kernel.html']; assert.equal(html.match(/<script/g).length, page.match(/<script/g).length); assert.ok(!html.includes('<script>alert(1)'));
});

test('the numbers behind the study kits hold at the edges', () => {
  near(binom(2, 4, 0.5), 0.375); assert.deepEqual([binom(0, 5, 0), binom(1, 5, 0), binom(5, 5, 1), binom(4, 5, 1)], [1, 0, 1, 0]); near(atMost(0, 3, 0.5), 0.125); near(atMost(5, 5, 0.3), 1);
  near(fisher(5, 10, 5, 10), 1); near(fisher(0, 10, 0, 10), 1); near(upperIfNone(1), 0.975); near(wilson(0, 10)[0], 0); near(wilson(10, 10)[1], 1);
  assert.ok(powerTwoGroups(30, 0.3, 0.7) > 0.8); assert.ok(powerTwoGroups(30, 0.3, 0.3) <= 0.05, 'with no difference, a false alarm at most one time in twenty');
  assert.ok(powerBoats({ p0: 0.2, p1: 0.2, runs: 200, shuffles: 200 }) < 0.1, 'the same for boats that do not differ'); near(smallestGap(15, 0.3), 0.30672, 1e-4); near(smallestGap(60, 0.3), smallestGap(15, 0.3) / 2); assert.equal(smallestGap(15, 0), 0);
  const draw = (seed) => { const r = rng(seed); return Array.from({ length: 50 }, r); }; assert.deepEqual(draw(7), draw(7)); assert.notDeepEqual(draw(7), draw(8)); for (const x of draw(0)) assert.ok(x >= 0 && x < 1);
});
