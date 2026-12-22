(function () {
  var shownImg = null, C = window.CAELUM, $ = function (i) { return document.getElementById(i); }, c = Coin.get();
  var key = { name: 'name', tick: 'ticker', desc: 'desc', link: 'link', first: 'first' };
  Object.keys(key).forEach(function (k) { if (c[key[k]]) $(k).value = c[key[k]]; $(k).addEventListener('input', function () { var e = $('e-' + k); if (e) { e.hidden = true; $(k).removeAttribute('aria-invalid'); } draw(); }); });
  function read() {
    var t = $('tick').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (t !== $('tick').value) $('tick').value = t;
    c.name = $('name').value.trim(); c.ticker = t; c.desc = $('desc').value.trim(); c.link = $('link').value.trim();
    c.first = Math.max(0, +$('first').value || 0);
  }
  function draw() {
    read(); Coin.face($('face'), c); var k3 = /^data:image\//.test(c.img || '') ? c.img : ''; if (window.Coin3D && k3 !== shownImg) { shownImg = k3; Coin3D.front($('coin3'), k3); }
    $('p-name').textContent = c.name || 'Your coin'; $('p-tick').textContent = c.ticker || 'TICKER'; $('p-desc').textContent = c.desc;
    var g = Curve(C), r = g.buy('you', c.first);
    var pc = r ? r.tokens / C.supply * 100 : 0; $('p-got').textContent = pc.toFixed(1) + '% of supply'; $('p-bar').style.width = Math.min(100, pc / (C.curveTokens / C.supply)) + '%';
    $('d-count').textContent = $('desc').value.length + ' / 280';
    document.querySelectorAll('[data-f]').forEach(function (b) { b.setAttribute('aria-pressed', +b.dataset.f === c.first); }); $('p-cap').textContent = g.cap().toFixed(2) + ' ETH';
  }
  function load(f) {
    if (!f) return; $('e-img').hidden = true;
    var u = URL.createObjectURL(f), i = new Image();
    i.onload = function () {
      var k = document.createElement('canvas'), s = Math.min(i.naturalWidth, i.naturalHeight); k.width = k.height = 320;
      k.getContext('2d').drawImage(i, (i.naturalWidth - s) / 2, (i.naturalHeight - s) / 2, s, s, 0, 0, 320, 320);
      c.img = k.toDataURL('image/webp', .86); $('pick').textContent = f.name; $('thumb').src = c.img; $('thumb').hidden = false; URL.revokeObjectURL(u); draw(); var v = document.querySelector('.view'); v.classList.remove('flip'); void v.offsetWidth; v.classList.add('flip');
    };
    i.onerror = function () { $('e-img').hidden = false; URL.revokeObjectURL(u); };
    i.src = u;
  }
  $('img').onchange = function () { load(this.files[0]); };
  ['dragover', 'dragleave', 'drop'].forEach(function (e) {
    $('drop').addEventListener(e, function (v) { v.preventDefault(); this.classList.toggle('over', e === 'dragover'); if (e === 'drop') load(v.dataTransfer.files[0]); });
  });
  $('form').onsubmit = function (e) {
    e.preventDefault(); read();
    var bad = { name: !c.name, tick: c.ticker.length < 2, link: !!c.link && !/^https:\/\/\S+$/.test(c.link) }, first;
    Object.keys(bad).forEach(function (k) { $('e-' + k).hidden = !bad[k]; $(k).setAttribute('aria-invalid', bad[k]); if (bad[k] && !first) first = $(k); });
    if (first) return first.focus();
    Coin.set(c); location.href = 'index.html#rehearse';
  };
  document.querySelectorAll('[data-f]').forEach(function (b) { b.onclick = function () { $('first').value = +b.dataset.f ? b.dataset.f : ''; draw(); }; });
  if (c.img) { $('thumb').src = c.img; $('thumb').hidden = false; }
  draw();
})();
