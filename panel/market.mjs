// The public side of the launchpad: every coin and trade read from the contract's own events, live quotes, and
// transactions that are simulated before a visitor's wallet is asked to sign. No key is ever held here.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ethers } from 'ethers';
import { PAD, POOL_MANAGER } from './pad.mjs';

const lc = (a) => String(a || '').toLowerCase(), isAddr = (a) => /^0x[0-9a-f]{40}$/i.test(String(a || '')), hex = (n) => '0x' + BigInt(n).toString(16);
const fail = (m, status = 400) => { throw Object.assign(new Error(m), { status }); };
const ERC = new ethers.Interface(['function balanceOf(address) view returns (uint256)', 'function allowance(address,address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']);
const VAULT = new ethers.Interface(['function extsload(bytes32 slot, uint256 n) view returns (bytes32[])']);
const COINS = 10n ** 18n, SUPPLY = 1_000_000_000n * COINS, GOAL = 4n * COINS, KEEP = 100, BUSY = 300, MAX_IMG = 80_000, MAX_FILES = 3000;
const T0 = 1066666666.6666666, V = 4 / 3;                                        // the curve's starting reserves, as in curve.js
export const SLIPPAGE_BPS = 300n;

const WHY = [
  [/insufficient funds|exceeds the balance|exceeds balance|InsufficientFunds/i, 'This wallet does not have enough ETH for the amount plus gas.'],
  [/price moved/i, 'The price moved while you were deciding. Try again with the new quote.'],
  [/time is up/i, 'The 72 hours are over, so trading on the curve has stopped.'],
  [/already took out what you put in/i, 'You already took out all the ETH you put in. The coins you have left can be sold after the laurel.'],
  [/not open yet/i, 'Launching is not open yet.'], [/nothing to refund/i, 'This wallet has no ETH left in this coin.'], [/Caelum: balance/i, 'You do not have that many coins.'],
  [/too small/i, 'That amount is too small.'], [/allowance/i, 'Approve the coin first.'], [/nothing/i, 'There is nothing to collect right now.'],
];
const plain = (e) => { const t = [e?.reason, e?.shortMessage, e?.info?.error?.message, e?.message].filter(Boolean).join(' '); return (WHY.find(([r]) => r.test(t)) || [0, ''])[1]; };

