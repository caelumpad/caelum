// Read-only test of panel.mjs on Robinhood Chain mainnet, against a copy of config.js. Sends nothing.
import fs from 'node:fs';
import { ethers } from 'ethers';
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
await X.saveToken({ ca: '' }); ok(fs.readFileSync(process.env.SITE_DIR + '/config.js', 'utf8').includes("ca: ''"), 'removing the CA clears it from the site');
const st = await X.status(); ok(st.owner === w.address.toLowerCase() && st.ethUsd > 0 && st.config.symbol === 'CAELUM', 'status ok');
process.exit();
