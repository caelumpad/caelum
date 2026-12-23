// Shared by every page: is launching open, and the visitor's wallet. Transactions are prepared and simulated by the server,
// shown by the wallet, and signed only there.
window.Pad = (function () {
  var CHAIN = '0x1237', $ = function (i) { return document.getElementById(i); }, found = [], prov = null, me = '', subs = [];
  addEventListener('eip6963:announceProvider', function (e) { var d = e.detail; if (d && d.provider && d.info && !found.some(function (f) { return f.info.uuid === d.info.uuid; })) found.push(d); });
  dispatchEvent(new Event('eip6963:requestProvider'));
  async function api(path, body) {
    var o = body instanceof Blob ? { method: 'POST', body: body } : body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {};
    var r = await fetch('/api/pad' + (path ? '/' + path : ''), o), j = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(j.error || 'The site could not reach the chain. Try again in a moment.'); return j;
  }
  var home = api('').then(function (h) { document.documentElement.classList.toggle('isopen', !!h.open); return h; }, function () { return { open: false, down: true, coins: [] }; });
  function say(t, kind, link) { var m = $('wmsg'); if (!m) return; m.hidden = !t; m.className = 'wmsg ' + (kind || ''); m.textContent = t || ''; if (link) { m.append(' '); var a = document.createElement('a'); a.href = link; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'See it on the explorer'; m.append(a); } }
  function why(e) { var m = (e && (e.shortMessage || e.message)) || String(e); return e && (e.code === 4001 || /reject|denied/i.test(m)) ? 'You cancelled it in the wallet. Nothing was sent.' : e && e.code === -32002 ? 'Your wallet already has a request open. Open the wallet to answer it.' : m.slice(0, 220); }
  function pick() {
    if (found.length < 2) return Promise.resolve(found[0] ? found[0].provider : window.ethereum);
    return new Promise(function (ok, no) {
      var d = document.createElement('dialog'), done = false; d.className = 'wpick'; d.innerHTML = '<h2>Choose a wallet</h2>';
      found.forEach(function (f) { var b = document.createElement('button'), n = document.createElement('span'); b.type = 'button'; b.className = 'btn quiet'; if (/^data:image\//.test(f.info.icon || '')) { var i = new Image(24, 24); i.alt = ''; i.src = f.info.icon; b.append(i); } n.textContent = f.info.name; b.append(n); b.onclick = function () { done = true; d.close(); ok(f.provider); }; d.append(b); });
      d.onclose = function () { d.remove(); if (!done) no(new Error('No wallet was chosen.')); }; document.body.append(d); d.showModal();
    });
  }
  function set(a) { me = a || ''; subs.forEach(function (f) { f(me); }); }
  async function connect() {
    if (!prov) { var p = await pick(); if (!p) throw new Error('No wallet found in this browser. On a phone, open this page inside your wallet app. On a computer, install a wallet such as MetaMask or Rabby.'); prov = p; if (p.on) p.on('accountsChanged', function (a) { set(a && a[0]); }); }
    var a = await prov.request({ method: 'eth_requestAccounts' }); if (!a || !a[0]) throw new Error('The wallet did not share an account.'); if (a[0] !== me) set(a[0]);
    if (String(await prov.request({ method: 'eth_chainId' })).toLowerCase() !== CHAIN) {
      try { await prov.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN }] }); }
      catch (e) { if (e.code === 4001) throw e; await prov.request({ method: 'wallet_addEthereumChain', params: [{ chainId: CHAIN, chainName: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: ['https://rpc.mainnet.chain.robinhood.com'], blockExplorerUrls: ['https://robinhoodchain.blockscout.com'] }] }); }
      if (String(await prov.request({ method: 'eth_chainId' })).toLowerCase() !== CHAIN) throw new Error('Switch your wallet to Robinhood Chain, then try again.');
    }
    return me;
  }
  /** Prepare, sign, wait. A pool sale can need an approval first: that one is sent, then the sale is prepared again. */
  async function send(body, ask) {
    await connect(); body.wallet = me; say('Checking it against the chain…');
    var q = await api('tx', body); say(q.approve ? 'First, approve exactly these coins for the sale in your wallet.' : ask || 'Confirm it in your wallet.');
    var h = await prov.request({ method: 'eth_sendTransaction', params: [q.tx] }), ex = 'https://robinhoodchain.blockscout.com/tx/' + h; say('Sent. Waiting for Robinhood Chain…', '', ex);
    for (var i = 0; i < 60; i++) {
      await new Promise(function (k) { setTimeout(k, i < 5 ? 1000 : 2500); });
      var r = await api('receipt?hash=' + h).catch(function () { return {}; });
      if (r.done) { if (!r.ok) throw new Error('The chain refused it, most likely because the price moved. Only the network cost was used.'); if (q.approve) return send(body, ask); say('Done.', 'ok', ex); return r; }
    }
    throw new Error('It is taking longer than usual. Check your wallet before trying again.');
  }
  return { api: api, home: home, say: say, why: why, connect: connect, send: send, me: function () { return me; }, on: function (f) { subs.push(f); },
    eth: function (n) { n = +n; return (n === 0 ? '0' : n < .0001 ? '<0.0001' : n < 1 ? String(+n.toFixed(4)) : n.toFixed(n < 100 ? 2 : 0)) + ' ETH'; },
    num: function (n) { n = +n; return n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'K' : n >= 1 ? n.toFixed(0) : n > 0 ? '<1' : '0'; },
    usd: function (n, p) { return p ? '$' + Math.round(n * p).toLocaleString('en-US') : ''; },
    left: function (t) { var s = Math.max(0, t - Date.now() / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? h + 'h ' + m + 'm' : m ? m + 'm' : Math.floor(s) + 's'; },
    ago: function (t) { var s = Math.max(0, Date.now() / 1000 - t); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; } };
})();
