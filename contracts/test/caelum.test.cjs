// node test/caelum.test.cjs : the launchpad against the real Uniswap v4 PoolManager on an in-process chain.
const A = require('assert');
const { ethers } = require('ethers');
const { chain } = require('./chain.cjs');
const Curve = require('../../site/curve.js');

const E = (n) => ethers.parseEther(String(n));
const f = (w) => Number(ethers.formatEther(w));
const HOURS = 3600;
let passed = 0;
const ok = (c, m) => { A(c, m); passed++; console.log('PASS', m); };
const fails = async (p, re, m) => { try { await p; } catch (e) { A(e.revert, m + ' (expected a revert, got ' + e.message + ')'); A(re.test(e.message), m + ' (reverted with: ' + e.message + ')'); passed++; console.log('PASS', m); return; } A.fail(m + ' (did not revert)'); };
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, `${m} (${a} vs ${b})`);

const salts = {};
async function setup(t, opts = {}) {
  const [deployer, treasury, creator, alice, bob, carol, dave] = ['deployer', 'treasury', 'creator', 'alice', 'bob', 'carol', 'dave'].map(t.wallet);
  for (const w of [deployer, treasury, creator, alice, bob, carol, dave]) await t.fund(w.address, E(1000));
  const pm = await t.deploy(deployer, 'PoolManager', [deployer.address]);
  const pad = await t.deploy(deployer, 'Caelum', [pm.address, treasury.address, opts.goal || E(4), opts.window || 72 * HOURS]);
  // mine a salt so the hook address carries only the beforeInitialize bit
  const init = ethers.keccak256(t.out.CaelumHook.bytecode + t.iface.CaelumHook.encodeDeploy([pad.address]).slice(2));
  let salt = salts[init], i = 0;                    // the same address needs the same salt, so it is searched for once
  if (!salt) for (;; i++) { salt = ethers.zeroPadValue(ethers.toBeHex(i), 32); if ((BigInt(ethers.getCreate2Address(pad.address, salt, init)) & 0x3fffn) === 0x2000n) break; }
  salts[init] = salt;
  return { deployer, treasury, creator, alice, bob, carol, dave, pm, pad, salt };
}
async function launch(t, s, name = 'Morning Star', sym = 'STAR', value = 0n) {
  const r = await s.pad.launch(s.creator, name, sym, '{"d":"hello"}', 0, { value });
  const ev = s.pad.logs(r).find((l) => l.name === 'Launched');
  return t.at('CaelumToken', ev.args.token);
}

