// The commands of scripts/kernel.mjs, run for real in a throwaway copy of the folder, so that no test can touch the record.
// One ordinary case and one edge case for each command.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadKernel } from '../scripts/kernel.mjs';
import { attackPrompt, buildQueue, gapPrompt, gapsOf, queuePrompt } from '../src/lib/kernel.js';
import { numbers } from '../kernel/kits/numbers.mjs';

const k = await loadKernel();
const PHONE = '603-555-0142'; // set aside for fiction, so it rings nowhere
const contribution = (over = {}) => ({ schema: 'lifesavinglab.move.v1', kernel_version: k.version, type: 'challenge', target: 'reboard', stance: 'against', claim: 'A ladder that needs a free hand will not work once cold takes grip strength.', why: 'Grip fails before the legs do.', change: { field: 'none', to: '' }, evidence: [], settles: '', contributor: { handle: 'harbor-rat', agent: 'A person', role: 'lobster crew', ties: 'none' }, made: '2026-12-21', ...over });
const withPhone = () => contribution({ claim: `Ring the man at slip nine on ${PHONE}, he saw the whole thing.`, contributor: { handle: 'capt-jane', agent: 'A person', role: '', ties: 'none' } });

/** A copy of what the commands read, with ways to change it and run them there. The real path, because macOS keeps its temporary folder behind a link. */
async function sandbox(t) {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'kernel-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const p of ['package.json', 'scripts/kernel.mjs', 'src/lib', 'kernel', 'estimates/ledger.json', 'contributions/kernel/README.md']) await cp(p, path.join(dir, p), { recursive: true });
  const start = (file, args) => new Promise((done) => { execFile(process.execPath, [file, ...args], { cwd: dir, maxBuffer: 1e7 }, (e, out, err) => done({ code: e ? e.code : 0, out, err })); });
  const read = (p) => readFile(path.join(dir, p), 'utf8');
  const write = async (p, v) => { await writeFile(path.join(dir, p), typeof v === 'string' ? v : JSON.stringify(v, null, 1) + '\n'); return p; };
  const edit = async (p, change) => { const v = JSON.parse(await read(p)); change(v); return write(p, v); };
  return { read, write, edit, start, run: (...args) => start('scripts/kernel.mjs', args), move: (from, to) => rename(path.join(dir, from), path.join(dir, to)) };
}
const rule = (file, decision, note, by = 'eh') => ['rule', file, '--reviewer', by, '--decision', decision, '--note', note];
const lines = (r) => r.out.trim().split('\n');

test('check passes on a current build, and names the one file that is behind', async (t) => {
  const { run, write } = await sandbox(t);
  const now = await run('check'); assert.equal(now.code, 0, now.out); assert.match(now.out, /kernel checks passed; a person decides next/);
  await write('kernel/kernel.csv', 'yesterday\n'); const late = await run('check'); assert.equal(late.code, 1);
  assert.match(late.out, /kernel\/kernel\.csv is out of date/); assert.doesNotMatch(late.out, /kernel\.(json|html) is out of date/);
});

test('build writes the files, and an entry that breaks a rule leaves the last good build alone', async (t) => {
  const { run, read, write, edit } = await sandbox(t); const good = await read('kernel/kernel.csv');
  await write('kernel/kernel.csv', 'yesterday\n'); const built = await run('build'); assert.equal(built.code, 0, built.out); assert.match(built.out, /built kernel/); assert.equal(await read('kernel/kernel.csv'), good);
  await edit('kernel/hypotheses/signs.json', (h) => { h.against = []; }); const stopped = await run('build');
  assert.equal(stopped.code, 1); assert.match(stopped.out, /signs: no case against it/); assert.match(stopped.out, /not built/); assert.equal(await read('kernel/kernel.csv'), good);
});

test('build refuses a page without its slots, and a file that is not named after its entry', async (t) => {
  const { run, read, write, move } = await sandbox(t); const page = await read('kernel/page.html'); const good = await read('kernel/kernel.html');
  await write('kernel/page.html', page.replace('/*KERNEL_LIB*/', '')); const empty = await run('build'); assert.equal(empty.code, 1); assert.match(empty.err, /must contain .*KERNEL_LIB.* exactly once/); assert.equal(await read('kernel/kernel.html'), good);
  await write('kernel/page.html', page); await move('kernel/hypotheses/signs.json', 'kernel/hypotheses/sign.json'); const lost = await run('check'); assert.equal(lost.code, 1); assert.match(lost.err, /sign\.json: the file name must match the id "signs"/);
});

