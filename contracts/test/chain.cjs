// A small in-process EVM (Cancun) for the contract tests. Signed transactions, zero gas price,
// so every ETH balance change in a test is exactly what the contracts moved.
const { VM } = require('@ethereumjs/vm');
const { Common, Chain, Hardfork } = require('@ethereumjs/common');
const { Block } = require('@ethereumjs/block');
const { FeeMarketEIP1559Transaction } = require('@ethereumjs/tx');
const { Address, Account, hexToBytes, bytesToHex } = require('@ethereumjs/util');
const { ethers } = require('ethers');
const out = require('../out/out.json');

exports.chain = async () => {
  const common = new Common({ chain: Chain.Mainnet, hardfork: Hardfork.Cancun });
  const vm = await VM.create({ common });
  const S = { now: 1_900_000_000, num: 1n, gas: {} };
  const iface = {};
  for (const n in out) iface[n] = new ethers.Interface(out[n].abi);
  const all = Object.values(iface);

  const wallet = (name) => new ethers.Wallet(ethers.id('caelum-test-' + name));
  const balance = async (a) => ((await vm.stateManager.getAccount(Address.fromString(a))) || { balance: 0n }).balance;
  const fund = async (a, wei) => {
    const ad = Address.fromString(a);
    const acc = (await vm.stateManager.getAccount(ad)) || new Account();
    acc.balance = wei;
    await vm.stateManager.putAccount(ad, acc);
  };
  const decode = (ret) => {
    const d = bytesToHex(ret);
    if (d.startsWith('0x08c379a0')) return ethers.AbiCoder.defaultAbiCoder().decode(['string'], '0x' + d.slice(10))[0];
    for (const i of all) { try { const e = i.parseError(d); if (e) return e.name; } catch {} }
    return d.length > 2 ? d.slice(0, 10) : 'revert';
  };
  const block = () => Block.fromBlockData({ header: { timestamp: BigInt(S.now), number: S.num++, gasLimit: 60_000_000n, baseFeePerGas: 0n } }, { common });

  async function send(w, to, data, value = 0n, label) {
    const acc = await vm.stateManager.getAccount(Address.fromString(w.address));
    const tx = FeeMarketEIP1559Transaction.fromTxData({ nonce: acc ? acc.nonce : 0n, maxFeePerGas: 0n, maxPriorityFeePerGas: 0n, gasLimit: 29_000_000n, to: to ? Address.fromString(to) : undefined, value, data: hexToBytes(data), chainId: 1n }, { common }).sign(hexToBytes(w.privateKey));
    const r = await vm.runTx({ tx, block: block(), skipBlockGasLimitValidation: true, skipBalance: false });
    if (r.execResult.exceptionError) { const e = new Error(decode(r.execResult.returnValue)); e.revert = true; throw e; }
    if (label) S.gas[label] = Math.max(S.gas[label] || 0, Number(r.totalGasSpent));
    return r;
  }
  async function view(to, data) {
    await vm.stateManager.checkpoint();
    try {
      const r = await vm.evm.runCall({ to: Address.fromString(to), caller: Address.fromString(ethers.ZeroAddress), data: hexToBytes(data), block: block(), gasLimit: 29_000_000n });
      if (r.execResult.exceptionError) { const e = new Error(decode(r.execResult.returnValue)); e.revert = true; throw e; }
      return bytesToHex(r.execResult.returnValue);
    } finally { await vm.stateManager.revert(); S.num--; }
  }
  const at = (name, address) => {
    const i = iface[name];
    const c = { address, i };
    for (const f of i.fragments.filter((x) => x.type === 'function')) {
      const fn = f.name;
      if (f.stateMutability === 'view' || f.stateMutability === 'pure') {
        c[fn] = async (...a) => { const r = i.decodeFunctionResult(f, await view(address, i.encodeFunctionData(f, a))); return r.length === 1 ? r[0] : r; };
      } else {
        // c.fn(wallet, args..., {value})
        c[fn] = async (w, ...a) => { let v = 0n; if (a.length && a[a.length - 1] && typeof a[a.length - 1] === 'object' && 'value' in a[a.length - 1] && !Array.isArray(a[a.length - 1])) v = a.pop().value; return send(w, address, i.encodeFunctionData(f, a), v, name + '.' + fn); };
      }
    }
    c.logs = (r) => r.receipt.logs.filter((l) => bytesToHex(l[0]).toLowerCase() === address.toLowerCase()).map((l) => { try { return i.parseLog({ topics: l[1].map(bytesToHex), data: bytesToHex(l[2]) }); } catch { return null; } }).filter(Boolean);
    return c;
  };
  async function deploy(w, name, args = []) {
    const data = out[name].bytecode + iface[name].encodeDeploy(args).slice(2);
    const r = await send(w, null, data);
    return at(name, r.createdAddress.toString());
  }
  return { vm, S, wallet, fund, balance, send, deploy, at, out, iface };
};
