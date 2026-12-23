// A throwaway JSON-RPC node over the in-process chain, so the website can be tested end to end with test wallets.
// It signs for its own test accounts and only listens on this computer. Used by test/live.cjs.
const http = require('http');
const { Address, bytesToHex } = require('@ethereumjs/util');
const { ethers } = require('ethers');
const { chain } = require('./chain.cjs');
const lc = (a) => String(a).toLowerCase(), hx = (n) => '0x' + BigInt(n).toString(16);

exports.devchain = async () => {
  const t = await chain(), names = ['owner', 'treasury', 'ana', 'ben', 'cara'], W = {}, by = {};
  for (const n of names) { W[n] = t.wallet(n); by[lc(W[n].address)] = W[n]; await t.fund(W[n].address, ethers.parseEther('50')); }
  const st = { block: 1, logs: [], rc: {}, blocks: {}, code: {} };
  const err = (e) => ({ code: 3, message: 'execution reverted: ' + e.message });
  async function dry(x) {
    const from = x.from || ethers.ZeroAddress, val = BigInt(x.value || 0);
    if (val > await t.balance(from)) throw new Error('insufficient funds');
    await t.vm.stateManager.checkpoint();
    try {
      if (by[lc(from)]) { const r = await t.send(by[lc(from)], x.to, x.data || x.input, val); return { ret: bytesToHex(r.execResult.returnValue), gas: Number(r.totalGasSpent) }; }
      return { ret: await t.at('Caelum', x.to) && await view(x), gas: 100000 };
    } finally { await t.vm.stateManager.revert(); }
  }
  async function view(x) { const r = await t.vm.evm.runCall({ to: Address.fromString(x.to), caller: Address.fromString(x.from || ethers.ZeroAddress), data: ethers.getBytes(x.data || x.input), gasLimit: 29000000n, block: { header: { number: BigInt(st.block), timestamp: BigInt(t.S.now), coinbase: Address.zero(), difficulty: 0n, prevRandao: new Uint8Array(32), gasLimit: 60000000n, baseFeePerGas: 0n, getBlobGasPrice: () => 1n } } }); if (r.execResult.exceptionError) throw new Error('call failed'); return bytesToHex(r.execResult.returnValue); }
  async function mine(from, to, data, value) {
    const w = by[lc(from)]; if (!w) throw new Error('unknown account'); t.S.now += 2; const n = ++st.block, h = ethers.id('tx' + n + from), bh = ethers.id('b' + n); st.blocks[n] = t.S.now;
    const base = { transactionHash: h, transactionIndex: '0x0', blockHash: bh, blockNumber: hx(n) };
    try {
      const r = await t.send(w, to, data, value), logs = r.receipt.logs.map((l, i) => ({ ...base, address: bytesToHex(l[0]), topics: l[1].map(bytesToHex), data: bytesToHex(l[2]), logIndex: hx(i), removed: false }));
      st.logs.push(...logs); st.rc[h] = { ...base, from, to: to || null, contractAddress: r.createdAddress ? r.createdAddress.toString() : null, cumulativeGasUsed: '0x1', gasUsed: hx(r.totalGasSpent), effectiveGasPrice: '0x1', logs, logsBloom: '0x' + '0'.repeat(512), status: '0x1', type: '0x2' };
    } catch (e) { if (!e.revert) throw e; st.rc[h] = { ...base, from, to, contractAddress: null, cumulativeGasUsed: '0x1', gasUsed: '0x1', effectiveGasPrice: '0x1', logs: [], logsBloom: '0x' + '0'.repeat(512), status: '0x0', type: '0x2' }; }
    return h;
  }
  const M = {
    eth_chainId: () => '0x1237', net_version: () => '4663', eth_blockNumber: () => hx(st.block), eth_gasPrice: () => '0x5f5e100', eth_maxPriorityFeePerGas: () => '0x0',
    eth_getBalance: async (a) => hx(await t.balance(a)), eth_getCode: async (a) => bytesToHex(await t.vm.stateManager.getContractCode(Address.fromString(a))),
    eth_getBlockByNumber: (n) => ({ number: n === 'latest' ? hx(st.block) : n, timestamp: hx(n === 'latest' ? t.S.now : st.blocks[Number(n)] || t.S.now) }),
    eth_getTransactionReceipt: (h) => st.rc[h] || null, eth_getLogs: (f) => st.logs.filter((l) => lc(l.address) === lc(f.address) && BigInt(l.blockNumber) >= BigInt(f.fromBlock) && BigInt(l.blockNumber) <= BigInt(f.toBlock)),
    eth_call: async (x) => by[lc(x.from)] ? (await dry(x)).ret : view(x), eth_estimateGas: async (x) => hx((await dry(x)).gas),
    eth_sendTransaction: (x) => mine(x.from, x.to, x.data, BigInt(x.value || 0)),
  };
  let line = Promise.resolve();                                                     // one request at a time: the chain has one state
  const one = (j) => line = line.catch(() => {}).then(async () => { const t1 = Date.now(); try { if (!M[j.method]) throw new Error('no ' + j.method); return { jsonrpc: '2.0', id: j.id, result: await M[j.method](...(j.params || [])) }; } catch (e) { return { jsonrpc: '2.0', id: j.id, error: err(e) }; } finally { if (process.env.DEVLOG && Date.now() - t1 > 150) console.log('  chain', j.method, Date.now() - t1 + 'ms'); } });
  const srv = http.createServer((q, s) => { let b = ''; q.on('data', (d) => b += d).on('end', async () => { const j = JSON.parse(b), r = Array.isArray(j) ? await Promise.all(j.map(one)) : await one(j); s.setHeader('content-type', 'application/json'); s.end(JSON.stringify(r)); }); });
  await new Promise((k) => srv.listen(0, '127.0.0.1', k));
  // PoolManager, launchpad and pool guard
  const pm = await t.deploy(W.owner, 'PoolManager', [W.owner.address]);
  const h = await mine(W.owner.address, null, t.out.Caelum.bytecode + t.iface.Caelum.encodeDeploy([pm.address, W.treasury.address, ethers.parseEther('4'), 72 * 3600]).slice(2), 0n), pad = st.rc[h].contractAddress;
  const init = ethers.keccak256(t.out.CaelumHook.bytecode + t.iface.CaelumHook.encodeDeploy([pad]).slice(2)); // Finding the salt takes seconds in plain JS, so the last answer is kept in out/ and only checked again.
  const good = (x) => (BigInt(ethers.getCreate2Address(pad, x, init)) & 0x3fffn) === 0x2000n, kept = require('path').join(__dirname, '../out/dev-salt.txt'); let salt = ''; try { salt = require('fs').readFileSync(kept, 'utf8').trim(); } catch {}
  if (!/^0x[0-9a-f]{64}$/.test(salt) || !good(salt)) { for (let i = 0; ; i++) { salt = ethers.zeroPadValue(ethers.toBeHex(i), 32); if (good(salt)) break; } require('fs').writeFileSync(kept, salt); }
  await mine(W.owner.address, pad, t.iface.Caelum.encodeFunctionData('setHook', [salt]), 0n);
  return { url: 'http://127.0.0.1:' + srv.address().port, t, W, pad: ethers.getAddress(pad), deployTx: h, skip: (s) => { t.S.now += s; st.blocks[++st.block] = t.S.now; }, close: () => srv.close() };
};