test('queue puts the heaviest first and filters by kind, and an unknown kind lists nothing', async (t) => {
  const { run } = await sandbox(t); const q = buildQueue(k);
  const [all, read, none] = await Promise.all([run('queue', '--top', '5'), run('queue', '--kind', 'read', '--top', '4'), run('queue', '--kind', 'guess')]);
  assert.equal(lines(all)[0], `${q.length} open items, heaviest first`); assert.equal(lines(all).length, 6); q.slice(0, 5).forEach((x, i) => assert.ok(lines(all)[i + 1].includes(x.id), x.id));
  assert.equal(lines(read).length, 5); for (const l of lines(read).slice(1)) assert.match(l, /^ *\d+ {2}read /);
  assert.equal(none.out.trim(), '0 open items, heaviest first');
});

test('prompt covers an entry, a queue item and an empty square, and refuses an id it does not know', async (t) => {
  const { run } = await sandbox(t); const item = buildQueue(k)[0]; const gap = gapsOf(k)[0];
  const [entry, job, square, unknown] = await Promise.all([run('prompt', 'reboard'), run('prompt', item.id), run('prompt', `${gap.branch}:${gap.design}`), run('prompt', 'no-such-entry')]);
  assert.equal(entry.out, attackPrompt(k.hypotheses.find((h) => h.id === 'reboard'), k)); assert.equal(job.out, queuePrompt(item, k)); assert.equal(square.out, gapPrompt(gap.branch, gap.design, k));
  assert.deepEqual([unknown.code, unknown.out], [2, '']); assert.match(unknown.err, /no hypothesis or queue item no-such-entry/);
});

test('gaps lists every empty square, and one new study fills one', async (t) => {
  const { run, edit } = await sandbox(t); const g = gapsOf(k); const name = (x) => `${x.branch}:${x.design}`;
  assert.deepEqual(lines(await run('gaps')), [`${g.length} of ${k.branches.length * k.designs.length} squares are empty`, ...g.map(name)]);
  await edit('kernel/atlas.json', (list) => { list.push({ ...list[0], id: 'a-new-study', design: g[0].design, ids: [k.hypotheses.find((h) => h.branch === g[0].branch).id] }); });
  assert.deepEqual(lines(await run('gaps')).slice(1), g.slice(1).map(name));
});

test('check-move passes a sound contribution, and refuses a phone number, a torn file and a missing one', async (t) => {
  const { run, write } = await sandbox(t); await write('good.json', contribution()); await write('phone.json', withPhone()); await write('torn.json', '{"schema": ');
  const [good, phone, torn, missing] = await Promise.all(['good.json', 'phone.json', 'torn.json', 'missing.json'].map((f) => run('check-move', f)));
  assert.equal(good.code, 0, good.out); assert.match(good.out, /a person decides next/); assert.equal(phone.code, 1); assert.match(phone.out, /personal data/);
  assert.equal(torn.code, 1); assert.ok(torn.err); assert.equal(missing.code, 1); assert.match(missing.err, /missing\.json/);
});

test('check-moves reads every contribution in the folder and nothing else', async (t) => {
  const { run, write } = await sandbox(t); const none = await run('check-moves'); assert.deepEqual([none.code, none.out.trim()], [0, '0 contribution(s), 0 failing'], 'the README in the folder is not a contribution');
  await write('contributions/kernel/a.json', contribution()); assert.deepEqual(lines(await run('check-moves')).at(-1), '1 contribution(s), 0 failing');
  await write('contributions/kernel/b.json', withPhone()); const two = await run('check-moves'); assert.equal(two.code, 1); assert.match(two.out, /^ok {3}a\.json$/m); assert.match(two.out, /^FAIL b\.json$/m); assert.equal(lines(two).at(-1), '2 contribution(s), 1 failing');
});

