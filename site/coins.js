// The list of coins.
(function () {
  var $ = function (i) { return document.getElementById(i); }, tab = 'sky', H = { coins: [] };
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function draw() {
    var q = $('find').value.trim().toLowerCase(), l = $('clist'); l.textContent = '';
    var hit = H.coins.filter(function (c) { return q ? (c.name + ' ' + c.symbol + ' ' + c.token).toLowerCase().includes(q) : c.state === tab || tab === 'pool' && c.state === 'laurel'; });
    hit.forEach(function (c) {
      var li = el('li'), a = el('a'); a.href = 'coin.html?c=' + c.token;
      var i = new Image(56, 56); i.alt = ''; i.loading = 'lazy'; i.src = c.img ? '/api/pad/img/' + c.img : 'assets/coin-face.webp'; i.onerror = function () { i.onerror = null; i.src = 'assets/coin-face.webp'; }; a.append(i);
      var n = el('div', 'cw'); n.append(el('b', '', c.name), el('span', 'tick', c.symbol)); a.append(n);
      var b = el('div', 'cp'), pc = Math.min(100, c.raised / 4 * 100);
      if (c.state === 'sky') { var bar = el('div', 'bar'), f = el('i'); f.style.width = pc + '%'; bar.append(f); b.append(el('span', '', Pad.eth(c.raised) + ' of 4'), bar); }
      else b.append(el('span', '', c.state === 'landed' ? 'Landed, ETH can be taken back' : 'Trading in its pool'));
      a.append(b, el('span', 'ct', c.state === 'sky' ? Pad.left(c.deadline) + ' left' : c.trades + (c.trades === 1 ? ' trade' : ' trades'))); li.append(a); l.append(li);
    });
    var e = $('cempty'); e.hidden = hit.length > 0; e.textContent = '';
    if (!hit.length) {
      if (H.down || H.chainBusy) e.append(el('p', '', 'The chain did not answer just now. Reload in a moment.'));
      else if (!H.open) { e.append(el('p', '', 'No coins yet. Launching opens after an outside review of the contracts.')); var r = el('a', 'btn', 'Rehearse a launch'); r.href = 'index.html#rehearse'; e.append(r); }
      else e.append(el('p', '', q ? 'No coin matches that.' : tab === 'sky' ? 'No coin is rising right now. Yours could be the first.' : tab === 'pool' ? 'No coin has reached its laurel yet.' : 'No coin has landed yet.'));
    }
  }
  document.querySelectorAll('[data-t]').forEach(function (b) { b.onclick = function () { tab = b.dataset.t; $('find').value = ''; document.querySelectorAll('[data-t]').forEach(function (x) { x.setAttribute('aria-pressed', x === b); }); draw(); }; });
  $('find').oninput = draw; Pad.home.then(function (h) { H = h; draw(); });
  setInterval(function () { if (H.open && !document.hidden) Pad.api('').then(function (h) { H = h; draw(); }).catch(function () {}); }, 20000);
})();
