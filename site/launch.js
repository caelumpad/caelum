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
  function valid() {
    read();
    var bad = { name: !c.name, tick: c.ticker.length < 2, link: !!c.link && !/^https:\/\/\S+$/.test(c.link) }, first;
    Object.keys(bad).forEach(function (k) { $('e-' + k).hidden = !bad[k]; $(k).setAttribute('aria-invalid', bad[k]); if (bad[k] && !first) first = $(k); });
    if (first) { first.focus(); return false; }
    Coin.set(c); return true;
  }
  $('form').onsubmit = function (e) { e.preventDefault(); if (valid()) location.href = 'index.html#rehearse'; };
  $('golive').onclick = async function () {
    if (!valid()) return; var b = this; b.disabled = true;
    try {
      var img = ''; await Pad.connect();
      if (c.img) { Pad.say('Saving the picture…'); var pic = blob(c.img); if (pic.size > 78000 || !/webp|jpeg/.test(pic.type)) pic = await small(c.img); img = (await Pad.api('image', pic)).img; }
      var r = await Pad.send({ action: 'launch', name: c.name, symbol: c.ticker, desc: c.desc, link: c.link, first: c.first || 0, img: img }, 'Confirm the launch in your wallet.' + (c.first > 0 ? ' It includes your first buy of ' + c.first + ' ETH.' : ''));
      Coin.set({}); location.href = 'coin.html?c=' + r.token;
    } catch (e) { Pad.say(Pad.why(e), 'bad'); b.disabled = false; }
  };
  // Read directly from the data URL: the site's security policy does not allow fetching one.
  function blob(u) { var h = u.indexOf(','), b = atob(u.slice(h + 1)), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return new Blob([a], { type: u.slice(5, u.indexOf(';')) }); }
  function small(u) { return new Promise(function (ok, no) { var i = new Image(); i.onload = function () { var k = document.createElement('canvas'); k.width = k.height = 320; var x = k.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 320, 320); x.drawImage(i, 0, 0, 320, 320); k.toBlob(function (b) { b && b.size < 78000 ? ok(b) : no(new Error('That picture is too detailed. Try a simpler one.')); }, 'image/jpeg', .72); }; i.onerror = function () { no(new Error('That file could not be read as a picture.')); }; i.src = u; }); }
  document.querySelectorAll('[data-f]').forEach(function (b) { b.onclick = function () { $('first').value = +b.dataset.f ? b.dataset.f : ''; draw(); }; });
  if (c.img) { $('thumb').src = c.img; $('thumb').hidden = false; }
  draw();
})();