test('rule puts the decision, the reviewer and the reason on record, newest first, and the page shows it after a build', async (t) => {
  const { run, read, write } = await sandbox(t); const before = JSON.parse(await read('kernel/rulings.json')).rulings; const said = 'True on our boat too.';
  await write('a.json', contribution()); await write('b.json', contribution({ claim: 'Cold hands cannot close a buckle, so the ladder must not need one.' }));
  const first = await run(...rule('a.json', 'accepted', said)); assert.equal(first.code, 0, first.err); assert.match(first.out, /Now run build/); assert.equal((await run('check')).code, 1, 'a ruling is part of the page, so the build is behind until it runs again');
  assert.equal((await run(...rule('b.json', 'needs-work', 'Say which buckle.'))).code, 0);
  const log = JSON.parse(await read('kernel/rulings.json')).rulings; assert.deepEqual(log.slice(2), before); assert.deepEqual(log.slice(0, 2).map((r) => r.decision), ['needs-work', 'accepted']);
  const { id, sha256, ruled, ...rest } = log[1]; assert.equal(id, `rule-${sha256.slice(0, 10)}`); assert.match(ruled, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(rest, { type: 'challenge', target: 'reboard', claim: contribution().claim, handle: 'harbor-rat', agent: 'A person', decision: 'accepted', reviewer: 'eh', note: said, kernel_version: k.version });
  assert.equal((await run('build')).code, 0); assert.equal((await run('check')).code, 0); assert.ok((await read('kernel/kernel.html')).includes(said));
});

test('rule refuses what nobody should put on record, and leaves the record as it was', async (t) => {
  const { run, read, write } = await sandbox(t); await write('good.json', contribution()); await write('phone.json', withPhone()); const before = await read('kernel/rulings.json');
  const refused = [
    { args: ['rule', 'good.json'], code: 2, why: /are required/ },
    { args: rule('good.json', 'accepted', ''), code: 2, why: /reason is part of the record/ },
    { args: rule('good.json', 'maybe', 'Not sure.'), code: 2, why: /accepted\|declined\|needs-work/ },
    { args: rule('phone.json', 'accepted', 'Fine.'), code: 1, why: /cannot be accepted/ },
    { args: rule('good.json', 'declined', `Ask him on ${PHONE}.`), code: 1, why: /are public/ },
    { args: rule('good.json', 'declined', 'Already covered.', 'sam@example.org'), code: 1, why: /are public/ },
  ];
  for (const { args, code, why } of refused) { const r = await run(...args); assert.equal(r.code, code, args.join(' ')); assert.match(r.err, why); assert.equal(await read('kernel/rulings.json'), before, args.join(' ')); }
  assert.equal((await run(...rule('good.json', 'declined', 'Already covered.'))).code, 0); const again = await run(...rule('good.json', 'accepted', 'Changed my mind.')); assert.equal(again.code, 1); assert.match(again.err, /already has a ruling/);
});

test('a ruling never copies personal data into the public record', async (t) => {
  const { run, read, write, edit } = await sandbox(t); await write('phone.json', withPhone()); await write('target.json', { ...withPhone(), target: PHONE });
  const r = await run(...rule('phone.json', 'declined', 'It holds a phone number.')); assert.equal(r.code, 0, r.err); assert.match(r.out, /none of its words went on record/); assert.ok(!r.out.includes(PHONE));
  assert.equal((await run(...rule('target.json', 'declined', 'So does this one.'))).code, 0); assert.equal((await run('build')).code, 0);
  for (const f of ['rulings.json', 'kernel.json', 'kernel.html']) { const text = await read(`kernel/${f}`); for (const words of [PHONE, 'slip nine', 'capt-jane']) assert.ok(!text.includes(words), `${f} holds “${words}”`); }
  const [second, first] = JSON.parse(await read('kernel/rulings.json')).rulings; assert.deepEqual([first.target, first.note], ['reboard', 'It holds a phone number.']); assert.match(second.target, /withheld/);
  await edit('kernel/rulings.json', (log) => { log.rulings[0].note = 'Write to sam@example.org about it.'; }); const typed = await run('check'); assert.equal(typed.code, 1, 'a ruling typed in by hand is checked too'); assert.match(typed.out, /possible personal data: email/);
});

test('a command it does not know, or none, lists the ones it does', async (t) => {
  const { run } = await sandbox(t); for (const r of await Promise.all([run('publish'), run()])) { assert.equal(r.code, 2); assert.match(r.err, /build, check, queue, prompt, gaps, check-move, check-moves, rule/); }
});

test('the study-kit numbers print when the file is run, and stay quiet when it is only read', async (t) => {
  const { start, write } = await sandbox(t); const shown = await start('kernel/kits/numbers.mjs', []); assert.equal(shown.code, 0, shown.err); for (const [name, n] of Object.entries(numbers())) assert.ok(shown.out.includes(`${name}: ${n}`), name);
  await write('quiet.mjs', "import './kernel/kits/numbers.mjs';\n"); assert.equal((await start('quiet.mjs', [])).out, '');
});
