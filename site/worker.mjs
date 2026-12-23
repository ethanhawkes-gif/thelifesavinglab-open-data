// thelifesavinglab.org: everything is a static file from site/dist, except /map/, the world drowning map. The map has its own
// repository (drowning-watch) and publishes itself. Serving it from there, under this address, keeps one copy of it.
// Only GET and HEAD go through. No cookies, visitor address or other visitor headers are passed on.
export const MAP_ORIGIN = 'https://drowning-watch.vercel.app';
const PASS = ['content-type', 'cache-control', 'etag', 'last-modified'];
const down = () => new Response('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Map unavailable · The Lifesaving Lab</title><body style="font:18px/1.5 system-ui;margin:3rem auto;max-width:36rem;padding:0 1rem"><h1>The map is not loading right now</h1><p>Please try again in a few minutes, or go back to <a href="/">The Lifesaving Lab</a>.</p><p><b>Not an emergency service.</b> In distress on the water: VHF channel 16 or 911.</p></body></html>', { status: 502, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
export async function serveMap(req, get = fetch) {
  const url = new URL(req.url);
  if (url.pathname === '/map') return Response.redirect(`${url.origin}/map/${url.search}`, 301);
  if (!['GET', 'HEAD'].includes(req.method)) return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
  let res;
  try { res = await get(MAP_ORIGIN + url.pathname.slice('/map'.length) + url.search, { method: req.method, headers: { accept: req.headers.get('accept') || '*/*' }, redirect: 'manual' }); } catch { return down(); }
  const page = url.pathname === '/map/';
  if (page && res.status !== 200) return down();
  const headers = new Headers({ 'x-content-type-options': 'nosniff' });
  for (const h of PASS) if (res.headers.get(h)) headers.set(h, res.headers.get(h));
  return new Response(res.body, { status: res.status >= 300 && res.status < 400 ? 502 : res.status, headers });
}
export default {
  async fetch(req, env) {
    const { pathname } = new URL(req.url);
    return pathname === '/map' || pathname.startsWith('/map/') ? serveMap(req) : env.ASSETS.fetch(req);
  },
};
