// Build-time only. Never proxy visitors, forward cookies, or depend on the preview at request time.
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
const manifest = JSON.parse(await readFile(new URL('./cinematic-files.json', import.meta.url), 'utf8'));
const preview = 'https://cinematic-v2-eight.vercel.app/', live = 'https://thelifesavinglab.org/';
const compat = '<script src="/open-data-bookmarks.js"></script>';
// What changed on the live site after the release was frozen, read from thelifesavinglab.org on 23 December 2026. Applied to the verified bytes.
const HEADING = ['Train young leaders. Share the evidence. Support crews at sea.', 'We teach young people to lead and help people stay safe at sea.'];
const MOBILE = await readFile(new URL('./cinematic-mobile.css', import.meta.url), 'utf8');
/** The approved file with its later change, or the same bytes when it has none. */
export function sinceRelease(file, bytes) {
  if (file === 'atlas-cinematic.css') return Buffer.from(bytes.toString() + MOBILE);
  if (file !== 'index.html') return bytes;
  const parts = bytes.toString().split(HEADING[0]); if (parts.length !== 2) throw Error('index.html: the heading to change must appear once, not ' + (parts.length - 1) + ' times');
  return Buffer.from(parts.join(HEADING[1]));
}
export async function installCinematic(out, oldDirectories) {
  const entries = Object.entries(manifest);
  const valid = (b, n, sha) => b.length === n && createHash('sha256').update(b).digest('hex') === sha;
  async function one([file, [n, sha]]) {
    if (!/^[\w-]+(?:[./][\w-]+)*$/.test(file) || !Number.isSafeInteger(n) || n<=0 || n>25*1024*1024 || !/^[0-9a-f]{64}$/.test(sha)) throw Error('Invalid cinematic manifest entry: '+file);
    let b; const local=process.env.CINEMATIC_SOURCE_DIR;
    if (local) b=await readFile(path.join(local,file));
    else {
      for (const origin of [preview,live]) {
        try {
          const res=await fetch(origin+(file==='index.html'?'':file), {redirect:'error',signal:AbortSignal.timeout(15000)});
          if (!res.ok) continue;
          let v=Buffer.from(await res.arrayBuffer());
          if (origin===live && file==='index.html') v=Buffer.from(v.toString().replace(compat,''));
          if (valid(v,n,sha)) {b=v;break;}
        } catch { /* Only the approved local digest is accepted, even from our own domain. */ }
      }
    }
    if (!b || !valid(b,n,sha)) throw Error('Missing or changed approved release file: '+file);
    const now=sinceRelease(file,b); const changed=now!==b; b=now;
    if (file==='index.html') b=Buffer.from(b.toString().replace('</head>',compat+'</head>'));
    if (changed) console.log('changed since the release: '+file+', '+b.length+' bytes, sha256 '+createHash('sha256').update(b).digest('hex'));
    const dest=path.join(out,file); await mkdir(path.dirname(dest),{recursive:true}); await writeFile(dest,b);
  }
  for (let i=0;i<entries.length;i+=6) await Promise.all(entries.slice(i,i+6).map(one));
  await writeFile(path.join(out,'open-data-bookmarks.js'), "(() => {const old=/^#(?:home|app|toll|gaps|ledger|glossary|tree|pilots|harbor|briefs|watch|june|wisdom|register|lend|contribute)(?:[-/]|$)/;function move(){if(old.test(location.hash))location.replace('/open-data.html'+location.search+location.hash);}move();addEventListener('hashchange',move);})();\n");
  // Keep /about.html (cinematic) distinct from /about/ (original open-data project).
  // Explicit rules replace the static host's automatic .html stripping.
  const rules = ['/ /index.html 200',...oldDirectories.flatMap(d=>['/'+d+' /'+d+'/ 301','/'+d+'/ /'+d+'/index.html 200'])];
  await writeFile(path.join(out,'_redirects'),rules.join('\n')+'\n');
}
