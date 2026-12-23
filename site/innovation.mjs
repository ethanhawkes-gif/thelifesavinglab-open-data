// Builds /innovation.html, the frontier innovation scan, from the "watch" lists inside kernel/kernel.json.
// There is no second copy of the data: edit kernel/hypotheses/<id>.json, rebuild the kernel, and the scan follows.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DESIGN } from './cinematic.mjs';
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const STAGES = [['in use', 'In use', 'Reported as working somewhere today.'], ['pilot', 'Pilot', 'Being tried with real people or real water.'], ['prototype', 'Prototype', 'Built, not yet tried for real.'], ['idea', 'Idea', 'Not built, as far as we know.']];
export function items(kernel) {
  const branch = Object.fromEntries(kernel.branches.map((b) => [b.id, b])), gate = Object.fromEntries(kernel.gates.map((g) => [g.id, g]));
  const out = kernel.hypotheses.flatMap((h) => (h.watch || []).map((w) => ({ ...w, h, gate: gate[branch[h.branch].gate] })));
  for (const w of out) if (!STAGES.some(([id]) => id === w.stage)) throw Error(`unknown stage "${w.stage}" in ${w.h.id}`);
  return out;
}
function basis(w, sources) {
  const src = (w.src || []).map((id) => [id, sources[id]]).filter(([, s]) => s);
  if (w.basis === 'source' && src.length) return `<p class="scan-basis sourced">Source: ${src.map(([, s]) => (s.url ? `<a href="${esc(s.url)}">${esc(s.title)}</a>` : esc(s.title)) + (s.how === 'read' ? '' : ' <span>(seen as an extract, not read in full)</span>')).join('; ')}</p>`;
  if (w.basis === 'proposed') return '<p class="scan-basis">The Lab’s own suggestion. Untested.</p>';
  return '<p class="scan-basis">Unchecked lead. Look it up before you rely on it.</p>';
}
export function render(kernel, shell) {
  const all = items(kernel), S = kernel.sources, n = (f) => all.filter(f).length, sourced = n((w) => w.basis === 'source'), gates = kernel.gates.filter((g) => all.some((w) => w.gate.id === g.id));
  const card = (w) => `<li class="scan-card" data-stage="${esc(w.stage)}" data-gate="${esc(w.gate.id)}" data-src="${w.basis === 'source' ? 1 : 0}"><p class="datum-kicker">${esc(w.gate.name)}</p><h3>${esc(w.name)}</h3><p>${esc(w.what)}</p>${basis(w, S)}<details><summary>What it could prove, and the next test</summary><p><strong>Hypothesis.</strong> ${esc(w.h.hypothesis)}</p>${w.h.next?.move ? `<p><strong>Next test.</strong> ${esc(w.h.next.move)}</p>` : ''}${w.h.kill ? `<p><strong>We would drop it if.</strong> ${esc(w.h.kill)}</p>` : ''}<p>In the tree: <a href="kernel.html#h-${esc(w.h.id)}">${esc(w.h.title)}</a></p></details></li>`;
  const main = `<main id="main">
      <section class="interior-hero"><div class="container grid-12"><div class="col-8">
        <p class="breadcrumb datum-kicker"><a href="index.html">Home</a> / Frontier innovation scan</p>
        <h1>${all.length} ideas that might stop a drowning.</h1>
        <p class="lead">From a jet-powered rescue board to one extra question from the emergency dispatcher. Each one is tied to a hypothesis it would test, so a clever gadget still has to earn its place.</p>
        <p class="scan-warn"><strong>This is a first draft for challenge.</strong> An AI model drafted it in ${esc(new Date(kernel.drafted + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }))}, and no rescue professional has reviewed it. Only ${sourced} of the ${all.length} cite a source so far. Being listed here is not a recommendation.</p>
      </div></div></section>
      <section class="band" id="pipeline"><div class="container"><p class="datum-kicker">How an idea moves</p><h2>Five steps. Most ideas should stop at one of them.</h2>
        <ol class="scan-steps"><li><strong>Find</strong> Look in other fields and countries, and ask crews.</li><li><strong>Screen</strong> Name the hypothesis, and what would prove it wrong.</li><li><strong>Try</strong> A dry-land or supervised test, with a stop rule.</li><li><strong>Prove</strong> A fair comparison with what people use now.</li><li><strong>Share</strong> Publish the result, including when it fails.</li></ol></div></section>
      <section class="band" id="scan"><div class="container"><p class="datum-kicker">The scan</p><h2>What is out there, and how far along it is</h2>
        <form class="scan-tools" id="scan-tools" hidden><label>Search<input type="search" id="q" placeholder="drone, ladder, alarm" autocomplete="off"></label><label>Stage<select id="fs"><option value="">All stages</option>${STAGES.map(([id, l]) => `<option value="${id}">${l} (${n((w) => w.stage === id)})</option>`).join('')}</select></label><label>What it helps with<select id="fg"><option value="">Everything</option>${gates.map((g) => `<option value="${esc(g.id)}">${esc(g.name)} (${n((w) => w.gate.id === g.id)})</option>`).join('')}</select></label><label class="scan-check"><input type="checkbox" id="fc"> Only with a source</label><p id="count" role="status">${all.length} shown</p></form>
        ${STAGES.map(([id, l, d]) => `<section class="scan-stage" data-stage="${id}" aria-labelledby="s-${id.replace(' ', '-')}"><h3 class="scan-head" id="s-${id.replace(' ', '-')}">${l} <span>${n((w) => w.stage === id)}</span></h3><p class="scan-means">${d}</p><ul class="scan-list" role="list">${all.filter((w) => w.stage === id).sort((a, b) => Number(b.basis === 'source') - Number(a.basis === 'source')).map(card).join('')}</ul></section>`).join('\n')}
        <p id="none" hidden>Nothing matches. Clear a filter to see more.</p></div></section>
      <section class="band" id="add"><div class="container"><p class="datum-kicker">Add to it</p><h2>Seen something we missed?</h2><p class="lead">Send a source or a correction, or tell us why one of these will not work. <a href="kernel.html#take-part">Take part</a>, or take the data: <a href="kernel.json">kernel.json</a>, CC BY 4.0.</p></div></section>
    </main>`;
  const a = shell.indexOf('<main'), b = shell.indexOf('</main>') + 7; if (a < 0 || b < 7) throw Error('about.html has no main element');
  const swap = (s, re, to) => { if (!re.test(s)) throw Error(`innovation page: shell lost ${re}`); return s.replace(re, () => to); };
  let h = shell.slice(0, a) + main + shell.slice(b);
  h = swap(h, /<title>.*?<\/title>/, '<title>Frontier Innovation Scan — The Lifesaving Lab</title>');
  h = swap(h, /<meta name="description" content="[^"]*">/, `<meta name="description" content="${all.length} tools, pilots and ideas that might prevent a drowning, each tied to the hypothesis it would test and labeled by how far along it is.">`);
  h = swap(h, /<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="https://thelifesavinglab.org/innovation.html">');
  h = swap(h, /<link rel="stylesheet" href="about\.css">/, '<link rel="stylesheet" href="innovation.css">');
  h = swap(h, /<body class="room room-about">/, '<body class="room room-innovation">');
  h = swap(h, / aria-current="page">About</, '>About<');
  h = swap(h, /<a href="innovation\.html">/, '<a href="innovation.html" aria-current="page">');
  h = swap(h, /<div class="footer-bottom">[\s\S]*?<\/div>/, '<div class="footer-bottom"><p><a href="kernel.html#tree">← The hypothesis tree</a> · <a href="map/">The world map →</a></p></div>');
  return swap(h, /<\/body>/, '<script src="innovation.js"></script>\n</body>');
}
export async function buildInnovation(root, out) {
  const kernel = JSON.parse(await readFile(path.join(root, 'kernel', 'kernel.json'), 'utf8')), shell = await readFile(path.join(DESIGN, 'about.html'), 'utf8');
  await writeFile(path.join(out, 'innovation.html'), render(kernel, shell));
}
