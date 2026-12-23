(function () {
  var C = window.CAELUM, $ = function (i) { return document.getElementById(i); }, mine = Coin.get(), g;
  var label = mine.ticker || 'tokens', air = $('air'), coin = $('coin'), still = matchMedia('(prefers-reduced-motion:reduce)').matches;
  Coin.face($('face'), mine);
  function eth(n) { return n.toFixed(n >= 10 ? 1 : n > 0 && n < 0.1 ? 4 : 2) + ' ETH'; }
  function tok(n) { return n < 1 ? '0' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.round(n).toLocaleString('en-US'); }
  function who() { return document.querySelector('[name=who]:checked').value; }
  function name() { return who() === 'you' ? 'You' : 'Everyone else'; }
  function say(t, keep) { var n = $('note'), log = $('log'); if (!keep && n.textContent) { var li = document.createElement('li'); li.textContent = n.textContent; log.insertBefore(li, log.firstChild); while (log.children.length > 3) log.lastChild.remove(); } n.textContent = t; n.classList.remove('fresh'); void n.offsetWidth; n.classList.add('fresh'); }

  // Chart: x is ETH raised, y is market cap. The coin rides the price curve.
  var cap0, capN, Y0 = 11, Y1 = 74;
  function x0() { var w = Math.max(1, air.clientWidth); if (w < 560) return (coin.offsetWidth / 2 + 22) / w * 100; var l = $('l-bot').firstChild.offsetWidth || 160; return Math.min(60, Math.max(22, (l + coin.offsetWidth / 2 + 44) / w * 100)); }
  function x1() { return 100 - (coin.offsetWidth / 2 + 38) / Math.max(1, air.clientWidth) * 100; }
  function pt(e) { var x = x0(); return { x: x + (x1() - x) * e / C.goalEth, y: Y0 + (Y1 - Y0) * (g.capAt(e) - cap0) / (capN - cap0) }; }
  function path(to) { var d = '', n = 48; for (var i = 0; i <= n; i++) { var p = pt(to * i / n); d += (i ? 'L' : 'M') + p.x.toFixed(2) + ' ' + (100 - p.y).toFixed(2); } return d; }
  function lines() {
    $('all').setAttribute('d', path(C.goalEth));
    var mid = (cap0 + capN) / 2;
    $('l-top').style.bottom = Y1 + '%'; $('l-mid').style.bottom = (Y0 + (Y1 - Y0) * .5) + '%'; $('l-bot').style.bottom = Y0 + '%';
    $('l-mid').firstChild.textContent = mid.toFixed(1) + ' ETH cap';
    var tk = $('ticks'); tk.textContent = ''; for (var e = 1; e <= C.goalEth; e++) { if (air.clientWidth < 500 && e % 2) continue; var s = document.createElement('span'); s.textContent = e === C.goalEth ? e + ' ETH raised' : e; s.style.left = pt(e).x + '%'; tk.appendChild(s); }
  }

  // What is shown eases towards the real state.
  var shown = { e: 0, y: null, raised: 0, cap: 0, hold: 0, worth: 0 }, aim = {}, anim = 0;
  function target() {
    var s = g.s, y = g.wal('you'), live = s.state === 'sky';
    aim = { e: s.raised, raised: s.raised, cap: g.cap(), hold: y.tokens, worth: live && y.tokens ? g.quoteSell('you', y.tokens).eth : 0, landed: s.state === 'landed' };
  }
  function paint() {
    var s = g.s, p = pt(shown.e), y = shown.y == null ? p.y : shown.y;
    coin.style.setProperty('--x', p.x + '%'); coin.style.setProperty('--y', y + '%');
    $('run').setAttribute('d', shown.e > 1e-4 ? path(shown.e) : '');
    $('raised').textContent = s.state === 'landed' ? 'Returned' : shown.raised.toFixed(2) + ' of ' + C.goalEth + ' ETH';
    $('cap').textContent = s.state === 'landed' ? 'Closed' : eth(shown.cap);
    $('hold').textContent = tok(shown.hold);
    $('worth').textContent = s.state === 'sky' ? eth(shown.worth) : s.state === 'laurel' ? 'Pool price' : 'Closed';
  }
  function settle(ms) {
    target(); cancelAnimationFrame(anim);
    var from = { e: shown.e, y: shown.y == null ? pt(shown.e).y : shown.y, raised: shown.raised, cap: shown.cap, hold: shown.hold, worth: shown.worth }, t0 = performance.now(), D = still ? 0 : ms || 1100;
    var yTo = aim.landed ? Y0 : null;
    (function f(t) {
      var k = D ? Math.min(1, (t - t0) / D) : 1, q = 1 - Math.pow(1 - k, 3);
      ['e', 'raised', 'cap', 'hold', 'worth'].forEach(function (n) { shown[n] = aim.landed && n !== 'e' ? aim[n] : from[n] + (aim[n] - from[n]) * q; });
      shown.y = yTo == null ? null : from.y + (yTo - from.y) * (1 - Math.pow(1 - k, 2));
      if (aim.landed) shown.e = from.e;
      paint(); if (k < 1) anim = requestAnimationFrame(f);
    })(t0);
  }
  function buttons() {
    var live = g.s.state === 'sky';
    air.dataset.state = g.s.state;
    document.querySelectorAll('[data-buy]').forEach(function (b) { b.disabled = !live; });
    $('half').disabled = $('all').disabled = !live || g.wal(who()).tokens < 1 || g.wal(who()).net < 1e-9;
    $('wait').disabled = !live || g.s.raised <= 0;
  }
  function chip(text, cls) {
    if (still) return; var c = document.createElement('span'), p = pt(aim.e);
    c.className = 'chip ' + cls; c.textContent = text; c.style.left = p.x + '%'; c.style.bottom = 'calc(' + p.y + '% + 60px)';
    air.appendChild(c); setTimeout(function () { c.remove(); }, 2300);
  }
  function sparks() {
    if (still) return; var host = coin.querySelector('.disc').parentNode;
    for (var i = 0; i < 26; i++) { var s = document.createElement('i'), a = i / 26 * 6.283, r = 90 + Math.random() * 90; s.className = 'spark'; s.style.setProperty('--dx', Math.cos(a) * r + 'px'); s.style.setProperty('--dy', Math.sin(a) * r + 'px'); s.style.animationDelay = Math.random() * .25 + 's'; host.appendChild(s); setTimeout(s.remove.bind(s), 1800); }
  }
  function update(ms) { buttons(); settle(ms); }
  function start() { g = Curve(C); cap0 = g.capAt(0); capN = g.capAt(C.goalEth); shown = { e: 0, y: null, raised: 0, cap: cap0, hold: 0, worth: 0 }; lines(); update(500); $('log').textContent = ''; $('note').textContent = ''; say((mine.name ? mine.name + ' is' : 'The coin is') + ' on the ground. Make the first buy.'); }

  document.querySelectorAll('[data-buy]').forEach(function (b) {
    b.onclick = function () {
      var r = g.buy(who(), +b.dataset.buy); if (!r) return; update();
      chip('+' + tok(r.tokens) + ' ' + label, 'up');
      var top = g.s.state === 'laurel';
      say(name() + ' bought ' + tok(r.tokens) + ' ' + label + ' for ' + eth(r.used) + '.' + (top ? ' That reached 4 ETH, so the coin has its laurel. The pool opens at the same price and stays locked.' : ''));
      if (top) setTimeout(sparks, 900);
    };
  });
  function sell(part) {
    var r = g.sell(who(), g.wal(who()).tokens * part); if (!r) return; update();
    chip('\u2212' + eth(r.eth), 'dn'); say(name() + ' sold for ' + eth(r.eth) + ' after the fee.' + (r.capped ? ' That is all the ETH ' + (who() === 'you' ? 'you' : 'they') + ' had in, so ' + tok(g.wal(who()).tokens) + ' ' + label + ' stay in the wallet until the laurel.' : ' The price moved down the same curve.'));
  }
  $('half').onclick = function () { sell(.5); };
  $('all').onclick = function () { sell(1); };
  $('wait').onclick = function () {
    var r = g.land(); if (!r) return; update(1800);
    say('72 hours passed without a laurel. Every wallet takes back all the ETH it still had in' + (r.paid.you > 1e-9 ? ', and you get ' + eth(r.paid.you) : '') + '. Trading fees are not returned.');
  };
  $('reset').onclick = start;
  document.querySelectorAll('[name=who]').forEach(function (r) { r.onchange = buttons; });
  addEventListener('resize', function () { lines(); paint(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { lines(); paint(); });
  start();
  if (mine.first > 0) { var f = g.buy('you', +mine.first); update(); say('Your first buy got ' + tok(f.tokens) + ' ' + label + '. Now see what everyone else does.'); }
})();
