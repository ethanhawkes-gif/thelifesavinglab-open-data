// Filters for the innovation scan. Without JavaScript the page still shows every item.
(() => {
  const $ = (id) => document.getElementById(id), form = $('scan-tools'), cards = [...document.querySelectorAll('.scan-card')];
  form.hidden = false; form.addEventListener('submit', (e) => e.preventDefault());
  const text = new Map(cards.map((c) => [c, c.textContent.toLowerCase()]));
  function run() {
    const words = $('q').value.toLowerCase().split(/\s+/).filter(Boolean), s = $('fs').value, g = $('fg').value, only = $('fc').checked; let n = 0;
    for (const c of cards) { const ok = (!s || c.dataset.stage === s) && (!g || c.dataset.gate === g) && (!only || c.dataset.src === '1') && words.every((w) => text.get(c).includes(w)); c.hidden = !ok; n += ok; }
    for (const x of document.querySelectorAll('.scan-stage')) { const k = x.querySelectorAll('.scan-card:not([hidden])').length; x.hidden = !k; x.querySelector('.scan-head span').textContent = k; }
    $('count').textContent = n + ' shown'; $('none').hidden = n > 0;
  }
  form.addEventListener('input', run);
})();
