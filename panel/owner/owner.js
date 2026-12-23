// Caelum owner panel (browser). Talks to the injected wallet (window.ethereum) directly: no keys leave the wallet.
(() => {
  'use strict';
  const CHAIN = '0x1237'; // Robinhood Chain 4663
  const CHAIN_ADD = { chainId: CHAIN, chainName: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://rpc.mainnet.chain.robinhood.com'], blockExplorerUrls: ['https://robinhoodchain.blockscout.com'] };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const short = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');
  const num = (v, d = 2) => { const n = Number(v); if (!isFinite(n)) return '—'; return n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : d }); };
  let KEY = sessionStorage.getItem('cl.key') || '';
  let WALLET = sessionStorage.getItem('cl.wallet') || '';
  let EXPLORER = 'https://robinhoodchain.blockscout.com';
  let SYM = 'CAELUM';
  let pendingBuy = null, pendingDev = null, busy = false;

  function msg(el, text, kind = '') { const m = $(el); if (!text) { m.hidden = true; return; } m.className = 'msg' + (kind ? ' ' + kind : ''); m.innerHTML = text; m.hidden = false; }
  const txLink = (h) => !/^0x[0-9a-fA-F]{64}$/.test(h) ? '' : `<a href="${EXPLORER}/tx/${h}" target="_blank" rel="noopener">${short(h)}</a>`;

  async function api(path, body) {
    const r = await fetch('/api/panel/' + path, { method: body ? 'POST' : 'GET', headers: Object.assign({ 'content-type': 'application/json', 'x-panel-path': location.pathname.replace(/\/+$/, '') }, KEY ? { 'x-panel-key': KEY } : {}), body: body ? JSON.stringify(body) : undefined });
    let j = {}; try { j = await r.json(); } catch { /* empty */ }
    if (r.status === 401 && KEY) { signOut('Your session ended. Connect the wallet again.'); throw new Error('Your session ended. Connect the wallet again.'); }
    if (!r.ok) throw new Error(j.error || `Request failed (${r.status}).`);
    return j;
  }
  const eth = () => { if (!window.ethereum) throw new Error('No wallet found in this browser. Open this page in a browser with MetaMask, Rabby or another EVM wallet.'); return window.ethereum; };
  function walletError(e) {
    if (e && (e.code === 4001 || /reject|denied|cancel/i.test(e.message || ''))) return 'You cancelled it in the wallet. Nothing was sent.';
    if (e && /insufficient funds/i.test(e.message || '')) return 'This wallet does not have enough ETH on Robinhood Chain for this amount plus gas.';
    return esc((e && (e.data && e.data.message || e.message)) || String(e));
  }
  async function onChain() {
    const w = eth(); const cur = await w.request({ method: 'eth_chainId' });
    if (String(cur).toLowerCase() === CHAIN) return;
    try { await w.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN }] }); }
    catch (e) { if (e && (e.code === 4902 || /unrecognized|not added|unknown chain/i.test(e.message || ''))) await w.request({ method: 'wallet_addEthereumChain', params: [CHAIN_ADD] }); else throw e; }
  }
  async function activeAccount() { const a = await eth().request({ method: 'eth_accounts' }); return (a && a[0]) || ''; }

  // ---------------------------------------------------------------- sign in
  async function connect() {
    if (busy) return; busy = true; $('connect').disabled = true; msg('gateErr', '');
    try {
      const accs = await eth().request({ method: 'eth_requestAccounts' });
      const wallet = accs && accs[0]; if (!wallet) throw new Error('The wallet returned no account.');
      $('connect').textContent = 'Sign the message in your wallet…';
      const n = await api('nonce', { wallet });
      const hexMsg = '0x' + Array.from(new TextEncoder().encode(n.message), (x) => x.toString(16).padStart(2, '0')).join('');
      const signature = await eth().request({ method: 'personal_sign', params: [hexMsg, wallet] });
      const v = await api('verify', { wallet, nonce: n.nonce, signature });
      KEY = v.token; WALLET = v.wallet; sessionStorage.setItem('cl.key', KEY); sessionStorage.setItem('cl.wallet', WALLET);
      showApp();
    } catch (e) { msg('gateErr', walletError(e), 'bad'); }
    finally { busy = false; $('connect').disabled = false; $('connect').textContent = 'Connect wallet'; }
  }
  function signOut(reason) {
    KEY = ''; WALLET = ''; sessionStorage.removeItem('cl.key'); sessionStorage.removeItem('cl.wallet');
    $('app').hidden = true; $('gate').hidden = false; $('who').hidden = true; $('signOut').hidden = true;
    if (reason) msg('gateErr', esc(reason), 'bad');
    loadOpen();
  }
  async function loadOpen() {
    try { const o = await api('open'); $('gateTxt').textContent = o.claimOpen ? 'No owner yet. The first wallet that connects and signs becomes the only owner of this panel. Connect the wallet you want to use.' : 'Connect the owner wallet and sign one message. Signing is free and sends nothing.'; } catch { /* keep default */ }
  }
  function showApp() {
    $('gate').hidden = true; $('app').hidden = false; $('who').hidden = false; $('signOut').hidden = false;
    $('whoTxt').textContent = short(WALLET); refresh();
  }

  // ---------------------------------------------------------------- status
  async function refresh() {
    try {
      const s = await api('status');
      EXPLORER = s.explorer || EXPLORER; SYM = (s.config && s.config.symbol) || SYM;
      document.querySelectorAll('.sym').forEach((e) => { e.textContent = SYM; });
      const ca = s.config && s.config.ca;
      $('sCa').innerHTML = ca ? `<a class="ca" href="${EXPLORER}/token/${ca}" target="_blank" rel="noopener">${short(ca)}</a>` : 'not set';
      if (document.activeElement !== $('ca')) $('ca').value = ca || '';
      $('caState').textContent = ca ? (s.config.pool ? 'Live on the ' + (s.config.pool.venue || 'Pons v3 pool') : 'Pons launch not confirmed yet') : 'Not posted yet';
      const burns = s.history || [], bought = burns.some((x) => x.kind === 'buyback'), dev = burns.some((x) => x.kind === 'devburn');
      const st = [!!ca, bought, dev]; ['st1', 'st2', 'st3'].forEach((id, i) => { const e = $(id); e.className = st[i] ? 'done' : (st.indexOf(false) === i ? 'now' : ''); e.textContent = (st[i] ? '✓ ' : '') + ['1 · Post the CA', '2 · Buy back and burn', '3 · Dev burn all supply'][i]; });
      document.querySelectorAll('#chips button').forEach((b) => { b.disabled = !ca; });
      $('sBurned').textContent = num(s.totals.burned);
      $('sBuys').textContent = s.totals.buybacks ? `${s.totals.buybacks} · $${num(s.totals.boughtUsd)}` : '0';
      $('sEth').textContent = s.ethUsd ? '$' + Number(s.ethUsd).toFixed(2) : '—';
      $('maxUsd').textContent = `(up to $${s.maxUsd} per burn)`;
      $('buyBtn').disabled = !pendingBuy; $('quoteBtn').disabled = !ca; $('devCheck').disabled = !ca;
      showPad(s.pad || {});
      const h = s.history || [];
      $('hist').innerHTML = h.length ? `<table><thead><tr><th>When</th><th>Type</th><th>Burned</th><th>Paid</th><th>Transaction</th></tr></thead><tbody>${h.map((x) => `<tr><td>${esc(new Date(x.t).toLocaleString())}</td><td>${x.kind === 'buyback' ? 'Buy back and burn' : 'Dev burn'}</td><td class="m">${num(x.burned)} ${esc(SYM)}</td><td class="m">${x.kind === 'buyback' ? num(x.spentEth, 6) + ' ETH' + (x.usd ? ' · $' + num(x.usd) : '') : '—'}</td><td class="m">${txLink(esc(x.burnTx))}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No burns yet for this CA.</div>';
      $('log').innerHTML = (s.logs || []).map((l) => `<div>${esc(new Date(l.t).toLocaleString())} · ${esc(l.text)}</div>`).join('') || '<div>Nothing yet.</div>';
      msg('topMsg', s.error ? esc(s.error) : '');
    } catch (e) { msg('topMsg', esc(e.message), 'bad'); }
  }

  // ---------------------------------------------------------------- post the CA
  $('caForm').addEventListener('submit', async (ev) => {
    ev.preventDefault(); const b = $('caSave'); b.disabled = true; msg('caMsg', 'Saving…');
    try {
      const r = await api('token', { ca: $('ca').value.trim() });
      pendingBuy = null; pendingDev = null; $('quote').hidden = true; $('devQuote').hidden = true; $('devBtn').disabled = true;
      msg('caMsg', r.warn ? esc(r.warn) : r.config.ca ? `Posted. <a href="/" target="_blank" rel="noopener">caelumpad.xyz</a> now shows ${esc(short(r.config.ca))}, and Buy opens Pons.` : 'CA removed from the site.', r.warn ? '' : 'ok');
      refresh();
    } catch (e) { msg('caMsg', esc(e.message), 'bad'); }
    finally { b.disabled = false; }
  });

  // ---------------------------------------------------------------- buy back and burn
  $('chips').addEventListener('click', (e) => { const b = e.target.closest('button[data-usd]'); if (!b) return; $('usd').value = b.dataset.usd; getQuote(); });
  $('usd').addEventListener('input', () => { pendingBuy = null; $('buyBtn').disabled = true; $('quote').hidden = true; document.querySelectorAll('#chips button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.usd === $('usd').value))); });
  $('quoteBtn').addEventListener('click', getQuote);
  async function getQuote() {
    document.querySelectorAll('#chips button').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.usd === $('usd').value)));
    pendingBuy = null; $('buyBtn').disabled = true; $('quote').hidden = true; msg('buyMsg', 'Checking the pool and doing a dry run…');
    try {
      const q = await api('owner-quote', { usd: $('usd').value, wallet: WALLET });
      pendingBuy = q;
      $('quote').innerHTML = `<div><span>You pay</span><b>${num(q.eth, 6)} ETH ($${num(q.usd)})</b></div><div><span>ETH price on Robinhood Chain</span><b>$${Number(q.ethUsd).toFixed(2)}</b></div><div><span>Burned (about)</span><b>${num(q.tokens)} ${esc(q.symbol)}</b></div><div><span>Route</span><b>${esc(q.route)}</b></div><div><span>Pons fee + creator tax</span><b>${q.feePct == null ? 'could not be read, already counted above' : num(q.feePct) + '%'}</b></div><div><span>Max slippage</span><b>${num(q.slippagePct)}%</b></div><div><span>Dry run</span><b>${q.checked ? 'passed' : 'not available, the wallet will estimate'}</b></div>`;
      $('quote').hidden = false; $('buyBtn').disabled = false; msg('buyMsg', '');
    } catch (e) { msg('buyMsg', esc(e.message), 'bad'); }
  }
  $('buyBtn').addEventListener('click', async () => {
    if (!pendingBuy || busy) return; busy = true; $('buyBtn').disabled = true;
    try {
      await onChain();
      const acct = await activeAccount();
      if (acct.toLowerCase() !== WALLET.toLowerCase()) throw new Error(`Your wallet is on ${short(acct)}, not the owner wallet ${short(WALLET)}. Switch accounts in the wallet.`);
      msg('buyMsg', 'Confirm the transaction in your wallet…');
      const tx = Object.assign({ from: WALLET }, pendingBuy.tx);
      const hash = await eth().request({ method: 'eth_sendTransaction', params: [tx] });
      pendingBuy = null; $('quote').hidden = true;
      await recordHash(hash, 'buyMsg');
    } catch (e) { msg('buyMsg', walletError(e), 'bad'); $('buyBtn').disabled = !pendingBuy; }
    finally { busy = false; }
  });

  // ---------------------------------------------------------------- dev burn
  $('devCheck').addEventListener('click', async () => {
    pendingDev = null; $('devBtn').disabled = true; $('devQuote').hidden = true; msg('devMsg', 'Reading this wallet\'s balance…');
    try {
      const d = await api('owner-devburn', { wallet: WALLET });
      pendingDev = d;
      $('devQuote').innerHTML = `<div><span>This wallet holds</span><b>${num(d.amount)} ${esc(d.symbol)}</b></div><div><span>Goes to</span><b>0x…dEaD (all of it)</b></div>`;
      $('devQuote').hidden = false; $('devBtn').disabled = false; msg('devMsg', '');
    } catch (e) { msg('devMsg', esc(e.message), 'bad'); }
  });
  $('devBtn').addEventListener('click', async () => {
    if (!pendingDev || busy) return; busy = true; $('devBtn').disabled = true;
    try {
      await onChain();
      const acct = await activeAccount();
      if (acct.toLowerCase() !== WALLET.toLowerCase()) throw new Error(`Your wallet is on ${short(acct)}, not the owner wallet ${short(WALLET)}. Switch accounts in the wallet.`);
      msg('devMsg', `Confirm in your wallet: send ${num(pendingDev.amount)} ${esc(pendingDev.symbol)} to 0x…dEaD. This cannot be undone.`);
      const hash = await eth().request({ method: 'eth_sendTransaction', params: [Object.assign({ from: WALLET }, pendingDev.tx)] });
      pendingDev = null; $('devQuote').hidden = true;
      await recordHash(hash, 'devMsg');
    } catch (e) { msg('devMsg', walletError(e), 'bad'); $('devBtn').disabled = !pendingDev; }
    finally { busy = false; }
  });

  // ---------------------------------------------------------------- launchpad contract
  function showPad(p) {
    const link = (a) => `<a href="${EXPLORER}/address/${esc(a)}" target="_blank" rel="noopener">${short(esc(a))}</a>`;
    $('padTag').textContent = p.chainBusy ? 'Chain is busy' : p.open ? 'Launching is open' : p.address ? 'Deployed, launching closed' : 'Not deployed';
    $('padDeploy').hidden = !!p.address; $('padVerify').hidden = !p.address || !!p.match; $('padOpenBox').hidden = !p.address || !!p.open;
    if (p.review && !$('padReview').value) $('padReview').value = p.review;
    $('padQuote').hidden = !p.address; $('padHideBox').hidden = !p.open;
    if (p.address) $('padQuote').innerHTML = `<div><span>Contract</span><b>${link(p.address)}</b></div><div><span>Fees go to</span><b>${p.treasury ? link(p.treasury) : '—'}</b></div><div><span>Source code</span><b>${p.match ? 'public, ' + esc(p.match.replace('_', ' ')) : p.verifyError ? 'not yet: ' + esc(p.verifyError) : 'publishing…'}</b></div><div><span>Coins launched</span><b>${num(p.coins || 0)}</b></div>`;
  }
  async function padSend(btn, ask, done, say) {
    if (busy) return; busy = true; $(btn).disabled = true;
    try {
      msg('padMsg', 'Preparing the transaction…'); const q = await ask(); await onChain();
      const acct = await activeAccount(); if (acct.toLowerCase() !== WALLET.toLowerCase()) throw new Error(`Your wallet is on ${short(acct)}, not the owner wallet ${short(WALLET)}. Switch accounts in the wallet.`);
      msg('padMsg', say(q));
      const hash = await eth().request({ method: 'eth_sendTransaction', params: [Object.assign({ from: WALLET }, q.tx)] });
      msg('padMsg', `Sent ${txLink(hash)}. Waiting for it to confirm…`);
      for (let i = 0; ; i++) { try { await api(done, { hash }); break; } catch (e) { if (!/not found yet|busy/i.test(e.message) || i > 6) throw new Error(`${e.message} Transaction: ${hash}`); await new Promise((r) => setTimeout(r, 4000)); } }
      msg('padMsg', `Done. ${txLink(hash)}`, 'ok'); refresh();
    } catch (e) { msg('padMsg', walletError(e), 'bad'); }
    finally { busy = false; $(btn).disabled = false; }
  }
  $('padDeploy').addEventListener('click', () => padSend('padDeploy', () => api('pad-deploy', {}), 'pad-record', (q) => `Confirm in your wallet. Network cost is about ${num(q.costEth, 6)} ETH. Caelum's fees will go to ${esc(short(q.treasury))}.`));
  $('padOpen').addEventListener('click', () => padSend('padOpen', () => api('pad-open', { review: $('padReview').value }), 'pad-record-open', () => 'Confirm in your wallet. After this anyone can launch a coin with real ETH, and it cannot be closed again.'));
  for (const [id, on] of [['padHide', true], ['padShow', false]]) $(id).addEventListener('click', async () => { try { const r = await api('pad-hide', { token: $('padCoin').value.trim(), on }); msg('padMsg', on ? `Hidden. ${r.hidden.length} coin(s) are hidden now.` : 'That coin is on the lists again.', 'ok'); } catch (e) { msg('padMsg', esc(e.message), 'bad'); } });
  $('padVerify').addEventListener('click', async () => { $('padVerify').disabled = true; msg('padMsg', 'Sourcify is rebuilding the contract. This can take a minute…'); try { const r = await api('pad-verify', {}); msg('padMsg', r.match ? 'The source code is public.' : esc(r.verifyError), r.match ? 'ok' : 'bad'); refresh(); } catch (e) { msg('padMsg', esc(e.message), 'bad'); } finally { $('padVerify').disabled = false; } });

  // ---------------------------------------------------------------- record (reads the receipt; retries while it confirms)
  async function recordHash(hash, box) {
    msg(box, `Sent ${txLink(hash)}. Waiting for it to confirm…`);
    for (let i = 0; i < 8; i++) {
      try {
        const r = await api('owner-record', { hash });
        msg(box, `Done. ${num(r.burned)} ${esc(SYM)} reached 0x…dEaD. ${txLink(hash)}`, 'ok'); refresh(); return;
      } catch (e) {
        if (/not found yet|busy/i.test(e.message) && i < 7) { await new Promise((s) => setTimeout(s, 4000)); continue; }
        msg(box, `${esc(e.message)} ${txLink(hash)}`, 'bad'); return;
      }
    }
  }
  $('recBtn').addEventListener('click', async () => { const h = $('recHash').value.trim(); if (!h) return; $('recBtn').disabled = true; await recordHash(h, 'recMsg'); $('recBtn').disabled = false; });
  $('refresh').addEventListener('click', refresh);
  $('connect').addEventListener('click', connect);
  $('signOut').addEventListener('click', () => signOut(''));
  if (window.ethereum && window.ethereum.on) window.ethereum.on('accountsChanged', (a) => { if (KEY && (!a || !a[0] || a[0].toLowerCase() !== WALLET.toLowerCase())) signOut('The wallet switched accounts. Connect the owner wallet again.'); });

  if (KEY && WALLET) showApp(); else loadOpen();
  setInterval(() => { if (KEY && !$('app').hidden && !busy) refresh(); }, 60000);
})();