export function market({ provider, pad, read, write, again, dir, ethUsd = async () => null, now = () => Date.now() }) {
  const pics = path.join(dir, 'img'); fs.mkdirSync(pics, { recursive: true });
  const blank = (address) => ({ address, block: 0, coins: {} });
  let S = null, busy = null, seenAt = 0, savedAt = 0;
  const call = async (to, iface, fn, args, from) => { const r = await again(() => provider.send('eth_call', [{ to, data: iface.encodeFunctionData(fn, args), ...(from ? { from } : {}) }, 'latest'])); const d = iface.decodeFunctionResult(fn, r); return d.length === 1 ? d[0] : d; };
  // Control, invisible and direction-changing characters are dropped: they are used to fake names.
  const clean = (t) => String(t || '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '').trim() || '?';
  const info = (t) => { try { const j = JSON.parse(t); const str = (v) => typeof v === 'string' ? v : ''; return { desc: str(j.d) ? clean(j.d).slice(0, 280) : '', link: /^https:\/\/[^\s"'<>]{3,195}$/.test(str(j.l)) ? j.l : '', img: /^[0-9a-f]{64}$/.test(str(j.i)) ? j.i : '' }; } catch { return { desc: '', link: '', img: '' }; } };

  // ------------------------------------------------------------------ events
  // A log that cannot be read (a name that is not valid text, for one) is skipped. It must never stop the reader:
  // every coin after it would freeze.
  function apply(s, l, t) { try { apply0(s, l, t); } catch { /* skipped */ } }
  function apply0(s, l, t) {
    let e; try { e = PAD.parseLog(l); } catch { return; } if (!e) return;
    const a = e.args, id = lc(a.token);
    if (e.name === 'Launched') { s.coins[id] = { token: a.token, creator: a.creator, name: clean(a.name), symbol: clean(a.symbol), ...info(a.info), deadline: Number(a.deadline), born: t, raised: '0', sold: '0', laurel: false, pool: false, n: 0, vol: '0', trades: [], landed: '0' }; return; }
    const c = s.coins[id]; if (!c) return;
    if (e.name === 'Laurel') c.laurel = t || 1;
    if (e.name === 'PoolOpened') c.pool = true;
    if (e.name === 'Refund') c.landed = String(BigInt(c.landed) + a.eth);
    if (e.name === 'Trade' || e.name === 'PoolTrade') {
      if (e.name === 'Trade') { c.raised = String(a.raised); c.sold = String(a.sold); }
      c.n++; c.vol = String(BigInt(c.vol) + a.eth);
      c.trades.unshift({ t, w: a.trader, b: a.buy, e: String(a.eth), c: String(a.coins), r: e.name === 'Trade' ? String(a.raised) : null, h: l.transactionHash }); c.trades.length = Math.min(c.trades.length, KEEP);
    }
  }
  // Full trade history only for the coins traded most recently, so a flood of coins cannot fill the memory.
  function trim(s) { const l = Object.values(s.coins); if (l.length <= BUSY) return; l.sort((a, b) => (b.trades[0]?.t || b.born) - (a.trades[0]?.t || a.born)); for (const c of l.slice(BUSY)) if (c.trades.length > 10) c.trades.length = 10; }
  async function sync() {
    const p = pad.state(); if (!p.address) return null;
    if (!S || lc(S.address) !== lc(p.address)) { S = read('market.json', null); if (!S || lc(S.address) !== lc(p.address)) S = blank(p.address); }
    if (now() - seenAt < 3000) return S;
    return busy ||= (async () => {
      const top = Number(await again(() => provider.send('eth_blockNumber', [])));
      if (!S.block) { const r = await again(() => provider.send('eth_getTransactionReceipt', [p.tx])); S.block = Number(r.blockNumber) - 1; }
      let step = 2_000_000, moved = false;
      while (S.block < top) {
        const from = S.block + 1, to = Math.min(top, from + step - 1); let logs;
        try { logs = await provider.send('eth_getLogs', [{ address: p.address, fromBlock: hex(from), toBlock: hex(to) }]); }
        catch (e) { if (step <= 1000) throw e; step = Math.floor(step / 8); await new Promise((r) => setTimeout(r, 600)); continue; }
        const times = {};
        for (const l of logs) if (l.blockTimestamp) times[l.blockNumber] = Number(l.blockTimestamp); else times[l.blockNumber] ??= Number((await again(() => provider.send('eth_getBlockByNumber', [l.blockNumber, false])))?.timestamp || 0);
        for (const l of logs) apply(S, l, times[l.blockNumber]);                    // nothing waits in here, so a page is applied whole
        S.block = to; moved ||= logs.length > 0;
      }
      if (moved) trim(S); if (now() - savedAt > 30_000) { savedAt = now(); write('market.json', S, true); } seenAt = now(); return S;
    })().finally(() => { busy = null; });
  }

  // ------------------------------------------------------------------ views
  const stateOf = (c) => c.pool ? 'pool' : c.laurel ? 'laurel' : now() / 1000 >= c.deadline ? 'landed' : 'sky';
  const hidden = () => read('hidden.json', []);
  const cap = (raised) => { const x = V + Number(ethers.formatEther(raised)); return x * x / (V * T0) * 1e9; };
  function card(c, off = hidden()) { const h = off.includes(lc(c.token)); return { token: c.token, name: c.name, symbol: c.symbol, desc: h ? '' : c.desc, link: h ? '' : c.link, img: h ? '' : c.img, creator: c.creator, state: stateOf(c), deadline: c.deadline, born: c.born, raised: ethers.formatEther(c.raised), cap: cap(c.raised), trades: c.n, volume: ethers.formatEther(c.vol), last: c.trades[0]?.t || c.born }; }
  let openAt = 0, isOpen = false;
  async function opened() { if (isOpen || !pad.state().address) return isOpen; if (now() - openAt > 20_000) { openAt = now(); isOpen = (await pad.live()).open; } return isOpen; }
  let homeAt = 0, homeV = null, homing = null;
  /** One answer serves every visitor for three seconds. */
  const home = () => homeV && now() - homeAt < 3000 ? Promise.resolve(homeV) : homing ||= makeHome().then((v) => { homeV = v; homeAt = now(); return v; }).finally(() => { homing = null; });
  async function makeHome() {
    const p = pad.state(); if (!p.address) return { open: false, address: null, coins: [] };
    const open = await opened().catch(() => isOpen), s = open ? await sync().catch(() => S) : null, off = hidden();
    const coins = s ? Object.values(s.coins).filter((c) => !off.includes(lc(c.token))).map((c) => card(c, off)).sort((a, b) => b.last - a.last) : [];
    return { open, address: p.address, review: p.review || null, chainBusy: open && !s, ethUsd: await ethUsd().catch(() => null), coins: coins.slice(0, 300), total: coins.length };
  }
  const get = async (token) => { if (!isAddr(token)) fail('That is not a coin address.'); const s = await sync(), c = s?.coins[lc(token)]; if (!c) fail('No Caelum coin has this address.', 404); return c; };
  /** Price and reserves of the coin's Uniswap v4 pool, straight from the PoolManager. */
  const pools = new Map();
  function pool(token) { const k = lc(token), h = pools.get(k); if (h && now() - h.at < 3000) return h.v; if (pools.size > 500) pools.clear(); const v = readPool(token); pools.set(k, { at: now(), v }); v.catch(() => pools.delete(k)); return v; }
  async function readPool(token) {
    const k = await call(pad.state().address, PAD, 'poolKey', [token]);
    const id = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['address', 'address', 'uint24', 'int24', 'address'], [...k]));
    const w = await call(ethers.getAddress(await managerOf()), VAULT, 'extsload', [ethers.keccak256(ethers.concat([id, ethers.zeroPadValue('0x06', 32)])), 4]);
    const sp = Number(BigInt(w[0]) & ((1n << 160n) - 1n)) / 2 ** 96, L = Number(BigInt(w[3]) & ((1n << 128n) - 1n)) / 1e18;
    return { eth: L / sp, coins: L * sp, price: 1 / (sp * sp) };                   // ETH is currency0
  }
  let mgr = ''; const managerOf = async () => mgr ||= await call(pad.state().address, PAD, 'manager', []).catch(() => POOL_MANAGER);
  const walls = new Map();
  function mine(k, f) { const h = walls.get(k); if (h && now() - h.at < 3000) return h.v; if (walls.size > 2000) walls.clear(); const v = f(); walls.set(k, { at: now(), v }); v.catch(() => walls.delete(k)); return v; }
  async function coin(token, wallet) {
    const c = await get(token), a = pad.state().address, out = { ...card(c), hidden: hidden().includes(lc(c.token)), refunded: ethers.formatEther(c.landed), recent: c.trades.map((x) => ({ t: x.t, wallet: x.w, buy: x.b, eth: ethers.formatEther(x.e), coins: ethers.formatEther(x.c), raised: x.r == null ? null : ethers.formatEther(x.r), hash: x.h })), ethUsd: await ethUsd().catch(() => null) };
    if (out.state === 'pool') { const p = await pool(c.token); out.cap = p.price * 1e9; out.poolEth = p.eth; }
    if (isAddr(wallet)) {
      const [bal, net, back, owed, eth] = await mine(lc(c.token) + lc(wallet), () => Promise.all([call(c.token, ERC, 'balanceOf', [wallet]), call(a, PAD, 'net', [c.token, wallet]), call(a, PAD, 'refundable', [c.token, wallet]), call(a, PAD, 'owed', [wallet]), again(() => provider.send('eth_getBalance', [wallet, 'latest']))]));
      out.me = { coins: ethers.formatEther(bal), in: ethers.formatEther(net), refund: ethers.formatEther(back), owed: ethers.formatEther(owed), eth: ethers.formatEther(eth), creator: lc(wallet) === lc(c.creator) };
    }
    return out;
  }
  const amount = (v, what) => { let n; try { n = ethers.parseEther(String(v ?? '').trim()); } catch { fail(`Enter an amount of ${what}.`); } if (n <= 0n) fail(`Enter an amount of ${what}.`); if (n > SUPPLY) fail('That amount is too large.'); return n; };
  /** The minimum the visitor was shown is the minimum that gets signed. */
  const floor = (min, out) => { let m = 0n; try { m = min ? ethers.parseEther(String(min)) : 0n; } catch { fail('Ask for a new quote.'); } if (m > out) fail(WHY[1][1]); return m || least(out); };
  const text = (n) => n.toFixed(18).replace(/\.?0+$/, '');
  const least = (n) => n * (10_000n - SLIPPAGE_BPS) / 10_000n;
  async function quote({ token, side, value, wallet }) {
    const c = await get(token), a = pad.state().address, st = stateOf(c), buy = side === 'buy', n = amount(value, buy ? 'ETH' : 'coins');
    if (st === 'pool') {
      const p = await pool(c.token), x = Number(ethers.formatEther(n)) * .99, get = buy ? p.coins * x / (p.eth + x) : p.eth * x / (p.coins + x), spot = buy ? x / p.price : x * p.price;
      return { get: text(get), pay: ethers.formatEther(n), impact: Math.max(0, 1 - get / spot), min: text(get * .97) };
    }
    if (st !== 'sky') fail('Trading on the curve is closed for this coin.');
    if (buy) { const [out, used] = await call(a, PAD, 'quoteBuy', [c.token, n]); return { get: ethers.formatEther(out), pay: ethers.formatEther(used), min: ethers.formatEther(least(out)), last: used < n }; }
    if (!isAddr(wallet)) fail('Connect your wallet to see what you can sell.');
    const [eth, taken] = await call(a, PAD, 'quoteSell', [c.token, wallet, n]); return { get: ethers.formatEther(eth), pay: ethers.formatEther(taken), min: ethers.formatEther(least(eth)), capped: taken < n };
  }

  // ------------------------------------------------------------------ transactions, simulated first
  async function ready(tx, extra = {}) {
    let gas; try { gas = BigInt(await again(() => provider.send('eth_estimateGas', [tx]).catch((e) => { const m = plain(e); throw m ? Object.assign(new Error(m), { code: 'CALL_EXCEPTION', plain: m }) : e; }))); }
    catch (e) { fail(e.plain || plain(e) || 'Robinhood Chain would refuse this transaction, so it was not sent to your wallet.'); }
    return { tx: { ...tx, gas: hex(gas * 125n / 100n) }, ...extra };
  }
  async function tx(b) {
    const a = pad.state().address, me = b.wallet; if (!isAddr(me)) fail('Connect your wallet first.');
    if (!(await opened())) fail('Launching is not open yet.');
    const go = (fn, args, value = 0n, extra) => ready({ from: me, to: a, data: PAD.encodeFunctionData(fn, args), value: hex(value) }, extra);
    if (b.action === 'launch') {
      const name = String(b.name || '').trim(), sym = String(b.symbol || '').toUpperCase(), d = String(b.desc || '').trim().slice(0, 280), l = String(b.link || '').trim();
      if (!name || Buffer.byteLength(name) > 32) fail('The name can be up to 32 characters. Letters with accents and emoji count for more.'); if (!/^[A-Z0-9]{2,10}$/.test(sym)) fail('The ticker needs 2 to 10 letters or numbers.');
      if (l && !info(JSON.stringify({ l })).link) fail('Start the link with https://'); if (b.img && !(/^[0-9a-f]{64}$/.test(b.img) && fs.existsSync(path.join(pics, b.img)))) fail('Upload the picture again.');
      const j = JSON.stringify({ ...(d && { d }), ...(l && { l }), ...(b.img && { i: b.img }) }); if (Buffer.byteLength(j) > 1200) fail('The description is too long.');
      const first = +b.first > 0 ? amount(b.first, 'ETH') : 0n; return go('launch', [name, sym, j, 0], first);
    }
    if (b.action === 'withdraw') return go('withdraw', []);
    const c = await get(b.token), st = stateOf(c);
    if (b.action === 'refund') return go('refund', [c.token]);
    if (b.action === 'collect') return go('collect', [c.token]);
    if (b.action === 'graduate') return go('graduate', [c.token]);
    if (b.action !== 'buy' && b.action !== 'sell') fail('Unknown action.');
    const buy = b.action === 'buy', n = amount(b.value, buy ? 'ETH' : 'coins');
    if (st === 'sky') {
      const q = await quote({ token: c.token, side: b.action, value: b.value, wallet: me });
      if (buy) return go('buy', [c.token, floor(b.min, ethers.parseEther(q.get))], n);
      if (+q.get < 1e-12) fail((await call(a, PAD, 'net', [c.token, me])) < 10n ** 6n ? WHY[3][1] : 'That amount is too small.');
      return go('sell', [c.token, n, floor(b.min, ethers.parseEther(q.get))]);
    }
    if (st !== 'pool') fail('Trading on the curve is closed for this coin.');
    if (!buy) {
      if ((await call(c.token, ERC, 'balanceOf', [me])) < n) fail('You do not have that many coins.');
      if ((await call(c.token, ERC, 'allowance', [me, a])) < n) return ready({ from: me, to: c.token, data: ERC.encodeFunctionData('approve', [a, n]), value: '0x0' }, { approve: true });
    }
    // The exact result comes from running the swap itself against the current pool.
    let out; try { const r = await provider.send('eth_call', [{ from: me, to: a, data: PAD.encodeFunctionData('swap', [c.token, buy ? 0n : n, 0]), value: hex(buy ? n : 0n) }, 'latest']); out = PAD.decodeFunctionResult('swap', r)[0]; }
    catch (e) { fail(plain(e) || 'The pool would refuse this trade.'); }
    const q = await quote({ token: c.token, side: b.action, value: b.value, wallet: me }); if (Number(ethers.formatEther(out)) < +q.get * .9) fail('The pool gives much less than its price right now. Try a smaller amount.');
    return go('swap', [c.token, buy ? 0n : n, floor(b.min, out)], buy ? n : 0n);
  }
  const fresh = new Set();
  async function receipt(h) {
    if (!/^0x[0-9a-f]{64}$/i.test(h || '')) fail('That is not a transaction hash.');
    const r = await provider.send('eth_getTransactionReceipt', [h]).catch(() => null); if (!r) return { done: false };
    const a = lc(pad.state().address); let token = null;
    // Only a transaction of this launchpad makes the next answer fresh, so a stranger's hash cannot switch the short caches off.
    if (a && !fresh.has(lc(h)) && (lc(r.to) === a || (r.logs || []).some((l) => lc(l.address) === a))) { if (fresh.size > 500) fresh.clear(); fresh.add(lc(h)); seenAt = homeAt = 0; pools.clear(); walls.clear(); }
    for (const l of r.logs || []) if (lc(l.address) === a) try { const e = PAD.parseLog(l); if (e?.name === 'Launched') token = e.args.token; } catch { /* not ours */ }
    return { done: true, ok: r.status === '0x1', token };
  }

  // ------------------------------------------------------------------ pictures: small WebP or JPEG, named by their SHA-256
  const kind = (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : '';
  let tidyAt = 0, count = -1;
  /** How many pictures are stored, after dropping the ones no coin uses: old ones first, and when the store is nearly full
   *  also younger ones, but never one from the last three minutes, which may belong to a launch being signed right now. */
  function tidy() {
    if (count >= 0 && count < MAX_FILES * .8 && now() - tidyAt < 60_000) return count;
    const files = fs.readdirSync(pics); tidyAt = now(); count = files.length; if (count < 200 || !S) return count;
    const used = new Set(Object.values(S.coins).map((c) => c.img)), keep = count > MAX_FILES * .8 ? 3600e3 : 86400e3;
    const loose = files.filter((f) => !used.has(f)).map((f) => ({ f, age: now() - fs.statSync(path.join(pics, f)).mtimeMs })).sort((a, b) => b.age - a.age);
    for (const x of loose) { if (x.age < 180e3 || (x.age < keep && count < MAX_FILES * .9)) break; fs.unlinkSync(path.join(pics, x.f)); count--; }
    return count;
  }
  async function savePic(b) {
    if (!(await opened())) fail('Launching is not open yet.'); if (!b.length || b.length > MAX_IMG) fail('The picture is too large.', 413); if (!kind(b)) fail('Use a WebP or JPEG picture.');
    const h = crypto.createHash('sha256').update(b).digest('hex'), f = path.join(pics, h); if (!fs.existsSync(f)) { if (tidy() >= MAX_FILES) fail('Too many pictures were uploaded today. Try again later.', 503); fs.writeFileSync(f, b, { mode: 0o600 }); count++; } return { img: h };
  }
  function pic(h) { if (!/^[0-9a-f]{64}$/.test(h)) return null; if (hidden().some((t) => S?.coins[t]?.img === h)) return null; try { const b = fs.readFileSync(path.join(pics, h)); return { b, type: kind(b) }; } catch { return null; } }
  /** Owner: take a coin off the lists and drop its picture and text. Holders can still trade it on its own page. */
  async function hide(token, on) { const c = await get(token), l = hidden().filter((x) => x !== lc(c.token)); if (on) l.push(lc(c.token)); write('hidden.json', l); homeAt = 0; return { hidden: l }; }
  return { home, coin, quote, tx, receipt, savePic, pic, hide, hidden, sync, MAX_IMG };
}
