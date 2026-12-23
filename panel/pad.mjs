// The launchpad contracts, step by step from the owner's wallet:
//   1 deploy   the Caelum contract goes on chain. Launching stays closed, because no coin can start before the pool guard is set.
//   2 publish  the exact compiler input goes to Sourcify, which rebuilds it and compares it with the chain.
//   3 open     the owner sets the pool guard once. That is what opens launching, so it needs a link to an outside review.
// The server never holds a key. A deploy only counts when the transaction carries exactly the bytecode in contracts.json.
import fs from 'node:fs';
import { ethers } from 'ethers';

export const ART = JSON.parse(fs.readFileSync(new URL('contracts.json', import.meta.url)));
export const POOL_MANAGER = '0x8366a39CC670B4001A1121B8F6A443A643e40951';
export const GOAL = ethers.parseEther('4'), WINDOW = 72 * 3600, CHAIN_ID = 4663;
export const PAD = new ethers.Interface(ART.Caelum.abi);
const lc = (a) => String(a || '').toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const deployData = (treasury) => ethers.concat([ART.Caelum.bytecode, PAD.encodeDeploy([POOL_MANAGER, treasury, GOAL, WINDOW])]);
/** The pool guard's address must carry only Uniswap v4's beforeInitialize bit, so its salt is searched for. */
export function hookSalt(pad) {
  const init = ethers.keccak256(ethers.concat([ART.CaelumHook.bytecode, new ethers.Interface(ART.CaelumHook.abi).encodeDeploy([pad])]));
  for (let i = 0; ; i++) {
    const salt = ethers.zeroPadValue(ethers.toBeHex(i), 32), hook = ethers.getCreate2Address(pad, salt, init);
    if ((BigInt(hook) & 0x3fffn) === 0x2000n) return { salt, hook };
  }
}

export function padSteps({ provider, read, write, log, again, isOwner, sourcify = process.env.SOURCIFY ?? 'https://sourcify.dev/server' }) {
  const state = () => read('pad.json', { address: '', tx: '', hook: '', openTx: '', review: '', match: '', verifyError: '' });
  const save = (v) => { const s = { ...state(), ...v }; write('pad.json', s); return s; };
  const gasFor = async (tx) => '0x' + ((await again(() => provider.estimateGas(tx))) * 12n / 10n).toString(16);
  const pad = (a) => new ethers.Contract(a, PAD, provider);
  const receipt = async (hash) => {
    if (!/^0x[0-9a-f]{64}$/.test(lc(hash))) throw new Error('That is not a transaction hash.');
    for (let i = 0; i < 12; i++) { const r = await provider.getTransactionReceipt(hash).catch(() => null); if (r) return r; await sleep(2500); }
    throw new Error('Transaction not found yet. Try again in a few seconds.');
  };

  async function deployTx(me) {
    if (state().address) throw new Error('The launchpad is already deployed: ' + state().address);
    const data = deployData(ethers.getAddress(me)), gas = await gasFor({ from: me, data });
    const price = BigInt(await again(() => provider.send('eth_gasPrice', [])));
    return { tx: { data, value: '0x0', gas }, costEth: ethers.formatEther(BigInt(gas) * price), treasury: ethers.getAddress(me) };
  }
  async function record(hash, me) {
    if (state().address) return state();
    const rc = await receipt(hash), tx = await again(() => provider.getTransaction(hash));
    if (rc.status !== 1 || !rc.contractAddress) throw new Error('That transaction did not deploy a contract. Only gas was used.');
    if (!isOwner(tx.from)) throw new Error('That contract was not deployed by the owner wallet.');
    if (lc(tx.data) !== lc(deployData(ethers.getAddress(tx.from)))) throw new Error('That transaction does not carry the Caelum contract from this version. It was not recorded.');
    log('ok', `Launchpad deployed: ${rc.contractAddress} (launching still closed)`);
    save({ address: ethers.getAddress(rc.contractAddress), tx: lc(hash) });
    verify().catch(() => {});
    return state();
  }
  let running = null;
  const verify = () => running ||= (async () => {
    const s = state(); if (!s.address) throw new Error('Deploy the launchpad first.');
    if (s.match || !sourcify) return s;
    const ask = async (p, o = {}) => { const r = await fetch(sourcify + p, { ...o, headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000) }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
    try {
      const seen = async () => (await ask(`/v2/contract/${CHAIN_ID}/${s.address}`)).j.match || '';
      let m = await seen(), err = '';
      if (!m) {
        const r = await ask(`/v2/verify/${CHAIN_ID}/${s.address}`, { method: 'POST', body: JSON.stringify({ stdJsonInput: ART.input, compilerVersion: ART.compiler, contractIdentifier: 'src/Caelum.sol:Caelum', creationTransactionHash: s.tx }) });
        if (r.s !== 202 && r.s !== 409) throw new Error(r.j.message || 'Sourcify answered ' + r.s);
        for (let i = 0; i < 20 && !m && !err; i++) { await sleep(3000); m = await seen(); if (!m && r.j.verificationId) { const q = await ask('/v2/verify/' + r.j.verificationId); if (q.j.isJobCompleted && q.j.error) err = q.j.error.message || 'no match'; } }
        if (!m) throw new Error(err || 'still working, try again later');
      }
      log('ok', `Source code published on Sourcify (${m})`); return save({ match: m, verifyError: '' });
    } catch (e) { const t = String(e.message || e).slice(0, 160); log('bad', 'Source code not published yet: ' + t); return save({ verifyError: t }); }
  })().finally(() => { running = null; });

  async function openTx({ review }, me) {
    const s = state(), link = String(review || '').trim(); if (!s.address) throw new Error('Deploy the launchpad first.');
    if (!/^https:\/\/[^\s"'<>]+\.[^\s"'<>]+$/.test(link)) throw new Error('Paste the https link to the outside review. The site promises one before launching opens.');
    if ((await again(() => pad(s.address).hook())) !== ethers.ZeroAddress) throw new Error('Launching is already open.');
    const { salt, hook } = hookSalt(s.address), data = PAD.encodeFunctionData('setHook', [salt]);
    save({ review: link });
    return { hook, tx: { to: s.address, data, value: '0x0', gas: await gasFor({ from: me, to: s.address, data }) } };
  }
  async function recordOpen(hash) {
    const s = state(); if (!s.address) throw new Error('Deploy the launchpad first.');
    const rc = await receipt(hash); if (rc.status !== 1 || lc(rc.to) !== lc(s.address)) throw new Error('That transaction did not open the launchpad.');
    const hook = await again(() => pad(s.address).hook()); if (hook === ethers.ZeroAddress) throw new Error('Launching is still closed on chain.');
    log('ok', 'Launching opened, pool guard ' + hook); return save({ hook, openTx: lc(hash) });
  }
  /** What the chain says right now, for the panel and the proof page. */
  async function live() {
    const s = state(); if (!s.address) return { ...s, deployed: false, open: false };
    const c = pad(s.address), [code, goal, window, manager, owner, treasury, hook, coins] = await again(() => Promise.all([provider.getCode(s.address), c.goal(), c.window(), c.manager(), c.owner(), c.treasury(), c.hook(), c.coinCount()]));
    return { ...s, deployed: code !== '0x', rulesOk: goal === GOAL && Number(window) === WINDOW && lc(manager) === lc(POOL_MANAGER), owner, treasury, open: hook !== ethers.ZeroAddress, coins: Number(coins) };
  }
  return { state, deployTx, record, verify, openTx, recordOpen, live };
}
