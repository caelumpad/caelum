// Caelum owner panel server. caelumpad.xyz itself stays static on nginx; nginx forwards only /api/panel/*, /api/burns and
// the secret owner page to this process (127.0.0.1). The owner page exists only at OWNER_PATH, and /api/panel/* refuses
// every request that does not carry that same path, so nobody can sign in or claim the panel without knowing it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = +(process.env.PORT || 5768);
const OWNER_PATH = String(process.env.OWNER_PATH || '').replace(/\/+$/, '');
if (!/^\/owner-[a-f0-9]{16,}$/.test(OWNER_PATH)) { console.error('Set OWNER_PATH to /owner-<at least 16 hex chars>'); process.exit(1); }
let P; const panel = async () => (P ||= await import('./panel.mjs'));

const hits = new Map();
const limited = (k, max) => { const now = Date.now(), v = hits.get(k) || { n: 0, t: now }; if (now - v.t > 60_000) { v.n = 0; v.t = now; } v.n++; hits.set(k, v); if (hits.size > 5000) { for (const [x, y] of hits) if (now - y.t > 60_000) hits.delete(x); if (hits.size > 50_000) hits.clear(); } return v.n > max; };
const miss = new Map();
const blocked = (ip) => { const v = miss.get(ip); return v && v.n >= 10 && Date.now() - v.t < 600_000; };
const missed = (ip) => { const v = miss.get(ip) || { n: 0, t: Date.now() }; if (Date.now() - v.t > 600_000) { v.n = 0; v.t = Date.now(); } v.n++; if (miss.size > 5000) for (const [k, x] of miss) if (Date.now() - x.t > 600_000) miss.delete(k); miss.set(ip, v); };
const SEC = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'cache-control': 'no-store' };
const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, ...SEC }); res.end(body); };
const json = (res, code, v) => send(res, code, JSON.stringify(v));
const bodyOf = (req) => new Promise((ok, bad) => { let s = ''; req.on('data', (d) => { s += d; if (s.length > 20_000) { bad(Object.assign(new Error('Request too large.'), { status: 413 })); req.destroy(); } }); req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { bad(Object.assign(new Error('Bad JSON.'), { status: 400 })); } }); req.on('error', bad); req.on('close', () => bad(Object.assign(new Error('The request was cut off.'), { status: 400 }))); });

async function route(p, req, ip) {
  if (blocked(ip)) throw Object.assign(new Error('Too many failed sign-ins. Wait 10 minutes.'), { status: 429 });
  if (limited('panel:' + ip, 60)) throw Object.assign(new Error('Too many requests. Wait a minute.'), { status: 429 });
  // The whole panel API, sign-in and claim included, answers only to a browser that is on the secret owner page.
  const at = Buffer.from(String(req.headers['x-panel-path'] || '')), want = Buffer.from(OWNER_PATH);
  if (at.length !== want.length || !crypto.timingSafeEqual(at, want)) { missed(ip); throw Object.assign(new Error('Not found.'), { status: 404 }); }
  const X = await panel();
  const body = req.method === 'POST' ? await bodyOf(req) : {};
  if (p === '/api/panel/open') return { claimOpen: X.claimOpen() };
  if (p === '/api/panel/nonce' && req.method === 'POST') return X.authNonce(body.wallet);
  if (p === '/api/panel/verify' && req.method === 'POST') { try { return X.authVerify(body.wallet, body.nonce, body.signature); } catch (e) { missed(ip); throw e; } }
  const key = String(req.headers['x-panel-key'] || '');
  if (!X.sessionOk(key)) throw Object.assign(new Error('Your session ended. Connect the wallet again.'), { status: 401 });
  const me = X.sessionWallet(key);                       // actions always use the signed-in owner wallet
  if (p === '/api/panel/status') return X.status();
  if (p === '/api/panel/token' && req.method === 'POST') return X.saveToken(body);
  if (p === '/api/panel/owner-quote' && req.method === 'POST') return X.ownerBuyQuote(body.usd, me);
  if (p === '/api/panel/owner-devburn' && req.method === 'POST') return X.ownerDevBurnTx(me);
  if (p === '/api/panel/owner-record' && req.method === 'POST') return X.ownerRecord(body.hash);
  if (req.method === 'POST' && p.startsWith('/api/panel/pad-')) {
    const out = await ({ 'pad-deploy': () => X.pad.deployTx(me), 'pad-record': () => X.pad.record(body.hash), 'pad-verify': () => X.pad.verify(), 'pad-open': () => X.pad.openTx(body, me), 'pad-record-open': () => X.pad.recordOpen(body.hash), 'pad-hide': () => X.shop.hide(body.token, !!body.on) }[p.slice(11)] || (() => { throw Object.assign(new Error('Not found.'), { status: 404 }); }))();
    X.proof.clear(); return out;
  }
  throw Object.assign(new Error('Not found.'), { status: 404 });
}

