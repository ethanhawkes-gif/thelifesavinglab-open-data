#!/usr/bin/env node
// The Drowning Prevention Kernel: build it, check it, find work in it, and rule on what people send back.
//
//   node scripts/kernel.mjs build                      # kernel/ sources -> kernel.json, kernel.csv, atlas.csv, kernel.html
//   node scripts/kernel.mjs check                      # references, evidence rules, stress tests, and that the build is current
//   node scripts/kernel.mjs queue [--kind verify|read|size] [--top 20]
//   node scripts/kernel.mjs prompt <hypothesis-id | queue-id | branch:kind>   # a prompt pack to paste into any assistant
//   node scripts/kernel.mjs gaps                       # empty squares in the evidence map, as branch:kind
//   node scripts/kernel.mjs check-move <move.json>     # machine checks on one contribution
//   node scripts/kernel.mjs check-moves                # every file in contributions/kernel/ (the tests run this)
//   node scripts/kernel.mjs rule <move.json> --reviewer <handle> --decision accepted|declined|needs-work --note "why"
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from '../src/lib/minischema.js';
import { detectPII } from '../src/lib/pii.js';
import { canonicalJSON, sha256Hex } from '../src/lib/hash.js';
import { MOVE_TYPES, checkKernel, checkMove, buildQueue, attackPrompt, queuePrompt, tally, claimsOf, gateOf, atlasOf, gapsOf, gapPrompt } from '../src/lib/kernel.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'kernel');
const readJSON = async (p) => JSON.parse(await readFile(p, 'utf8'));
const pretty = (o) => JSON.stringify(o, null, 1) + '\n';

/** Puts the parts together in reading order: gates, then branches, then each branch's own order. */
export async function loadKernel() {
  const meta = await readJSON(path.join(DIR, 'kernel.meta.json'));
  const files = (await readdir(path.join(DIR, 'hypotheses'))).filter((f) => f.endsWith('.json')).sort();
  const hypotheses = [];
  for (const f of files) {
    const h = await readJSON(path.join(DIR, 'hypotheses', f));
    if (h.id !== f.replace(/\.json$/, '')) throw new Error(`${f}: the file name must match the id "${h.id}"`);
    hypotheses.push(h);
  }
  const rank = Object.fromEntries(meta.branches.map((b, i) => [b.id, i]));
  hypotheses.sort((a, b) => (rank[a.branch] ?? 99) - (rank[b.branch] ?? 99) || a.order - b.order || a.id.localeCompare(b.id));
  const rulings = await readJSON(path.join(DIR, 'rulings.json'));
  // The ledger rows the kernel leans on travel with it, so a reader can see the figure, its source and its grade in one place.
  const used = new Set(); const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (Array.isArray(v.ledger)) v.ledger.forEach((r) => used.add(r)); Object.values(v).forEach(walk); } }; walk([hypotheses, meta]);
  const rows = (await readJSON(path.join(ROOT, 'estimates', 'ledger.json'))).rows.filter((r) => used.has(r.id));
  const ledger_rows = Object.fromEntries(rows.map((r) => [r.id, { figure: r.figure, source: r.source, url: r.url, grade: r.grade, do_not_add_to: r.do_not_add_to }]));
  const kitFile = await readJSON(path.join(DIR, 'kits', 'kits.json'));
  const kits = await Promise.all(kitFile.kits.map(async (x) => ({ ...x, text: await readFile(path.join(DIR, 'kits', `${x.id}.md`), 'utf8'), sheet: await readFile(path.join(DIR, 'kits', `${x.id}.csv`), 'utf8') })));
  return { ...meta, sources: await readJSON(path.join(DIR, 'sources.json')), ledger_rows, atlas: await readJSON(path.join(DIR, 'atlas.json')), kits, cases: await readJSON(path.join(DIR, 'cases.json')), hypotheses, rulings: rulings.rulings };
}
export async function ledgerIds() { return new Set((await readJSON(path.join(ROOT, 'estimates', 'ledger.json'))).rows.map((r) => r.id)); }

/** Schema problems in the hypothesis files, then the kernel's own rules. */
export async function checkAll(k) {
  const schema = await readJSON(path.join(DIR, 'hypothesis.schema.json'));
  const shape = k.hypotheses.flatMap((h) => validate(schema, h).map((p) => `${h.id} ${p.path}: ${p.message}`));
  const pii = detectPII([k.hypotheses.map((h) => [h.hypothesis, h.why, h.kill, h.next, claimsOf(h).map((c) => c.t)]), k.rulings.map((r) => [r.target, r.claim, r.handle, r.agent, r.reviewer, r.note])]);
  const r = checkKernel(k, { ledgerIds: await ledgerIds() });
  return { ok: !shape.length && !pii.length && r.ok, errors: [...shape, ...(pii.length ? [`possible personal data: ${pii.join(', ')}`] : []), ...r.errors], warnings: r.warnings };
}

