/**
 * Insight compass on the Applied Wisdom page.
 * Without this script the compass points are plain jump links and all eight insights show.
 * ?insight=3 (or #insight-3) opens the page on that insight.
 */
const compass = document.getElementById('insight-compass');
const links = [...compass.querySelectorAll('.compass-rose a')];
const items = [...compass.querySelectorAll('.insight-list > li')];

function show(n, focus) {
  const i = Math.min(Math.max(Number(n) || 1, 1), items.length);
  compass.dataset.active = String(i);
  compass.style.setProperty('--active', String(i - 1));
  items.forEach((li, k) => { li.hidden = k !== i - 1; });
  links.forEach((a, k) => {
    if (k === i - 1) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  });
  if (focus) links[i - 1].focus();
}

links.forEach((a, k) => {
  a.addEventListener('click', (e) => { e.preventDefault(); show(k + 1); });
  a.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    show(((k + step + items.length) % items.length) + 1, true);
  });
});

const fromHash = (location.hash.match(/^#insight-(\d)$/) || [])[1];
show(new URLSearchParams(location.search).get('insight') || fromHash || 1);
