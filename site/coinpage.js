// One coin: state, trades, and the trading desk.
(function () {
  var $ = function (i) { return document.getElementById(i); }, token = new URLSearchParams(location.search).get('c') || '', C = null, Q = null, qn = 0, side = 'buy', busy = false, EX = 'https://robinhoodchain.blockscout.com';
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function a(href, text) { var e = el('a', '', text); e.href = href; e.target = '_blank'; e.rel = 'noopener nofollow ugc'; return e; }
  function short(w) { return w.slice(0, 6) + '…' + w.slice(-4); }
  function rows(box, list) { box.textContent = ''; list.forEach(function (r) { if (!r) return; var d = el('div'); d.append(el('dt', '', r[0]), el('dd', '', r[1])); box.append(d); }); }
  async function load() {
    try { C = await Pad.api('coin?token=' + encodeURIComponent(token) + (Pad.me() ? '&wallet=' + Pad.me() : '')); }
    catch (e) { if (!C) $('cload').textContent = Pad.why(e); return; }
    paint();
  }
  var pic;
  function paint() {
    var s = C.state, m = C.me; $('cload').hidden = true; $('cgrid').hidden = false; document.title = C.name + ' (' + C.symbol + ') on Caelum';
    $('c-name').textContent = C.name; $('c-tick').textContent = C.symbol; $('c-desc').textContent = C.hidden ? 'Caelum has hidden this coin\'s text and picture. Holders can still sell it or take their ETH back here.' : C.desc;
    var img = C.img ? '/api/pad/img/' + C.img : ''; if (pic !== img) { pic = img; Coin3D.front($('coin3'), img); }
    var L = $('c-links'); L.textContent = ''; if (C.link) L.append(a(C.link, C.link.replace(/^https:\/\/(www\.)?/, '').slice(0, 40))); L.append(a(EX + '/token/' + C.token, short(C.token)), a(EX + '/address/' + C.creator, 'Creator ' + short(C.creator)));
    $('c-head').textContent = s === 'sky' ? (+C.raised).toFixed(3) + ' of 4 ETH' : s === 'landed' ? 'Landed' : s === 'pool' ? 'Laurel reached' : 'Laurel reached, pool not open yet';
    tick(); $('c-bar').style.width = (s === 'sky' ? Math.min(100, C.raised / 4 * 100) : s === 'landed' ? 0 : 100) + '%'; $('c-barbox').setAttribute('aria-label', $('c-head').textContent); $('c-barbox').hidden = s === 'landed';
    $('c-say').textContent = s === 'sky' ? 'At 4 ETH its pool opens and is locked. If the time runs out first, every wallet takes back all the ETH it still has in.' : s === 'landed' ? '72 hours passed without the laurel. Trading is over and every wallet can take back all the ETH it still has in.' : s === 'pool' ? 'It trades in its own Uniswap v4 pool. The launchpad\'s share of that pool can never be removed.' : '';
    $('c-cap').textContent = s === 'landed' ? 'Closed' : Pad.eth(C.cap) + (C.ethUsd ? ' (' + Pad.usd(C.cap, C.ethUsd) + ')' : '');
    $('c-rl').textContent = s === 'sky' ? 'Raised' : s === 'landed' ? 'Taken back so far' : 'ETH in the pool'; $('c-raised').textContent = Pad.eth(s === 'landed' ? C.refunded : s === 'pool' ? C.poolEth : C.raised); $('c-vol').textContent = Pad.eth(C.volume);
    var tb = $('c-trades'); tb.textContent = ''; C.recent.slice(0, 40).forEach(function (t) { var r = el('tr', t.buy ? 'b' : 's'), td = el('td'); td.append(a(EX + '/tx/' + t.hash, Pad.ago(t.t))); r.append(td, el('td', '', short(t.wallet)), el('td', 'sd', t.buy ? 'Buy' : 'Sell'), el('td', '', Pad.eth(t.eth).replace(' ETH', '')), el('td', '', Pad.num(t.coins))); tb.append(r); });
    if (!C.recent.length) { var r0 = el('tr'), d0 = el('td', '', 'No trades yet.'); d0.colSpan = 5; r0.append(d0); tb.append(r0); }
    var pts = C.recent.filter(function (t) { return t.raised != null; }).reverse(); $('c-chartbox').hidden = pts.length < 2;
    if (pts.length > 1) { var d = 'M0 178', w = 600 / pts.length; pts.forEach(function (t, i) { d += 'H' + (i * w + w / 2).toFixed(1) + 'V' + (178 - t.raised / 4 * 172).toFixed(1); }); d += 'H600'; $('c-chart').innerHTML = '<path class="f" d="' + d + 'V180H0Z"/><path class="l" d="' + d + '"/>'; }
    // desk
    $('wal').textContent = Pad.me() ? short(Pad.me()) + (m ? ' · ' + Pad.eth(m.eth) : '') : 'Connect wallet';
    $('d-trade').hidden = !(s === 'sky' || s === 'pool'); $('d-back').hidden = s !== 'landed'; $('d-grad').hidden = s !== 'laurel';
    if (s === 'landed') { var got = m && +m.refund > 1e-9; $('d-backp').textContent = !m ? 'Connect the wallet you bought with.' : got ? 'You can take back ' + Pad.eth(m.refund) + '.' : 'This wallet has no ETH left in this coin.'; $('refund').disabled = busy || !!m && !got; }
    $('mine').hidden = !m; if (m) rows($('mine'), [['You hold', Pad.num(m.coins) + ' ' + C.symbol], s === 'sky' && ['ETH you still have in', Pad.eth(m.in)]]);
    $('feebox').hidden = !(m && (m.creator || +m.owed > 0)); if (m) { $('feep').textContent = 'You can withdraw ' + Pad.eth(m.owed) + ', from all your coins together.'; $('withdraw').disabled = busy || !(+m.owed > 0); $('collect').hidden = s !== 'pool'; }
    desk();
  }
  function tick() { if (C) $('c-time').textContent = C.state === 'sky' ? Pad.left(C.deadline) + ' left' : ''; }
  function desk() {
    var buy = side === 'buy', m = C.me, ch = $('achips'), key = side + (m ? 1 : 0); $('amtl').textContent = buy ? 'ETH to spend' : C.symbol + ' to sell';
    if (ch.dataset.k !== key) { ch.dataset.k = key; ch.textContent = ''; (buy ? [['0.05', .05], ['0.1', .1], ['0.5', .5], ['1 ETH', 1]] : [['25%', .25], ['Half', .5], ['All', 1]]).forEach(function (x) { var b = el('button', '', x[0]); b.type = 'button'; b.onclick = function () { $('amt').value = buy ? x[1] : C.me ? part(C.me.coins, x[1]) : ''; ask(); }; ch.append(b); }); }
    $('go').textContent = !Pad.me() ? 'Connect wallet' : buy ? 'Buy ' + C.symbol : 'Sell ' + C.symbol; $('go').disabled = busy || !!Pad.me() && !Q;
    rows($('qt'), !Q ? [] : [[buy ? 'You get about' : 'You get about', buy ? Pad.num(Q.get) + ' ' + C.symbol : Pad.eth(Q.get)], ['At least', buy ? Pad.num(Q.min) + ' ' + C.symbol : Pad.eth(Q.min)], Q.last && ['Only ' + Pad.eth(Q.pay) + ' fits', 'the rest comes back'], Q.capped && ['Your limit', 'only ' + Pad.num(Q.pay) + ' coins are taken'], Q.impact > .03 && ['Price impact', (Q.impact * 100).toFixed(1) + '%'], ['Fee, already counted', '1%']]);
  }
  // Exact share of a decimal string, so "All" never asks for more than the wallet holds.
  function part(v, f) { if (f === 1) return v; var p = v.split('.'), w = BigInt(p[0] + (p[1] || '').padEnd(18, '0')) * BigInt(f * 100) / 100n, s = w.toString().padStart(19, '0'); return (s.slice(0, -18) + '.' + s.slice(-18)).replace(/\.?0+$/, '') || '0'; }
  function ask() {
    Q = null; desk(); var v = $('amt').value, n = ++qn; if (!(+v > 0)) return; if (side === 'sell' && !Pad.me()) return;
    setTimeout(async function () { if (n !== qn) return; try { var q = await Pad.api('quote?token=' + C.token + '&side=' + side + '&value=' + encodeURIComponent(v) + '&wallet=' + Pad.me()); if (n === qn) { Q = q; if (!busy) Pad.say(''); desk(); } } catch (e) { if (n === qn && !busy) Pad.say(Pad.why(e), 'bad'); } }, 300);
  }
  async function act(body, text) {
    if (busy) return; busy = true; paint();
    try { body.token = C.token; await Pad.send(body, text); $('amt').value = ''; Q = null; } catch (e) { Pad.say(Pad.why(e), 'bad'); }
    busy = false; await load();
  }
  document.querySelectorAll('[name=side]').forEach(function (r) { r.onchange = function () { side = r.value; $('amt').value = ''; Q = null; Pad.say(''); desk(); }; });
  $('amt').oninput = ask;
  async function link() { try { await Pad.connect(); Pad.say(''); } catch (e) { Pad.say(Pad.why(e), 'bad'); } }
  $('wal').onclick = link;
  $('go').onclick = function () { if (!Pad.me()) return link(); act({ action: side, value: $('amt').value, min: Q.min }, side === 'buy' ? 'Confirm the buy in your wallet.' : 'Confirm the sale in your wallet.'); };
  $('refund').onclick = function () { if (!Pad.me()) return link(); act({ action: 'refund' }, 'Confirm in your wallet to take your ETH back.'); };
  $('grad').onclick = function () { act({ action: 'graduate' }); }; $('collect').onclick = function () { act({ action: 'collect' }, 'Confirm to move the pool\'s fees to their owners\' balances.'); }; $('withdraw').onclick = function () { act({ action: 'withdraw' }); };
  Pad.on(load); if (!/^0x[0-9a-fA-F]{40}$/.test(token)) $('cload').textContent = 'That link has no coin in it. Open one from the list of coins.'; else { load(); setInterval(function () { if (!document.hidden && !busy) load(); }, 12000); setInterval(tick, 1000); }
})();
