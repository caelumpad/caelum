// Read-only test of panel.mjs on Robinhood Chain mainnet, against a copy of config.js. Sends nothing.
import fs from 'node:fs';
import { ethers } from 'ethers';
import os from 'node:os'; import path from 'node:path';
if (!process.env.PANEL_DIR) { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cap-')); process.env.PANEL_DIR = process.env.SITE_DIR = d; fs.copyFileSync(new URL('../site/config.js', import.meta.url), d + '/config.js'); }
const X = await import('./panel.mjs');
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const err = async (f) => { try { await f(); return ''; } catch (e) { return e.message; } };
const w = ethers.Wallet.createRandom(), other = ethers.Wallet.createRandom();
ok(X.claimOpen(), 'panel starts unclaimed');
let n = X.authNonce(w.address); ok(/Caelum owner panel/.test(n.message), 'sign-in message names Caelum');
const v = X.authVerify(w.address, n.nonce, await w.signMessage(n.message)); ok(X.sessionOk(v.token), 'first wallet claims the panel');
ok(/not the owner/.test(await err(() => X.authNonce(other.address))), 'another wallet is refused');
n = X.authNonce(w.address); ok(/does not match/.test(await err(() => X.authVerify(w.address, n.nonce, '0x' + '11'.repeat(65)))), 'bad signature refused');
ok(!X.sessionOk('s.fake'), 'fake session refused');
const px = await X.ethUsd(); ok(px > 500 && px < 20000, 'ETH price from the Robinhood Chain ETH/USDG pool: $' + px.toFixed(2));
ok(/Post the CA first/.test(await err(() => X.ownerBuyQuote('10', w.address))), 'buyback before the CA is refused');
ok(/not a contract address/.test(await err(() => X.saveToken({ ca: '0x123' }))), 'bad CA refused');
ok(/no contract/.test(await err(() => X.saveToken({ ca: w.address }))), 'a wallet address is refused as CA');
const CA = '0x05dddb64884da33c6fbe856bf8ee146bad96a83a';
const r = await X.saveToken({ ca: CA });
ok(r.config.pool && r.config.pool.poolId, 'Pons v3 pool found for a real ETH-paired launch');
ok(/ticker is/.test(r.warn || ''), 'warns when the ticker is not CAELUM: ' + r.warn);
const cfg = fs.readFileSync(process.env.SITE_DIR + '/config.js', 'utf8');
ok(cfg.includes(`ca: '${ethers.getAddress(CA)}'`) && cfg.includes("ticker: 'CAELUM'") && cfg.includes('goalEth'), 'config.js gets the CA and keeps every other rule');
for (const usd of ['5', '10', '50']) {
  const q = await X.ownerBuyQuote(usd, w.address);
  ok(+q.tokens > 0 && q.tx.to === '0x8876789976dEcBfCbBbe364623C63652db8C0904' && Math.abs(q.usd / +q.eth - px) < 1, `$${usd} = ${(+q.eth).toFixed(6)} ETH at $${q.ethUsd.toFixed(2)} -> ~${Math.round(+q.tokens).toLocaleString()} burned, dry run passed`);
}
ok(/At most \$500/.test(await err(() => X.ownerBuyQuote('900', w.address))), 'over the $500 cap refused');
ok(/Enter an amount/.test(await err(() => X.ownerBuyQuote('abc', w.address))), 'non-number refused');
ok(/holds 0/.test(await err(() => X.ownerDevBurnTx(w.address))), 'dev burn with an empty wallet explains why');
ok(/not a transaction hash/.test(await err(() => X.ownerRecord('0x12'))), 'bad hash refused');
const rec = await err(() => X.ownerRecord('0x671de5db8ff022043e78c26676fa5fa9fb592455a76b6326c9a34ecd306a73ef'));
ok(/not sent by the owner|No .* went to/.test(rec), 'a burn sent by someone else is not counted: ' + rec);
// Pons v2, which LOCKEY uses: a coin on its curve and one already in its pool. Every transaction is dry-run in full, nothing is sent.
const rpc = new ethers.JsonRpcProvider(process.env.PANEL_RPC || 'https://rpc.mainnet.chain.robinhood.com', 4663, { staticNetwork: true }), T = ethers.id('Transfer(address,address,uint256)'), DEAD = '0x' + '0'.repeat(36) + 'dead';
const dry = async (from, tx, lend) => { const c = (await rpc.send('eth_simulateV1', [{ blockStateCalls: [{ ...(lend && { stateOverrides: { [from]: { balance: '0x56bc75e2d63100000' } } }), calls: [{ from, ...tx }] }] }, 'latest']))[0].calls[0]; return { ok: c.status === '0x1', dead: c.logs.filter((l) => l.topics[0] === T && l.topics[2]?.toLowerCase().endsWith(DEAD.slice(2))).reduce((a, l) => a + BigInt(l.data), 0n) }; };
for (const [ca, want] of [[process.env.V2_CURVE || '0x8A3A17DEA6B38C8b2c46aa79573d64071cf157c2', /v2/], [process.env.V2_POOL || '0xba082bc1b1c1ce001d19e48a1b103af22e0532ce', /v2 pool/], ['0x52D82Bb3E3C4aedBA836F84EC92011c650be56b9', /v2/]]) {
  const s = await X.saveToken({ ca }); ok(want.test(s.config.pool?.venue || ''), `a LOCKEY-style launch is recognised: ${s.config.pool?.venue}`);
  const q = await X.ownerBuyQuote('10', w.address), d = await dry(w.address, q.tx, true); ok(d.ok && d.dead > 0n && d.dead * 100n >= ethers.parseEther(q.tokens) * 95n, `$10 buyback on the ${q.venue}: ~${Math.round(+q.tokens).toLocaleString('en-US')} go straight to 0x…dEaD, fee ${q.feePct}%`);
  const tok = new ethers.Contract(ca, ['function balanceOf(address) view returns (uint256)'], rpc), top = await rpc.getBlockNumber(), logs = await rpc.getLogs({ address: ca, topics: [T], fromBlock: Math.max(0, top - 3000000), toBlock: top }); let h = '';
  for (const l of logs.reverse().slice(0, 60)) { const a = ethers.getAddress('0x' + l.topics[2].slice(26)); if (a.toLowerCase() !== DEAD && (await rpc.getCode(a)) === '0x' && (await tok.balanceOf(a)) > 0n) { h = a; break; } }
  if (!h) { console.log('SKIP dev burn on this coin: no wallet holds it right now'); continue; }
  const b = await X.ownerDevBurnTx(h), all = await tok.balanceOf(h), e = await dry(h, b.tx, true); ok(e.ok && e.dead === all, `dev burn all: a real holder's whole balance (${Math.round(+b.amount).toLocaleString('en-US')}) reaches 0x…dEaD`);
}
await X.saveToken({ ca: '' }); ok(fs.readFileSync(process.env.SITE_DIR + '/config.js', 'utf8').includes("ca: ''"), 'removing the CA clears it from the site');
const st = await X.status(); ok(st.owner === w.address.toLowerCase() && st.ethUsd > 0 && st.config.symbol === 'CAELUM', 'status ok');
process.exit();
