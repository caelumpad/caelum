// PANEL_RPC=... node test-pad.mjs : the launchpad steps against Robinhood Chain's real state. Everything is simulated, nothing is sent.
import http from 'node:http';
import { createRequire } from 'node:module';
import { ethers } from 'ethers';
import { ART, PAD, POOL_MANAGER, GOAL, WINDOW, deployData, hookSalt, padSteps } from './pad.mjs';
let bad = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) bad++; };
const err = async (f) => { try { await f(); return ''; } catch (e) { return e.message; } };
const E = ethers.parseEther, hex = (n) => '0x' + BigInt(n).toString(16), lc = (a) => a.toLowerCase();

// 1. the published source rebuilds to the same bytecode
try {
  const solc = createRequire(new URL('../contracts/build.cjs', import.meta.url))('solc');
  const o = JSON.parse(solc.compile(JSON.stringify(ART.input)));
  ok('0x' + o.contracts['src/Caelum.sol'].Caelum.evm.bytecode.object === ART.Caelum.bytecode, 'the source sent to Sourcify rebuilds to exactly the deployed bytecode');
} catch (e) { ok(false, 'rebuild: ' + e.message); }

// 2. deploy, open, launch, trade and graduate on top of the live chain state
const rpc = new ethers.JsonRpcProvider(process.env.PANEL_RPC || 'https://rpc.mainnet.chain.robinhood.com', 4663, { staticNetwork: true });
const [owner, a, b] = [1, 2, 3].map((i) => ethers.computeAddress(ethers.id('caelum-sim-' + i)));
const pad = ethers.getCreateAddress({ from: owner, nonce: 0 }), { salt, hook } = hookSalt(pad), token = ethers.getCreateAddress({ from: pad, nonce: 2 });
const f = (n, args) => PAD.encodeFunctionData(n, args), call = (from, data, value = 0n, to = pad) => ({ from, ...(to ? { to } : {}), data, value: hex(value) });
const ERC = new ethers.Interface(['function approve(address,uint256) returns (bool)']);
const calls = [
  call(owner, deployData(owner), 0n, null), call(a, f('launch', ['Early', 'EARLY', '', 0])), call(owner, f('setHook', [salt])),
  call(a, f('launch', ['Morning Star', 'STAR', '{"d":"First light"}', 0]), E('0.5')), call(b, f('buy', [token, 0]), E('1')),
  call(a, f('sell', [token, E('50000000'), 0])), call(b, f('buy', [token, 0]), E('5')), call(b, f('stateOf', [token])), call(b, f('coins', [token])),
  call(a, f('swap', [token, 0, 0]), E('0.1')), call(b, ERC.encodeFunctionData('approve', [pad, E('1000000')]), 0n, token), call(b, f('swap', [token, E('1000000'), 0])), call(a, f('collect', [token])), call(a, f('withdraw', [])),
];
const r = (await rpc.send('eth_simulateV1', [{ blockStateCalls: [{ stateOverrides: Object.fromEntries([owner, a, b].map((x) => [x, { balance: hex(E('100')) }])), calls }] }, 'latest']))[0].calls;
const good = (i) => r[i].status === '0x1';
ok(good(0), `deploys on Robinhood Chain (gas ${Number(r[0].gasUsed).toLocaleString('en-US')})`);
ok(!good(1), 'before opening, the contract refuses every launch');
ok(good(2) && lc(r[2].logs[0].data).endsWith(lc(hook).slice(2)), 'the mined salt gives a valid pool guard');
ok(good(3) && good(4) && good(5), 'launch, buy and sell work');
const names = r[6].logs.filter((l) => lc(l.address) === lc(pad)).map((l) => PAD.parseLog(l)?.name);
ok(good(6) && names.includes('Laurel') && names.includes('PoolOpened'), `the buy that reaches 4 ETH opens a pool on the live Uniswap v4 PoolManager (gas ${Number(r[6].gasUsed).toLocaleString('en-US')})`);
ok(BigInt(r[7].returnData) === 3n, 'the coin is in its pool');
ok(good(9) && good(10) && good(11), `after the laurel the launchpad buys and sells in the live pool (gas ${Number(r[9].gasUsed).toLocaleString('en-US')} and ${Number(r[11].gasUsed).toLocaleString('en-US')})`);
ok(good(12) && good(13), 'pool fees are collected and the creator withdraws them');