const rawOf = (req, max) => new Promise((ok, bad) => { const c = []; let n = 0; req.on('data', (d) => { n += d.length; if (n > max) { bad(Object.assign(new Error('The picture is too large.'), { status: 413 })); req.destroy(); } else c.push(d); }); req.on('end', () => ok(Buffer.concat(c))); req.on('error', bad); req.on('close', () => bad(Object.assign(new Error('The request was cut off.'), { status: 400 }))); });
// Public launchpad API: coins, quotes, unsigned transactions and coin pictures.
async function pub(p, req, res, ip) {
  if (p.startsWith('/api/pad/img/')) { if (limited('img:' + ip, 600)) return json(res, 429, { error: 'Slow down.' }); const f = (await panel()).shop.pic(p.slice(13)); if (!f) return json(res, 404, { error: 'Not found.' }); res.writeHead(200, { ...SEC, 'content-type': f.type, 'cache-control': 'public, max-age=86400' }); return res.end(f.b); }
  if (limited('pad:' + ip, 150)) return json(res, 429, { error: 'Too many requests. Wait a minute.' });
  const { shop } = await panel(), q = new URL(req.url, 'http://x').searchParams;
  if (req.method === 'POST') {
    if (p === '/api/pad/image') { if (limited('up:' + ip, 6)) return json(res, 429, { error: 'Too many pictures. Wait a minute.' }); return json(res, 200, await shop.savePic(await rawOf(req, shop.MAX_IMG))); }
    if (p === '/api/pad/tx') { if (limited('tx:' + ip, 40)) return json(res, 429, { error: 'Too many requests. Wait a minute.' }); return json(res, 200, await shop.tx(await bodyOf(req))); }
  } else {
    if (p === '/api/pad') return json(res, 200, await shop.home());
    if (p === '/api/pad/coin') return json(res, 200, await shop.coin(q.get('token'), q.get('wallet')));
    if (p === '/api/pad/quote') return json(res, 200, await shop.quote({ token: q.get('token'), side: q.get('side'), value: q.get('value'), wallet: q.get('wallet') }));
    if (p === '/api/pad/receipt') return json(res, 200, await shop.receipt(q.get('hash')));
  }
  return json(res, 404, { error: 'Not found.' });
}

http.createServer(async (req, res) => {
  const ip = String(req.headers['x-real-ip'] || req.socket.remoteAddress || '');
  let p; try { p = decodeURIComponent((req.url || '/').split('?')[0]); } catch { return json(res, 400, { error: 'Bad address.' }); }
  try {
    if (p.startsWith('/api/panel/')) return json(res, 200, await route(p, req, ip));
    if (p === '/api/pad' || p.startsWith('/api/pad/')) return await pub(p, req, res, ip);
    if (p === '/api/burns') { if (limited('pub:' + ip, 120)) return json(res, 429, { error: 'Slow down.' }); return json(res, 200, (await panel()).publicView()); }
    if (p === OWNER_PATH || p === OWNER_PATH + '/') return send(res, 200, fs.readFileSync(path.join(ROOT, 'owner', 'index.html'), 'utf8').replace('src="owner.js"', `src="${OWNER_PATH}/owner.js"`), 'text/html; charset=utf-8');
    if (p === OWNER_PATH + '/owner.js') return send(res, 200, fs.readFileSync(path.join(ROOT, 'owner', 'owner.js')), 'text/javascript; charset=utf-8');
    if (p === '/proof' || p === '/proof.json' || p === '/llms.txt') {
      if (limited('pub:' + ip, 120)) return json(res, 429, { error: 'Slow down.' });
      const { proof } = await panel();
      if (p === '/proof') return send(res, 200, await proof.html(), 'text/html; charset=utf-8');
      if (p === '/llms.txt') return send(res, 200, await proof.llms(), 'text/plain; charset=utf-8');
      return send(res, 200, JSON.stringify(await proof.check(), null, 1));
    }
    if (p === '/healthz') return json(res, 200, { ok: true });
    return json(res, 404, { error: 'Not found.' });
  } catch (e) {
    const code = e.status || 400; if (code >= 500) console.error(e);
    return json(res, code, { error: String(e.message || e).slice(0, 400) });
  }
}).listen(PORT, '127.0.0.1', () => console.log(`caelum panel on 127.0.0.1:${PORT}`));
