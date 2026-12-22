// Pure helpers for the Drowning Prevention Kernel. No imports, so the same code runs in the CLI, the tests and the page
// (scripts/kernel.mjs inlines this file into kernel/kernel.html).

export const MOVE_TYPES = ['challenge', 'evidence', 'innovation', 'practice', 'hypothesis', 'case', 'pilot'];
export const KERNEL_QUOTE_WORDS = 25;
const PRESS = ['bbc.co.uk', 'bbc.com', 'cnn.com', 'reuters.com', 'apnews.com', 'nytimes.com', 'theguardian.com', 'washingtonpost.com', 'foxnews.com', 'nbcnews.com', 'cbsnews.com', 'dailymail.co.uk', 'independent.co.uk', 'telegraph.co.uk', 'aljazeera.com', 'yahoo.com', 'msn.com', 'wikipedia.org', 'medium.com', 'substack.com', 'x.com', 'twitter.com', 'facebook.com', 'reddit.com', 'youtube.com'];
// Present-tense danger, mostly in the first person. Contributors also describe past drownings in the present tense, so a match asks
// “is this happening now?” and never silently blocks. Better one question too many than one emergency typed into a form nobody watches.
const LIVE = [
  /\b(?:mayday|pan[- ]pan|send help|need help (?:now|right now|fast|immediately)|please help (?:me|us|him|her|them))\b/i,
  /\b(?:drowning|overboard|in the water|under ?water|sinking|not breathing|unconscious|missing|trapped)\b[^.!?]{0,30}\b(?:right now|at this moment|as (?:i|we) (?:write|type|speak))\b/i,
  /\b(?:right now|at this moment)\b[^.!?]{0,30}\b(?:drowning|overboard|in the water|sinking|not breathing|unconscious)\b/i,
  /\b(?:is|are|['’]s|['’]re) (?:in the water|overboard|drowning|sinking) now\b/i,
  /\b(?:i am|i['’]m|we are|we['’]re) (?:sinking|drowning|capsized|trapped|going (?:under|down)|taking on water|(?:stuck )?in the water)\b/i,
  /\b(?:he|she)(?:['’]s| is) (?:drowning|not breathing|unconscious|overboard)\b/i,
  /\b(?:my|our) (?:\w+ )?(?:friend|son|daughter|child|kid|baby|boy|girl|husband|wife|brother|sister|dad|father|mom|mum|mother|partner|buddy|mate|captain|skipper|crew)\b[^.!?]{0,40}(?:\bis|\bare|['’]s|\bhas(?: not|n['’]t)|\bhave(?: not|n['’]t)) (?:drowning|overboard|missing|overdue|not breathing|unconscious|in the water|under the water|come back|come home|returned|trapped)\b/i,
  /\b(?:we|i) (?:can['’]t|cannot|can not) (?:reach|find|see|get to) (?:him|her|my|our)\b/i,
  /\b(?:want to die|kill myself|end my life|hurt myself|drown myself|goodbye note)\b/i,
];

const hostOf = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, '').toLowerCase() : null; } catch { return null; } };
const wordCount = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const isPressHost = (h) => !!h && PRESS.some((p) => h === p || h.endsWith('.' + p));

/** True when text reads like someone in danger at this moment. Nothing here is monitored, so the reader must be redirected. */
export function looksLive(text) { const t = String(text || ''); return LIVE.some((re) => re.test(t)); }

/** Hypotheses still in play. A retired one keeps its file, its id and its reason, and leaves the count. */
export function activeOf(k) { return k.hypotheses.filter((h) => h.review?.state !== 'retired'); }

/** Every claim in a hypothesis, with where it sits. */
export function claimsOf(h) {
  const out = [];
  for (const side of ['for', 'against', 'practice']) (h[side] || []).forEach((c, i) => out.push({ ...c, side, i }));
  return out;
}

/** The gate a hypothesis belongs to, read from its branch. */
export function gateOf(h, kernel) { const b = kernel.branches.find((x) => x.id === h.branch); return b ? b.gate : null; }

/**
 * Checks the whole kernel: references, evidence rules, and the stress tests that show the tree still holds together.
 * Errors block a release. Warnings go to the reviewer.
 */
export function checkKernel(k, ctx = {}) {
  const errors = []; const warnings = [];
  const ledger = ctx.ledgerIds; const src = k.sources; const ids = new Set();
  const branchIds = new Set(k.branches.map((b) => b.id)); const laneIds = new Set(k.lanes.map((l) => l.id));
  const protect = new Set(k.protect.map((p) => p.id)); const windows = new Set(k.windows.map((w) => w.id));
  const gateRank = Object.fromEntries(k.gates.map((g, i) => [g.id, i]));

  for (const b of k.branches) {
    if (!(b.gate in gateRank)) errors.push(`branch ${b.id}: unknown gate ${b.gate}`);
    if (!k.hypotheses.some((h) => h.branch === b.id)) errors.push(`branch ${b.id} is empty: fill it or say why it exists`);
  }
  for (const h of k.hypotheses) {
    const at = (m) => errors.push(`${h.id}: ${m}`);
    if (ids.has(h.id)) at('id used twice'); ids.add(h.id);
    if (!branchIds.has(h.branch)) at(`unknown branch ${h.branch}`);
    if (!laneIds.has(h.lane)) at(`unknown lane ${h.lane}`);
    if (!windows.has(h.next.window)) at(`unknown window ${h.next.window}`);
    for (const p of h.protect) if (!protect.has(p)) at(`unknown PROTECT letter ${p}`);
    if (!String(h.kill || '').trim()) at('no kill test: say what would prove it wrong');
    if (!String(h.next.stop || '').trim()) at('no stopping rule');
    if (h.review && h.review.state !== 'draft' && !(h.review.by && h.review.on)) at(`${h.review.state} needs a named reviewer and a date`);
    if (h.review?.state === 'retired' && !String(h.review.note || '').trim()) at('retired without a reason. Say why, so nobody has to find out twice');
    if (h.next.cost.low != null && h.next.cost.high != null && h.next.cost.low > h.next.cost.high) at('cost low is above high');
    if (gateOf(h, k) === 's' && !(h.multiplies || []).length) at('a system hypothesis must name the gates it multiplies');
    if (gateOf(h, k) !== 's' && h.multiplies) at('only system hypotheses multiply gates');

    const all = [...claimsOf(h).map((c) => ({ ...c, where: `${c.side}[${c.i}]` })), ...(h.watch || []).map((w, i) => ({ ...w, t: w.what, where: `watch[${i}]` }))];
    for (const c of all) {
      for (const s of c.src || []) if (!src[s]) at(`${c.where}: unknown source ${s}`);
      for (const r of c.ledger || []) if (ledger && !ledger.has(r)) at(`${c.where}: unknown ledger row ${r}`);
      if (c.basis === 'source' && !(c.src || []).length) at(`${c.where}: marked sourced but cites nothing`);
      if (c.basis === 'ledger' && !(c.ledger || []).length) at(`${c.where}: marked ledger but names no row`);
      if (['lead', 'reasoned', 'gap', 'proposed'].includes(c.basis) && ((c.src || []).length || (c.ledger || []).length)) at(`${c.where}: ${c.basis} must not cite a source; change the basis`);
      if (c.basis === 'lead' && /\d/.test(c.t)) at(`${c.where}: a lead carries a number. A figure you remember is not a figure you found`);
    }
    const backed = claimsOf(h).filter((c) => c.side !== 'practice' && (c.basis === 'source' || c.basis === 'ledger'));
    if (h.evidence.level >= 2 && !backed.length) at(`level ${h.evidence.level} needs a source or a ledger row`);
    if (h.evidence.level >= 3 && !backed.some((c) => (c.ledger || []).length || (c.src || []).some((s) => ['A', 'B'].includes(src[s]?.grade)))) at('level 3 needs a source graded A or B, or a ledger row');
    if (h.evidence.level >= 4 && new Set(backed.flatMap((c) => [...(c.src || []), ...(c.ledger || [])])).size < 2) at('level 4 needs at least two separate sources');
    if (h.lane === 'scale' && h.evidence.level < 2) at('scale needs level 2 or higher');
    if (h.lane === 'rethink' && h.evidence.direction === 'for') at('rethink needs evidence that is mixed or against');
    if (h.lane === 'invent' && h.evidence.level > 1) at('invent is for needs without a tested answer');
    if (!(h.against || []).length) at('no case against it');
    if (h.evidence.level >= 2 && backed.every((c) => !(c.ledger || []).length && (c.src || []).every((s) => src[s]?.how === 'extract'))) warnings.push(`${h.id}: level ${h.evidence.level} rests on search extracts only; someone should open the papers`);
  }

  // The atlas, the starting points, the goal test and the kits point at real entries.
  const known = new Set(k.hypotheses.filter((h) => h.review?.state !== 'retired').map((h) => h.id)); const designs = new Set((k.designs || []).map((d) => d.id)); const seen = new Set();
  const points = (what, list) => { for (const id of list || []) if (!known.has(id)) errors.push(`${what} points at ${id}, which is not an active hypothesis`); };
  for (const a of k.atlas || []) { if (seen.has(a.id)) errors.push(`atlas ${a.id}: id used twice`); seen.add(a.id); if (!designs.has(a.design)) errors.push(`atlas ${a.id}: unknown kind ${a.design}`); if (!src[a.src]) errors.push(`atlas ${a.id}: unknown source ${a.src}`); if (!a.ids.length) errors.push(`atlas ${a.id}: bears on nothing`); points(`atlas ${a.id}`, a.ids); if (String(a.what).length > 160) errors.push(`atlas ${a.id}: say it in 160 characters`); }
  for (const [id, s] of Object.entries(src)) if (s.design && !designs.has(s.design)) errors.push(`source ${id}: unknown kind ${s.design}`);
  for (const r of k.roles || []) { points(`starting point ${r.id}`, r.ids); if (r.ids.length !== 3) errors.push(`starting point ${r.id}: name exactly three`); }
  for (const c of [...(k.changes || []), ...(k.kits || [])]) points(c.id || c.kind, c.ids);
  if (k.goal && Math.round(k.goal.ages.reduce((t, a) => t + a.share, 0)) !== 100) errors.push('goal: the age shares must add up to 100');

  // The stress tests. A real drowning that lands nowhere means the structure is wrong, not the drowning.
  const covered = new Set(); const holes = []; const caseIds = new Set();
  for (const c of k.cases) {
    const at = (m) => errors.push(`case ${c.id}: ${m}`);
    if (caseIds.has(c.id)) at('id used twice'); caseIds.add(c.id);
    if (c.outside) { if (c.ids.length) at('marked outside the tree but lists hypotheses'); continue; }
    if (c.open) { if (c.ids.length) at('marked as an open hole but lists hypotheses; close it'); holes.push(c.id); continue; }
    if (!c.ids.length) { at('fits no hypothesis. The tree has a hole: fill it, or mark the case open and say so'); continue; }
    const gates = [];
    for (const id of c.ids) { const h = k.hypotheses.find((x) => x.id === id); if (!h) { at(`unknown hypothesis ${id}`); continue; } if (h.review?.state === 'retired') { at(`leans on ${id}, which is retired`); continue; } covered.add(id); gates.push(gateOf(h, k)); }
    if (gates.includes('s')) at('a case must land on a gate, not on the system layer');
    const first = gates.filter((g) => g !== 's').sort((a, b) => gateRank[a] - gateRank[b])[0];
    if (first && first !== c.first) at(`says it starts at ${c.first}, but its first hypothesis is at ${first}`);
  }
  for (const g of k.gates) if (g.id !== 's' && !k.cases.some((c) => c.ids.some((id) => { const h = k.hypotheses.find((x) => x.id === id); return h && gateOf(h, k) === g.id; }))) errors.push(`no stress test reaches ${g.id}`);
  const untested = k.hypotheses.filter((h) => gateOf(h, k) !== 's' && !covered.has(h.id)).map((h) => h.id);
  if (untested.length) warnings.push(`no stress test touches: ${untested.join(', ')}`);
  if (holes.length) warnings.push(`open holes, waiting for a hypothesis: ${holes.join(', ')}`);
  return { ok: errors.length === 0, errors, warnings, holes };
}

/** The atlas: every source once, with what it found and the hypotheses it bears on. Hand-written entries first, then the rest from the claims that cite them. */
export function atlasOf(k) {
  const out = [...(k.atlas || [])]; const skip = new Set([...out.map((a) => a.src), 'lab-tree', 'lab-repo', 'lab-solver']); const src = new Map(); const row = new Map();
  const put = (m, id, h, t) => { if (!m.has(id)) m.set(id, { ids: [], what: t }); const e = m.get(id); if (!e.ids.includes(h.id)) e.ids.push(h.id); };
  for (const h of activeOf(k)) for (const c of [...claimsOf(h), ...h.watch.map((w) => ({ ...w, t: w.what }))]) { for (const s of c.src || []) if (!skip.has(s)) put(src, s, h, c.t); for (const r of c.ledger || []) if (!(c.src || []).length) put(row, r, h, c.t); }
  for (const [id, s] of Object.entries(k.sources)) if (s.gist && !src.has(id)) src.set(id, { ids: s.bears_on || [], what: s.gist });
  for (const [id, e] of src) { const s = k.sources[id]; out.push({ id: `src-${id}`, design: s.design, title: s.title, place: s.place || '', size: '', what: e.what, ids: e.ids, src: id, ...(s.drownings ? { drownings: true } : {}) }); }
  for (const [id, e] of row) out.push({ id: `row-${id}`, design: (k.ledger_designs || {})[id] || 'count', title: k.ledger_rows[id]?.source || id, place: '', size: '', what: e.what, ids: e.ids, ledger: id });
  return out;
}

/** The squares of the evidence map with nothing in them. */
export function gapsOf(k) {
  const br = Object.fromEntries(activeOf(k).map((h) => [h.id, h.branch])); const full = new Set(atlasOf(k).flatMap((a) => a.ids.map((i) => `${br[i]}|${a.design}`)));
  return k.branches.flatMap((b) => k.designs.filter((d) => !full.has(`${b.id}|${d.id}`)).map((d) => ({ branch: b.id, design: d.id })));
}

/** How far the world total falls when each age group falls by its own percent. Shares are of deaths, so this is arithmetic and not a forecast. */
export function goalFall(ages, falls) { return ages.reduce((t, a) => t + a.share * Math.min(100, Math.max(0, Number(falls[a.id]) || 0)) / 100, 0); }

/** Counts used on the page and in the README, computed so that they can never drift from the data. */
export function tally(k) {
  const live = activeOf(k); const count = (f) => live.reduce((o, h) => { const v = f(h); o[v] = (o[v] || 0) + 1; return o; }, {});
  const claims = live.flatMap(claimsOf);
  const basis = claims.reduce((o, c) => { o[c.basis] = (o[c.basis] || 0) + 1; return o; }, {});
  const how = Object.values(k.sources).reduce((o, s) => { o[s.how] = (o[s.how] || 0) + 1; return o; }, {});
  return { hypotheses: live.length, claims: claims.length, sources: Object.keys(k.sources).length, cases: k.cases.length, level: count((h) => h.evidence.level), lane: count((h) => h.lane), lab: count((h) => h.lab), gate: count((h) => gateOf(h, k)), basis, how };
}

/**
 * The work queue, derived from the kernel's own weak points. Nobody maintains it by hand.
 * verify: a lead nobody has looked up. read: a source that carries weight and was only seen as an extract. size: a reach nobody has sized.
 */
export function buildQueue(k) {
  const out = [];
  for (const h of activeOf(k)) {
    const weight = (h.reach.band == null ? 2 : h.reach.band) + (h.lab === 'lead' ? 2 : 0) + (['scale', 'rethink'].includes(h.lane) ? 2 : 0);
    claimsOf(h).filter((c) => c.basis === 'lead').forEach((c) => out.push({ id: `verify-${h.id}-${c.side}-${c.i + 1}`, kind: 'verify', target: h.id, title: c.t, minutes: 20, weight: weight + (c.side === 'practice' ? 0 : 2) }));
    const extracts = [...new Set(claimsOf(h).filter((c) => c.side !== 'practice').flatMap((c) => c.src || []))].filter((s) => k.sources[s]?.how === 'extract');
    if (h.evidence.level >= 2) extracts.forEach((s) => out.push({ id: `read-${h.id}-${s}`, kind: 'read', target: h.id, source: s, title: `Open “${k.sources[s].title}” and check what we say it says`, minutes: 30, weight: weight + 3 }));
    if (h.reach.band == null && gateOf(h, k) !== 's') out.push({ id: `size-${h.id}`, kind: 'size', target: h.id, title: `Find how many deaths “${h.title}” could touch`, minutes: 60, weight: weight + 1 });
  }
  return out.sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id));
}

const RULES = [
  'You are helping The Lifesaving Lab, an open project on drowning prevention. A named person reviews everything you return.',
  '1. Never invent. No figure, source, page or quote that you did not actually open. A figure you remember is not a figure you found. If you cannot open web pages, say so and stop.',
  '2. Never add or average figures from different sources.',
  '3. Never record a person’s name, contact details or precise position.',
  `4. Quote at most ${KERNEL_QUOTE_WORDS} words from any source, and say where the words appear.`,
  '5. If you find nothing, say what you tried. That is a useful result.',
].join('\n');

function moveShape(k, type, target) {
  return JSON.stringify({ schema: 'lifesavinglab.move.v1', kernel_version: k.version, type, target, stance: 'for | against | neutral', claim: 'one or two plain sentences', why: 'your reasoning, including the best reply to it', change: { field: 'level | lane | reach | wording | next | kill | filing | none', to: 'what the entry should say' }, evidence: [{ url: 'page you opened', quote: '25 words or fewer', where: 'page, table or section' }], settles: 'what observation would settle this', contributor: { handle: 'the person’s handle, or anonymous', agent: 'your model name and version', role: '', ties: 'any stake in the answer, or none' }, made: 'YYYY-MM-DD' }, null, 1);
}

function entryText(h, k) {
  const c = (x) => `- ${x.t} [${x.basis}${(x.src || []).map((s) => ` · ${k.sources[s].title} ${k.sources[s].url}`).join('')}${(x.ledger || []).map((r) => ` · ledger row ${r}`).join('')}]`;
  return [`Hypothesis (${h.id}): ${h.hypothesis}`, `Why it should work: ${h.why}`, `Evidence level ${h.evidence.level} of 4 (${k.levels[h.evidence.level].name}), direction ${h.evidence.direction}. ${h.evidence.note}`, 'For:', ...h.for.map(c), 'Against:', ...h.against.map(c), `Would prove it wrong: ${h.kill}`, `Next step: ${h.next.move}`].join('\n');
}

/** A self-contained prompt that turns any assistant into a critic of one hypothesis. */
export function attackPrompt(h, k) {
  return [RULES, '', '## Your job', 'Attack the entry below. Find the strongest reason it is wrong, too strong, too weak, or filed in the wrong place. Look for a primary source that would change its evidence level or its lane. If it survives, say so and give the best source you found.', '', '## The entry', entryText(h, k), '', '## The scale', ...k.levels.map((l) => `${l.level} ${l.name}: ${l.means}`), '', '## Return', 'Return only one JSON object in this shape, with nothing before or after it:', moveShape(k, 'challenge', h.id)].join('\n') + '\n';
}

/** A self-contained prompt for one item from the queue. */
export function queuePrompt(item, k) {
  const h = k.hypotheses.find((x) => x.id === item.target);
  const job = item.kind === 'verify' ? `The entry below contains this unchecked statement: “${item.title}” Find a primary source for it, or show that there is none. Give the figure as printed, with its year, place and limits.`
    : item.kind === 'read' ? `Open this source: ${k.sources[item.source].title}, ${k.sources[item.source].url} It was only seen as a search extract. Check every statement in the entry that cites it. Report anything we got wrong, left out or overstated.`
      : 'Find a published estimate of how many deaths a year this measure could touch. That is the size of the group at risk, not the deaths it would prevent. If no estimate exists, say so.';
  return [RULES, '', '## Your job', job, '', '## The entry', entryText(h, k), '', '## Return', 'Return only one JSON object in this shape, with nothing before or after it:', moveShape(k, 'evidence', h.id)].join('\n') + '\n';
}

const low = (s) => s[0].toLowerCase() + s.slice(1).replace(/\.$/, '');
/** A prompt that sends an assistant to look for the kind of evidence the atlas lacks for one branch. */
export function gapPrompt(branchId, designId, k) {
  const b = k.branches.find((x) => x.id === branchId), d = k.designs.find((x) => x.id === designId), hs = activeOf(k).filter((h) => h.branch === branchId);
  return [RULES, '', '## Your job', `Our map of drowning prevention has an empty square: “${b.name}” (${low(b.says)}) and “${d.name}” (${low(d.means)}). Look for evidence that belongs there. Try PubMed, ClinicalTrials.gov, WHO, coroner and coast guard reports, and at least one language other than English. Prefer the study to the article about it.`, 'Open what you find. Give the size, the place, the year and the main figure as printed, and what it does not show.', 'If nothing turns up, return a move whose claim says so and whose “why” lists what you searched. That closes the square honestly.', '', '## The hypotheses in this branch', ...hs.map((h) => `- ${h.id}: ${h.hypothesis}`), '', '## Return', 'Return only one JSON object in this shape, with nothing before or after it:', moveShape(k, 'evidence', hs.map((h) => h.id).join(' | '))].join('\n') + '\n';
}

/**
 * Machine checks on one contribution. The caller passes the schema checker and the personal-data detector so this file stays import-free.
 * @param {any} m
 * @param {{kernel:any, schema:any, validate:Function, detectPII:Function}} ctx
 */
export function checkMove(m, ctx) {
  const errors = []; const warnings = []; const k = ctx.kernel;
  for (const p of ctx.validate(ctx.schema, m)) errors.push(`${p.path}: ${p.message}`);
  if (errors.length) return { ok: false, live: looksLive(JSON.stringify(m ?? '')), errors, warnings };
  const pii = ctx.detectPII(m); if (pii.length) errors.push(`possible personal data (${pii.join(', ')}). Remove it before sending`);
  const live = looksLive([m.claim, m.why, m.settles].join(' . '));
  if (live) warnings.unshift('this may describe someone in danger now. Nobody watches this queue. On the water use VHF channel 16 or 911. In crisis call or text 988');
  const targets = new Set(['kernel', ...k.gates.map((g) => g.id), ...k.hypotheses.map((h) => h.id)]);
  if (!targets.has(m.target)) errors.push(`target “${m.target}” is not a hypothesis, a gate or “kernel”`);
  if (m.type === 'evidence' && !m.evidence.length) errors.push('evidence needs at least one source you opened');
  if (m.type === 'hypothesis' && !m.settles.trim()) errors.push('a new hypothesis needs a way to prove it wrong. Say what would settle it');
  if (m.type === 'pilot' && !m.settles.trim()) errors.push('a test needs a result that would make you stop. Say what would settle it');
  m.evidence.forEach((e, i) => {
    const h = hostOf(e.url);
    if (!h) errors.push(`evidence[${i}]: the address must start with http:// or https://`);
    else if (isPressHost(h)) warnings.push(`evidence[${i}]: ${h} reports findings rather than producing them. Link the original if you can`);
    const n = wordCount(e.quote); if (n > KERNEL_QUOTE_WORDS) errors.push(`evidence[${i}]: the quote is ${n} words. The limit is ${KERNEL_QUOTE_WORDS}`);
  });
  if (!m.evidence.length && /\d/.test(m.claim) && ['challenge', 'innovation', 'practice'].includes(m.type)) warnings.push('the claim has a number and no source. A reviewer will ask where it came from');
  if (m.change.field === 'level' && !/^[0-4]$/.test(m.change.to.trim())) errors.push('change.to must be a level from 0 to 4');
  if (m.change.field === 'level' && !m.evidence.length) errors.push('a level moves only on evidence. Add a source you opened');
  if (m.change.field === 'lane' && !k.lanes.some((l) => l.id === m.change.to.trim().toLowerCase())) errors.push(`change.to must be one of ${k.lanes.map((l) => l.id).join(', ')}`);
  return { ok: errors.length === 0, live, errors, warnings };
}

/** The file name a contribution gets in the repository. */
export function moveFileName(m) {
  const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'anonymous';
  return `${m.made}-${slug(m.target)}-${m.type}-${slug(m.contributor.handle)}.json`;
}