const q = (v) => { let s = String(v ?? ''); if (/^[=+\-@|\t]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows) => rows.map((r) => r.map(q).join(',')).join('\n') + '\n';
/** The atlas as a sheet, one source or abstract per row. */
function atlasCSV(k) {
  return csv([['id', 'kind', 'title', 'place', 'size', 'what_it_found', 'hypotheses', 'source', 'where', 'url', 'opened'],
    ...atlasOf(k).map((a) => { const s = k.sources[a.src] || {}; const r = k.ledger_rows[a.ledger] || {}; return [a.id, a.design, a.title, a.place, a.size, a.what, a.ids.join(' '), a.src || `ledger:${a.ledger}`, a.at || '', s.url || r.url || '', a.ledger ? 'ledger' : s.how]; })]);
}
function toCSV(k) {
  const head = ['id', 'gate', 'branch', 'title', 'hypothesis', 'evidence_level', 'direction', 'reach_band', 'lane', 'lab_role', 'ages', 'protect', 'for', 'against', 'would_prove_it_wrong', 'next_step', 'who', 'when', 'cost_low_usd', 'cost_high_usd', 'stop_if', 'review'];
  const rows = k.hypotheses.map((h) => [h.id, k.gates.find((g) => g.id === gateOf(h, k)).name, k.branches.find((b) => b.id === h.branch).name, h.title, h.hypothesis, h.evidence.level, h.evidence.direction, h.reach.band ?? 'unknown', h.lane, h.lab, h.ages.join(' '), h.protect.join(' '),
    h.for.map((c) => `${c.t} [${c.basis}]`).join(' | '), h.against.map((c) => `${c.t} [${c.basis}]`).join(' | '), h.kill, h.next.move, h.next.who, h.next.when, h.next.cost.low ?? '', h.next.cost.high ?? '', h.next.stop, h.review.state]);
  return csv([head, ...rows]);
}

/** The page is one file: the template, the shared checks and the data, with nothing to load but fonts. */
async function toHTML(k) {
  const strip = (code) => code.replace(/^import .*$/gm, '').replace(/^export /gm, '').replace(/^\/\*\* @type .*$/gm, '');
  const lib = (await Promise.all(['minischema.js', 'pii.js', 'kernel.js'].map((f) => readFile(path.join(ROOT, 'src', 'lib', f), 'utf8')))).map(strip).join('\n');
  const data = JSON.stringify({ kernel: k, moveSchema: await readJSON(path.join(DIR, 'move.schema.json')) }).replace(/</g, '\\u003c');
  const page = await readFile(path.join(DIR, 'page.html'), 'utf8');
  for (const slot of ['/*KERNEL_LIB*/', '"KERNEL_DATA"']) if (page.split(slot).length !== 2) throw new Error(`page.html must contain ${slot} exactly once`);
  return page.replace('/*KERNEL_LIB*/', () => lib).replace('"KERNEL_DATA"', () => data);
}

export async function render(k) { return { 'kernel.json': pretty(k), 'kernel.csv': toCSV(k), 'atlas.csv': atlasCSV(k), 'kernel.html': await toHTML(k) }; }

export async function checkMoveFile(file, k) {
  return checkMove(await readJSON(file), { kernel: k, schema: await readJSON(path.join(DIR, 'move.schema.json')), validate, detectPII });
}
export async function moveFiles() {
  const dir = path.join(ROOT, 'contributions', 'kernel');
  return (await readdir(dir)).filter((f) => f.endsWith('.json')).map((f) => path.join(dir, f));
}

async function main() {
  const [cmd, arg, ...rest] = process.argv.slice(2);
  const opts = arg && arg.startsWith('--') ? [arg, ...rest] : rest;
  const opt = (n, d) => { const i = opts.indexOf(n); return i >= 0 ? opts[i + 1] : d; };
  const k = await loadKernel();
  const report = (r) => { for (const e of r.errors) console.log('ERROR    ' + e); for (const w of r.warnings) console.log('warning  ' + w); };

  if (cmd === 'build') {
    const r = await checkAll(k); report(r); if (!r.ok) { console.log('not built'); process.exit(1); }
    for (const [f, text] of Object.entries(await render(k))) await writeFile(path.join(DIR, f), text);
    const t = tally(k); console.log(`built kernel ${k.version}: ${t.hypotheses} hypotheses, ${t.claims} claims, ${t.sources} sources, ${t.cases} stress tests, ${atlasOf(k).length} atlas entries, ${k.kits.length} kits`);
  } else if (cmd === 'check') {
    const r = await checkAll(k); report(r); let ok = r.ok;
    if (ok) for (const [f, text] of Object.entries(await render(k))) if (await readFile(path.join(DIR, f), 'utf8').catch(() => '') !== text) { console.log(`ERROR    kernel/${f} is out of date: run node scripts/kernel.mjs build`); ok = false; }
    console.log(ok ? 'kernel checks passed; a person decides next' : 'kernel checks failed'); process.exit(ok ? 0 : 1);
  } else if (cmd === 'queue') {
    const kind = opt('--kind'); const top = Number(opt('--top', 25)); const q = buildQueue(k).filter((x) => !kind || x.kind === kind);
    console.log(`${q.length} open items, heaviest first`); for (const x of q.slice(0, top)) console.log(`${String(x.weight).padStart(2)}  ${x.kind.padEnd(6)} ${x.id.padEnd(48)} ${x.title}`);
  } else if (cmd === 'prompt') {
    const [b, d] = String(arg).split(':'); if (k.branches.some((x) => x.id === b) && k.designs.some((x) => x.id === d)) { process.stdout.write(gapPrompt(b, d, k)); return; }
    const h = k.hypotheses.find((x) => x.id === arg); const item = buildQueue(k).find((x) => x.id === arg);
    if (!h && !item) { console.error(`no hypothesis or queue item ${arg}`); process.exit(2); }
    process.stdout.write(h ? attackPrompt(h, k) : queuePrompt(item, k));
  } else if (cmd === 'gaps') {
    const g = gapsOf(k); console.log(`${g.length} of ${k.branches.length * k.designs.length} squares are empty`); for (const x of g) console.log(`${x.branch}:${x.design}`);
  } else if (cmd === 'check-move') {
    const r = await checkMoveFile(arg, k); report(r); console.log(r.ok ? 'machine checks passed; a person decides next' : 'machine checks failed'); process.exit(r.ok ? 0 : 1);
  } else if (cmd === 'check-moves') {
    let bad = 0; const files = await moveFiles();
    for (const f of files) { const r = await checkMoveFile(f, k); console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${path.basename(f)}`); report(r); if (!r.ok) bad++; }
    console.log(`${files.length} contribution(s), ${bad} failing`); process.exit(bad ? 1 : 0);
  } else if (cmd === 'rule') {
    const reviewer = opt('--reviewer'); const decision = opt('--decision'); const note = opt('--note', '');
    if (!reviewer || !['accepted', 'declined', 'needs-work'].includes(decision) || !note) { console.error('--reviewer, --decision accepted|declined|needs-work and --note are required. The reason is part of the record'); process.exit(2); }
    if (detectPII([reviewer, note]).length) { console.error('the reviewer and the reason are public, and one of them may hold personal data. Reword it and run this again'); process.exit(1); }
    const m = await readJSON(arg); const r = await checkMoveFile(arg, k); if (!r.ok && decision === 'accepted') { report(r); console.error('machine checks failed; it cannot be accepted as it stands'); process.exit(1); }
    const sha = await sha256Hex(canonicalJSON(m)); const p = path.join(DIR, 'rulings.json'); const log = await readJSON(p);
    if (log.rulings.some((x) => x.sha256 === sha)) { console.error('this exact contribution already has a ruling'); process.exit(1); }
    // The record is public. If any part of the contribution may be personal data, none of its words are copied, only ids we already hold.
    const known = new Set([...MOVE_TYPES, 'kernel', ...k.gates.map((g) => g.id), ...k.hypotheses.map((h) => h.id)]); const flagged = detectPII(m).length > 0;
    const copy = (v) => (!flagged || known.has(v) ? v : 'withheld, may hold personal data');
    log.rulings.unshift({ id: 'rule-' + sha.slice(0, 10), type: copy(m.type), target: copy(m.target), claim: copy(m.claim), handle: copy(m.contributor.handle), agent: copy(m.contributor.agent), decision, reviewer, note, ruled: new Date().toISOString().slice(0, 10), kernel_version: k.version, sha256: sha });
    await writeFile(p, pretty(log)); console.log(`${decision}: ${copy(m.type)} on ${copy(m.target)}. Now run build, because rulings are part of the page. If the entry changes, edit kernel/hypotheses/ first`);
    if (flagged) console.log('it may hold personal data, so none of its words went on record. Do not merge its file');
  } else { console.error('commands: build, check, queue, prompt, gaps, check-move, check-moves, rule'); process.exit(2); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e.message); process.exit(1); });