// 3. the panel records only a real Caelum deploy by the owner (fake node)
{
  let tx = null, rcTo = null, opened = false; const word = (v) => ethers.zeroPadValue(ethers.toBeHex(v), 32), H = '0x' + 'ab'.repeat(32), Z = '0x' + '0'.repeat(64);
  const answer = (m, p) => {
    if (m === 'eth_chainId') return '0x1237'; if (m === 'eth_blockNumber') return '0x10'; if (m === 'eth_estimateGas') return '0x500000'; if (m === 'eth_gasPrice') return '0x5f5e100'; if (m === 'eth_getCode') return '0x60';
    if (m === 'eth_getBlockByNumber') return null; if (m === 'eth_maxPriorityFeePerGas') return '0x0';
    if (m === 'eth_getTransactionReceipt') return { transactionHash: H, transactionIndex: '0x0', blockHash: H, blockNumber: '0x1', from: tx.from, to: rcTo, contractAddress: rcTo ? null : pad, cumulativeGasUsed: '0x1', gasUsed: '0x1', effectiveGasPrice: '0x1', logs: [], logsBloom: '0x' + '0'.repeat(512), status: '0x1', type: '0x2' };
    if (m === 'eth_getTransactionByHash') return { hash: H, blockHash: H, blockNumber: '0x1', transactionIndex: '0x0', from: tx.from, to: null, nonce: '0x0', gas: '0x1', gasPrice: '0x1', value: '0x0', input: tx.data, chainId: '0x1237', type: '0x0', r: '0x' + '11'.repeat(32), s: '0x' + '11'.repeat(32), v: '0x1b' };
    if (m === 'eth_call') { const n = PAD.parseTransaction({ data: p[0].data || p[0].input }).name; return { goal: word(GOAL), window: word(WINDOW), manager: ethers.zeroPadValue(POOL_MANAGER, 32), owner: ethers.zeroPadValue(owner, 32), treasury: ethers.zeroPadValue(owner, 32), hook: opened ? ethers.zeroPadValue(hook, 32) : Z, coinCount: word(0) }[n]; }
    return null;
  };
  const srv = http.createServer((q, s) => { let t = ''; q.on('data', (d) => t += d).on('end', () => { const j = JSON.parse(t), one = (x) => ({ jsonrpc: '2.0', id: x.id, result: answer(x.method, x.params) }); s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(Array.isArray(j) ? j.map(one) : one(j))); }); });
  await new Promise((k) => srv.listen(0, '127.0.0.1', k));
  const files = {}, provider = new ethers.JsonRpcProvider('http://127.0.0.1:' + srv.address().port, 4663, { staticNetwork: true, cacheTimeout: -1 });
  const P = padSteps({ provider, read: (k, d) => files[k] || d, write: (k, v) => { files[k] = v; }, log() {}, again: (g) => g(), isOwner: (x) => lc(x) === lc(owner), sourcify: '' });
  const q = await P.deployTx(owner); ok(q.tx.data === deployData(owner) && !q.tx.to && +q.costEth > 0, 'the panel prepares the deploy with the owner as fee wallet');
  ok(/Deploy the launchpad first/.test(await err(() => P.openTx({ review: 'https://a.b/c' }, owner))), 'opening before deploying is refused');
  tx = { from: a, data: deployData(a) }; ok(/not deployed by the owner/.test(await err(() => P.record(H))), 'a deploy by another wallet is refused');
  tx = { from: owner, data: deployData(a) }; ok(/does not carry/.test(await err(() => P.record(H))), 'a deploy with a different fee wallet or code is refused');
  tx = { from: owner, data: deployData(owner) }; ok((await P.record(H)).address === pad, 'the real deploy is recorded');
  let l = await P.live(); ok(l.deployed && l.rulesOk && !l.open, 'the panel reads the rules from the contract and shows launching as closed');
  ok(/outside review/.test(await err(() => P.openTx({ review: '' }, owner))), 'opening without a review link is refused');
  const o = await P.openTx({ review: 'https://example.com/review' }, owner); ok(o.hook === hook && o.tx.data === f('setHook', [salt]), 'opening sets the right pool guard');
  rcTo = pad; opened = true; await P.recordOpen(H); l = await P.live(); ok(l.open, 'after opening the panel shows it');
  srv.close();
}
console.log(bad ? `\n${bad} FAILED` : '\nall passed'); process.exit(bad ? 1 : 0);