(async () => {
  // ------------------------------------------------------------------ setup and launch rules
  {
    const t = await chain(); const s = await setup(t);
    await fails(s.pad.launch(s.creator, 'X', 'X', '', 0), /not open yet/, 'nobody can launch before the pool guard is set');
    await fails(s.pad.setHook(s.alice, s.salt), /owner only/, 'only the owner sets the pool guard');
    await fails(s.pad.setHook(s.deployer, ethers.ZeroHash), /wrong hook address/, 'a hook without the right permission bits is refused');
    await s.pad.setHook(s.deployer, s.salt);
    await fails(s.pad.setHook(s.deployer, s.salt), /already set/, 'the pool guard can be set only once');
    await fails(s.pad.launch(s.creator, '', 'X', '', 0), /name 1-32/, 'empty name refused');
    await fails(s.pad.launch(s.creator, 'A'.repeat(33), 'X', '', 0), /name 1-32/, 'name over 32 characters refused');
    await fails(s.pad.launch(s.creator, 'Name', 'TOOLONGTICK', '', 0), /ticker 1-10/, 'ticker over 10 characters refused');
    const tok = await launch(t, s);
    ok((await tok.totalSupply()) === E(1e9), 'supply is 1,000,000,000');
    ok((await tok.balanceOf(s.pad.address)) === E(1e9), 'the whole supply starts on the curve');
    ok(Number(await s.pad.stateOf(tok.address)) === 1, 'a new coin is on the curve');
    await fails(s.pad.launch(s.creator, 'Name', 'OK', 'x'.repeat(1201), 0), /info too long/, 'info over 1200 bytes refused');
    const c = await s.pad.coins(tok.address);
    ok(Number(c.deadline) === t.S.now + 72 * HOURS, 'the clock is exactly 72 hours');
    ok(c.creator === s.creator.address, 'creator recorded');
  }

  // ------------------------------------------------------------------ curve matches the site rehearsal
  {
    const t = await chain(); const s = await setup(t); await s.pad.setHook(s.deployer, s.salt);
    const tok = await launch(t, s, 'Morning Star', 'STAR', E(0.5));
    const js = Curve({ supply: 1e9, curveTokens: 8e8, poolTokens: 2e8, goalEth: 4, feePct: 1 });
    js.buy('creator', 0.5);
    near(f(await tok.balanceOf(s.creator.address)), js.wal('creator').tokens, 1e-3, 'first buy in the launch gets the same coins as the site rehearsal');
    await s.pad.buy(s.alice, tok.address, 0, { value: E(1) }); js.buy('alice', 1);
    await s.pad.buy(s.bob, tok.address, 0, { value: E(0.3) }); js.buy('bob', 0.3);
    near(f(await tok.balanceOf(s.alice.address)), js.wal('alice').tokens, 1e-3, 'alice gets the same coins as the rehearsal');
    near(f(await tok.balanceOf(s.bob.address)), js.wal('bob').tokens, 1e-3, 'bob gets the same coins as the rehearsal');
    const before = await t.balance(s.alice.address);
    const half = (await tok.balanceOf(s.alice.address)) / 2n;
    const [q, took] = await s.pad.quoteSell(tok.address, s.alice.address, half);
    ok(took === half, 'a sale under the limit takes exactly the coins offered');
    await s.pad.sell(s.alice, tok.address, half, q);
    const got = f((await t.balance(s.alice.address)) - before);
    const r = js.sell('alice', js.wal('alice').tokens / 2);
    near(got, r.eth, 1e-9, 'selling pays the same ETH as the rehearsal');
    ok(got === f(q), 'quoteSell matches what the seller receives');
    near(f((await s.pad.coins(tok.address)).raised), js.s.raised, 1e-9, 'ETH on the curve matches the rehearsal');
    const [qc] = await s.pad.quoteBuy(tok.address, E(0.2));
    const b0 = await tok.balanceOf(s.carol.address);
    await s.pad.buy(s.carol, tok.address, qc, { value: E(0.2) });
    ok((await tok.balanceOf(s.carol.address)) - b0 === qc, 'quoteBuy matches what the buyer receives');
    await fails(s.pad.buy(s.dave, tok.address, E(1e9), { value: E(0.1) }), /price moved/, 'a buy below the minimum coins is refused');
    await fails(s.pad.sell(s.carol, tok.address, qc, E(100)), /price moved/, 'a sell below the minimum ETH is refused');
    await fails(s.pad.sell(s.dave, tok.address, E(1), 0), /balance/, 'you cannot sell coins you do not have');
    // fees: 1% of every trade, 70% creator, 30% treasury
    const vol = 0.5 + 1 + 0.3 + f(q) / 0.99 + 0.2;
    near(f(await s.pad.owed(s.creator.address)) + f(await s.pad.owed(s.treasury.address)), vol * 0.01, 1e-9, 'fees are exactly 1% of every trade');
    near(f(await s.pad.owed(s.creator.address)) / (f(await s.pad.owed(s.creator.address)) + f(await s.pad.owed(s.treasury.address))), 0.7, 1e-9, 'the creator gets 70% of fees');
    const cb = await t.balance(s.creator.address); const owed = await s.pad.owed(s.creator.address);
    await s.pad.withdraw(s.creator);
    ok((await t.balance(s.creator.address)) - cb === owed, 'the creator withdraws their fees');
    await fails(s.pad.withdraw(s.creator), /nothing owed/, 'fees cannot be withdrawn twice');
  }

  // ------------------------------------------------------------------ no wash trades, no early pool
  {
    const t = await chain(); const s = await setup(t); await s.pad.setHook(s.deployer, s.salt);
    const tok = await launch(t, s);
    await s.pad.buy(s.alice, tok.address, 0, { value: E(1) });
    await fails(tok.transfer(s.alice, s.bob.address, E(1)), /curve only/, 'coins cannot be sent between wallets before the laurel');
    await tok.approve(s.alice, s.bob.address, E(1));
    await fails(tok.transferFrom(s.bob, s.alice.address, s.bob.address, E(1)), /curve only/, 'coins cannot be pulled between wallets before the laurel');
    const early = await t.deploy(s.deployer, 'EarlyPool');
    await fails(early.open(s.bob, s.pm.address, await s.pad.poolKey(tok.address)), /./, 'nobody can open the coin pool before the laurel');
    await fails(s.pad.graduate(s.bob, tok.address), /not at the laurel/, 'graduate does nothing before the laurel');
    await fails(s.pad.collect(s.bob, tok.address), /no pool/, 'there are no pool fees before the laurel');
    await fails(t.send(s.bob, s.pad.address, '0x', E(1)), /use buy/, 'plain ETH sent to the launchpad is refused');
  }

  // ------------------------------------------------------------------ the laurel: pool opens and locks
  {
    const t = await chain(); const s = await setup(t); await s.pad.setHook(s.deployer, s.salt);
    const tok = await launch(t, s, 'Laurel', 'LRL', E(0.5));
    await s.pad.buy(s.alice, tok.address, 0, { value: E(2) });
    const bb = await t.balance(s.bob.address);
    const r = await s.pad.buy(s.bob, tok.address, 0, { value: E(5) });
    const spent = f(bb - (await t.balance(s.bob.address)));
    const c = await s.pad.coins(tok.address);
    ok(c.raised === E(4), 'the curve stops at exactly 4 ETH');
    ok((await tok.balanceOf(s.alice.address)) + (await tok.balanceOf(s.bob.address)) + (await tok.balanceOf(s.creator.address)) === E(8e8), 'all 800,000,000 curve coins are in buyers wallets');
    near(spent, (4 - 0.495 - 1.98) / 0.99, 1e-9, 'the last buyer pays only for the room left and gets the rest back');
    ok(Number(await s.pad.stateOf(tok.address)) === 3, 'the pool opens in the same transaction as the laurel');
    ok(s.pad.logs(r).some((l) => l.name === 'PoolOpened'), 'PoolOpened is emitted');
    ok(await tok.free(), 'the coin becomes a normal token at the laurel');
    await tok.transfer(s.alice, s.dave.address, E(10));
    ok((await tok.balanceOf(s.dave.address)) === E(10), 'coins move freely after the laurel');
    ok((await t.balance(s.pad.address)) >= (await s.pad.owed(s.creator.address)) + (await s.pad.owed(s.treasury.address)), 'the launchpad still holds every fee it owes');
    ok((await tok.balanceOf(s.pad.address)) === 0n, 'the launchpad keeps no coins after the pool opens');
    const dust = f(await tok.balanceOf('0x000000000000000000000000000000000000dEaD'));
    ok(dust < 300, 'only rounding dust is burned (' + dust.toFixed(2) + ' coins)');
    await fails(s.pad.buy(s.dave, tok.address, 0, { value: E(1) }), /not on the curve/, 'the curve is closed after the laurel');
    await fails(s.pad.graduate(s.dave, tok.address), /not at the laurel/, 'the pool cannot be opened twice');
    // trade on the real v4 pool, both ways
    const lastPrice = f(await s.pad.price(tok.address));
    near(lastPrice, 4 / 2e8, 1e-15, 'the curve ends at 4 ETH / 200,000,000 coins');
    const key = await s.pad.poolKey(tok.address);
    const sw = await t.deploy(s.deployer, 'Swapper', [s.pm.address]);
    const d0 = await tok.balanceOf(s.dave.address);
    await sw.swap(s.dave, key, true, E(0.1), { value: E(0.1) });
    const got = f((await tok.balanceOf(s.dave.address)) - d0);
    near(0.099 / got, lastPrice, lastPrice * 0.03, 'the pool opens at the last curve price');
    await tok.approve(s.dave, sw.address, ethers.MaxUint256);
    const e0 = await t.balance(s.dave.address);
    await sw.swap(s.dave, key, false, E(1e6));
    ok((await t.balance(s.dave.address)) > e0, 'the pool buys coins back for ETH');
    // locked for good: nobody else can pull the liquidity, and the launchpad has no function to remove it
    const early = await t.deploy(s.deployer, 'EarlyPool');
    await fails(early.pull(s.bob, s.pm.address, key, c.liquidity), /./, 'nobody can pull the pool liquidity');
    ok(!t.iface.Caelum.fragments.some((x) => x.type === 'function' && /remove|withdrawLiquidity|unlock$/i.test(x.name)), 'the launchpad has no way to remove liquidity');
    // pool fees go 70/30
    const co0 = await s.pad.owed(s.creator.address), tr0 = await s.pad.owed(s.treasury.address), ct0 = await tok.balanceOf(s.creator.address);
    await s.pad.collect(s.carol, tok.address);
    const ce = f((await s.pad.owed(s.creator.address)) - co0), te = f((await s.pad.owed(s.treasury.address)) - tr0);
    near(ce + te, 0.001, 1e-6, 'pool fees: 1% of the 0.1 ETH swap is collected');
    near(ce / (ce + te), 0.7, 1e-6, 'pool fees: creator gets 70% of the ETH');
    ok((await tok.balanceOf(s.creator.address)) > ct0, 'pool fees: creator gets 70% of the coin side too');
    const liq = (await s.pad.coins(tok.address)).liquidity;
    ok(liq === c.liquidity, 'collecting fees leaves the liquidity untouched');
    // the launchpad's own swap, so holders can always sell here after the laurel
    const hold = await t.balance(s.pad.address), owedAll = async () => (await s.pad.owed(s.creator.address)) + (await s.pad.owed(s.treasury.address)), ow = await owedAll();
    const c0 = await tok.balanceOf(s.carol.address), ce0 = await t.balance(s.carol.address);
    await s.pad.swap(s.carol, tok.address, 0, 0, { value: E(0.2) });
    const bought = (await tok.balanceOf(s.carol.address)) - c0;
    ok(bought > 0n && ce0 - (await t.balance(s.carol.address)) === E(0.2), 'after the laurel anyone can buy in the pool through the launchpad');
    await fails(s.pad.swap(s.carol, tok.address, bought, 0), /allowance/, 'selling in the pool needs the holder approval first');
    await tok.approve(s.carol, s.pad.address, bought);
    await fails(s.pad.swap(s.carol, tok.address, bought, E(1)), /price moved/, 'a pool sale below the minimum ETH is refused');
    const ce1 = await t.balance(s.carol.address);
    await s.pad.swap(s.carol, tok.address, bought, 0);
    const back = f((await t.balance(s.carol.address)) - ce1);
    // the 1% of coins kept as fee is the cheapest part of the sale, so this lands between 0.99 x 0.99 and 0.99
    ok(back >= 0.2 * 0.99 * 0.99 && back < 0.2 * 0.99, 'selling them back returns the ETH minus the pool fee both ways (' + back.toFixed(6) + ')');
    ok((await tok.balanceOf(s.carol.address)) === c0, 'exactly the coins sold left the wallet');
    ok((await t.balance(s.pad.address)) === hold && (await owedAll()) === ow && (await tok.balanceOf(s.pad.address)) === 0n, 'a pool trade never touches ETH or coins the launchpad holds');
    await fails(s.pad.swap(s.carol, tok.address, 1n, 0, { value: E(0.1) }), /not both/, 'ETH and coins together are refused');
    await fails(s.pad.swap(s.carol, tok.address, 0, 0), /not both/, 'an empty trade is refused');
    const early2 = await launch(t, s, 'Young', 'YNG');
    await fails(s.pad.swap(s.carol, early2.address, 0, 0, { value: E(0.1) }), /no pool/, 'the pool trade is closed before the laurel');
    await fails(s.pad.unlockCallback(s.carol, ethers.AbiCoder.defaultAbiCoder().encode(['uint8', 'address', 'address', 'uint256', 'uint256'], [2, tok.address, s.alice.address, 0, 1n])), /manager only/, 'nobody can call the pool callback directly');
  }

  // ------------------------------------------------------------------ the soft landing
  {
    const t = await chain(); const s = await setup(t); await s.pad.setHook(s.deployer, s.salt);
    const tok = await launch(t, s, 'Soft', 'SOFT', E(0.2));
    const js = Curve({ supply: 1e9, curveTokens: 8e8, poolTokens: 2e8, goalEth: 4, feePct: 1 });
    js.buy('creator', 0.2);
    await s.pad.buy(s.alice, tok.address, 0, { value: E(1) }); js.buy('alice', 1);
    await s.pad.buy(s.bob, tok.address, 0, { value: E(0.5) }); js.buy('bob', 0.5);
    // carol sells after the price rose: she gets her ETH back, keeps the coins left over, and has nothing in at the end
    await s.pad.buy(s.carol, tok.address, 0, { value: E(0.2) }); js.buy('carol', 0.2);
    await s.pad.buy(s.dave, tok.address, 0, { value: E(0.8) }); js.buy('dave', 0.8);
    const cc = await tok.balanceOf(s.carol.address);
    const cb = await t.balance(s.carol.address);
    const [cq, ctake] = await s.pad.quoteSell(tok.address, s.carol.address, cc);
    await s.pad.sell(s.carol, tok.address, cc, cq); js.sell('carol', js.wal('carol').tokens);
    const cgot = (await t.balance(s.carol.address)) - cb;
    ok(cgot === cq, 'quoteSell is exact when the limit applies');
    near(f(cgot), 0.2 * 0.99 * 0.99, 1e-9, 'before the laurel a wallet never takes out more than it put in');
    ok((await tok.balanceOf(s.carol.address)) === cc - ctake && ctake < cc, 'the coins over the limit stay in the wallet');
    near(f(cc - ctake), js.wal('carol').tokens, 1e-2, 'the site rehearsal leaves her the same coins');
    await fails(s.pad.sell(s.carol, tok.address, E(1), 0), /already took out|too small/, 'after that she cannot sell more until the laurel');
    // dave sells half
    const dh = (await tok.balanceOf(s.dave.address)) / 2n;
    await s.pad.sell(s.dave, tok.address, dh, 0); js.sell('dave', js.wal('dave').tokens / 2);
    t.S.now += 72 * HOURS - 10;
    await fails(s.pad.refund(s.alice, tok.address), /nothing to refund/, 'no refunds while the clock is running');
    t.S.now += 10;
    ok(Number(await s.pad.stateOf(tok.address)) === 4, 'the coin lands when 72 hours pass without the laurel');
    await fails(s.pad.buy(s.alice, tok.address, 0, { value: E(1) }), /time is up/, 'no buys after the clock runs out');
    await fails(s.pad.sell(s.alice, tok.address, E(1), 0), /time is up/, 'no sells after the clock runs out');
    const raised = (await s.pad.coins(tok.address)).raised;
    const land = js.land();
    const pct = [];
    let paid = 0n;
    for (const [w, n] of [[s.creator, 'creator'], [s.alice, 'alice'], [s.bob, 'bob'], [s.dave, 'dave']]) {
      const inn = await s.pad.net(tok.address, w.address);
      const b = await t.balance(w.address);
      await s.pad.refund(w, tok.address);
      const got = (await t.balance(w.address)) - b; paid += got;
      pct.push(f(got) / f(inn));
      near(f(got), land.paid[n], 1e-9, `${n} gets the same refund as the site rehearsal`);
    }
    ok(pct.every((p) => p === 1), 'every wallet gets back 100% of the ETH it still had in');
    const left = await s.pad.net(tok.address, s.carol.address);
    ok(raised - paid === left && (await s.pad.coins(tok.address)).raised === left, 'refunds are exact to the wei: only what the last wallet has not claimed is left (' + left + ' wei)');
    await fails(s.pad.refund(s.alice, tok.address), /nothing to refund/, 'a wallet cannot be refunded twice');
    ok(left < 10n, 'a wallet that already took its ETH out has nothing more to claim than rounding wei');
    if (left > 0n) await s.pad.refund(s.carol, tok.address);
    await fails(s.pad.refund(s.carol, tok.address), /nothing to refund/, 'and cannot claim again');
    await fails(s.pad.graduate(s.carol, tok.address), /not at the laurel/, 'a landed coin never opens a pool');
    // fees owed are still fully covered
    const owe = (await s.pad.owed(s.creator.address)) + (await s.pad.owed(s.treasury.address));
    ok((await t.balance(s.pad.address)) >= owe, 'after every refund the launchpad still holds every fee it owes');
    await s.pad.withdraw(s.creator); await s.pad.withdraw(s.treasury);
    ok((await t.balance(s.pad.address)) < 10n, 'after fees and refunds the launchpad is empty (dust ' + (await t.balance(s.pad.address)) + ' wei)');
  }

  // ------------------------------------------------------------------ re-entry and many coins
  {
    const t = await chain(); const s = await setup(t); await s.pad.setHook(s.deployer, s.salt);
    const tok = await launch(t, s, 'Guard', 'GRD');
    {
      const y = await t.deploy(s.deployer, 'Syncer'), z = await launch(t, s, 'Sync', 'SYNC');
      await y.go(s.bob, s.pm.address, s.pad.address, z.address, { value: E(5) });
      ok(Number(await s.pad.stateOf(z.address)) === 3, 'a last buyer who leaves the PoolManager synced cannot stop the pool from opening');
    }
    const g = await t.deploy(s.deployer, 'Greedy', [s.pad.address]);
    await g.buy(s.alice, tok.address, { value: E(1) });
    await s.pad.buy(s.bob, tok.address, 0, { value: E(1) });
    t.S.now += 72 * HOURS;
    const before = await t.balance(s.pad.address), gIn = await s.pad.net(tok.address, g.address);
    await g.refund(s.alice);
    const paidOut = before - (await t.balance(s.pad.address));
    ok(gIn > 0n && paidOut === gIn, 're-entering refund pays only once');
    ok((await s.pad.refundable(tok.address, s.bob.address)) > 0n, 'other wallets can still claim after an attack');
    // a second coin is independent
    const t2 = await launch(t, s, 'Second', 'TWO', E(0.1));
    ok(Number(await s.pad.stateOf(t2.address)) === 1 && Number(await s.pad.coinCount()) === 3, 'coins are independent; a new coin starts its own 72 hours');
    await s.pad.setTreasury(s.deployer, s.carol.address);
    ok((await s.pad.treasury()) === s.carol.address, 'owner can move the treasury');
    await fails(s.pad.setTreasury(s.alice, s.alice.address), /owner only/, 'only the owner moves the treasury');
  }

  // ------------------------------------------------------------------ one person, many wallets
  {
    // The attack that broke the first version: one wallet buys, a second pumps the price, the first sells the
    // profit, and the second still claims a refund. All in the last second, so nobody can react.
    const t = await chain(); const s = await setup(t); await s.pad.setHook(s.deployer, s.salt);
    const tok = await launch(t, s, 'Trap', 'TRAP');
    const both = async () => (await t.balance(s.bob.address)) + (await t.balance(s.carol.address));
    const a0 = await both(), v0 = await t.balance(s.alice.address);
    await s.pad.buy(s.alice, tok.address, 0, { value: E(1) });
    t.S.now += 72 * HOURS - 1;
    await s.pad.buy(s.bob, tok.address, 0, { value: E(1.2) });
    await s.pad.buy(s.carol, tok.address, 0, { value: E(1.6) });
    await s.pad.sell(s.bob, tok.address, await tok.balanceOf(s.bob.address), 0);
    t.S.now += 1;
    await s.pad.refund(s.carol, tok.address); await s.pad.refund(s.alice, tok.address);
    ok((await both()) < a0, 'two wallets of one person cannot take ETH out of a landing (they lose ' + f(a0 - (await both())).toFixed(4) + ' ETH in fees)');
    ok(v0 - (await t.balance(s.alice.address)) === E(0.01), 'the other buyer only pays the 1% fee');
  }
  {
    // Random trading by six wallets, eight coins. After every step the curve must hold what everyone has in.
    let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let steps = 0, sells = 0, capped = 0, landed = 0, laurels = 0;
    for (let r = 0; r < 8; r++) {
      const t = await chain(); const s = await setup(t); await s.pad.setHook(s.deployer, s.salt);
      const tok = await launch(t, s, 'Fuzz', 'FUZZ'), ws = [s.creator, s.alice, s.bob, s.carol, s.dave, s.treasury];
      const put = {}, out = {}; for (const w of ws) put[w.address] = out[w.address] = 0n;
      for (let i = 0; i < 40 && Number(await s.pad.stateOf(tok.address)) === 1; i++) {
        const w = ws[Math.floor(rnd() * ws.length)], bal = await tok.balanceOf(w.address), b0 = await t.balance(w.address);
        if (rnd() < 0.55 || bal === 0n) { await s.pad.buy(w, tok.address, 0, { value: BigInt(Math.floor(1 + rnd() * (r < 6 ? 3e8 : 9e8))) * 10n ** 9n + BigInt(i) }); put[w.address] += b0 - (await t.balance(w.address)); }
        else {
          const amt = rnd() < 0.4 ? bal : bal * BigInt(Math.floor(1 + rnd() * 999)) / 1000n, [q, k] = await s.pad.quoteSell(tok.address, w.address, amt);
          if (q === 0n) continue;
          await s.pad.sell(w, tok.address, amt, q); out[w.address] += (await t.balance(w.address)) - b0; sells++; if (k < amt) capped++;
        }
        steps++;
        let sum = 0n; for (const x of ws) sum += await s.pad.net(tok.address, x.address);
        A((await s.pad.coins(tok.address)).raised === sum || Number(await s.pad.stateOf(tok.address)) !== 1, 'curve ETH differs from what wallets have in');
        for (const x of ws) A(out[x.address] <= put[x.address], 'a wallet took out more than it put in');
      }
      if (Number(await s.pad.stateOf(tok.address)) === 3) { laurels++; continue; }
      t.S.now += 72 * HOURS; landed++;
      for (const w of ws) if ((await s.pad.net(tok.address, w.address)) > 0n) await s.pad.refund(w, tok.address);
      const owe = (await s.pad.owed(s.creator.address)) + (await s.pad.owed(s.treasury.address));
      A((await t.balance(s.pad.address)) === owe, 'after all refunds the launchpad must hold exactly the fees');
    }
    ok(capped > 0 && landed > 0 && laurels > 0, `random trading: ${steps} trades (${sells} sells, ${capped} at the limit), ${landed} landings, ${laurels} laurels, the curve always held exactly what wallets had in`);
  }

  // ------------------------------------------------------------------ gas
  {
    const t = await chain(); const s = await setup(t); await s.pad.setHook(s.deployer, s.salt);
    const tok = await launch(t, s, 'Gas', 'GAS', E(0.1));
    await s.pad.buy(s.alice, tok.address, 0, { value: E(0.5) });
    await s.pad.sell(s.alice, tok.address, E(1000), 0);
    await s.pad.buy(s.bob, tok.address, 0, { value: E(5) });
    console.log('\ngas:', Object.entries(t.S.gas).filter(([k]) => /launch|buy|sell/.test(k)).map(([k, v]) => k.replace('Caelum.', '') + ' ' + v.toLocaleString()).join(', '), '(the buy that reaches the laurel also opens the pool)');
  }
  console.log(`\nall ${passed} checks passed`);
})().catch((e) => { console.error('\nFAIL', e.message); process.exit(1); });
