// Copies the public design (site/design/) into the build. These files are the source: edit them here, never on the host.
import { cp, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const DESIGN = fileURLToPath(new URL('./design/', import.meta.url));
const compat = '<script src="/open-data-bookmarks.js"></script>';
export async function designFiles(dir = DESIGN) {
  const out = [];
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) if (e.isFile() && e.name !== '.DS_Store') out.push(path.relative(dir, path.join(e.parentPath, e.name)));
  return out.sort();
}
export async function installCinematic(out, oldDirectories) {
  const files = await designFiles();
  if (!files.includes('index.html')) throw Error('site/design/index.html is missing');
  await cp(DESIGN, out, { recursive: true, filter: (f) => path.basename(f) !== '.DS_Store' });
  const home = path.join(out, 'index.html'); const html = await readFile(home, 'utf8');
  if (html.split('</head>').length !== 2) throw Error('index.html must have one </head>');
  await writeFile(home, html.replace('</head>', compat + '</head>'));
  await writeFile(path.join(out, 'open-data-bookmarks.js'), "(() => {const old=/^#(?:home|app|toll|gaps|ledger|glossary|tree|pilots|harbor|briefs|watch|june|wisdom|register|lend|contribute)(?:[-/]|$)/;function move(){if(old.test(location.hash))location.replace('/open-data.html'+location.search+location.hash);}move();addEventListener('hashchange',move);})();\n");
  // Keep /about.html (public design) distinct from /about/ (original open-data project).
  // Explicit rules replace the static host's automatic .html stripping.
  const rules = ['/ /index.html 200', ...oldDirectories.flatMap((d) => ['/' + d + ' /' + d + '/ 301', '/' + d + '/ /' + d + '/index.html 200'])];
  await writeFile(path.join(out, '_redirects'), rules.join('\n') + '\n');
  return files.length;
}
