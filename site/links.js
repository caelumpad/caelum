// Shows the GitHub link once config.js has one.
(function () {
  var u = (window.CAELUM || {}).github;
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(u || '')) return;
  ['gh', 'fgh'].forEach(function (i) { var a = document.getElementById(i); if (a) { a.href = u; a.hidden = false; a.rel = 'noopener'; a.target = '_blank'; } });
})();
// Shows the $CAELUM contract address under the menu once the owner panel has posted it.
(function () {
  var c = window.CAELUM || {}, ca = c.ca || '';
  if (!/^0x[0-9a-fA-F]{40}$/.test(ca)) return;
  var t = String(c.ticker || 'CAELUM').replace(/^\$/, ''), buy = 'https://ponsfamily.com/launchpad/' + ca;
  var bar = document.createElement('div'); bar.className = 'cabar';
  bar.innerHTML = '<div class="wrap"><span class="cat">$' + t + '</span><span class="cal">CA</span><code title="' + ca + '">' + ca.slice(0, 6) + '…' + ca.slice(-4) + '</code>' +
    '<button type="button" class="cacp">Copy</button><a class="cabuy" href="' + buy + '" target="_blank" rel="noopener"><span class="bl">Buy on Pons</span><span class="bs">Buy</span></a></div>';
  var nav = document.querySelector('.nav'); if (nav && nav.parentNode) nav.parentNode.insertBefore(bar, nav.nextSibling);
  document.documentElement.classList.add('hasca');
  var b = bar.querySelector('.cacp');
  b.onclick = function () {
    var done = function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy'; }, 1600); };
    if (navigator.clipboard) navigator.clipboard.writeText(ca).then(done, function () { prompt('Copy the CA', ca); });
    else prompt('Copy the CA', ca);
  };
  // tokens the team has burned (buybacks + dev burn), from the owner panel's public record
  fetch('/api/burns').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
    if (!d || !d.live || !d.totals || !(+d.totals.burned > 0)) return;
    var n = +d.totals.burned, txt = n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M' : Math.round(n).toLocaleString('en-US');
    var a = document.createElement('a'); a.className = 'caburn'; a.target = '_blank'; a.rel = 'noopener';
    a.href = (d.explorer || 'https://robinhoodchain.blockscout.com') + '/token/' + ca + '?tab=holders';
    a.textContent = txt + ' burned'; a.title = Math.round(n).toLocaleString('en-US') + ' $' + t + ' sent to 0x…dEaD by the team';
    var buy = bar.querySelector('.cabuy'); buy.parentNode.insertBefore(a, buy);
  }).catch(function () {});
  var f = document.querySelector('footer .tag');
  if (f) { var p = document.createElement('p'); p.className = 'fca'; p.innerHTML = '$' + t + ' CA: <code>' + ca + '</code>'; f.parentNode.insertBefore(p, f.nextSibling); }
})();
