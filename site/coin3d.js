// Real 3D coin: two faces, a reeded edge with thickness, a moving sheen. Drag to spin it.
(function () {
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function build(el) {
    var front = el.getAttribute('data-front'), back = el.getAttribute('data-back');
    var n = 64, html = '<div class="c3-body">';
    for (var i = 0; i < n; i++) html += '<i class="c3-e" style="--a:' + (360 / n * i) + 'deg"></i>';
    html += '<div class="c3-face c3-f"><img alt="" src="' + front + '"><span class="c3-sheen"></span></div>';
    html += '<div class="c3-face c3-b"><img alt="" src="' + back + '"><span class="c3-sheen"></span></div></div><div class="c3-shadow"></div>';
    el.innerHTML = html;
    var body = el.querySelector('.c3-body'), sh = el.querySelector('.c3-shadow');
    var ry = -18, tilt = 0, v = 0, base = 0, clock = 0, drag = null, last = 0, t0 = performance.now(), seen = true;
    function frame(t) {
      var dt = Math.min(48, t - t0); t0 = t;
      if (!drag && el.dataset.settle === '1') { var g = Math.round(ry / 360) * 360; ry += (g - ry) * 0.12; base = ry; clock = 0; v = 0; tilt = 0; }
      else if (!drag) {
        if (Math.abs(v) > 0.05) { ry += v * dt / 16; v *= 0.95; base = ry; clock = 0; }
        else if (!reduce) {
          // rest on a face, then turn over with an ease; a slow sway keeps it alive
          clock += dt; var P = 4200, turn = 1300, k = clock % P, n = Math.floor(clock / P);
          var e = k < P - turn ? 0 : (k - (P - turn)) / turn; e = e < .5 ? 4 * e * e * e : 1 - Math.pow(-2 * e + 2, 3) / 2;
          var goal = Math.round(base / 180) * 180;
          ry += ((goal + 180 * (n + e) + Math.sin(t / 900) * 14 - 16) - ry) * 0.18;
        }
      }
      var bob = reduce ? 0 : Math.sin(t / 1100) * 6;
      body.style.transform = 'translateY(' + bob + 'px) rotateX(' + (8 + tilt) + 'deg) rotateY(' + ry + 'deg)';
      var a = ((ry % 360) + 360) % 360, edge = Math.abs(Math.cos(a * Math.PI / 180));
      el.style.setProperty('--glint', (50 + Math.sin(a * Math.PI / 180) * 60) + '%');
      el.style.setProperty('--shine', (0.25 + 0.55 * Math.pow(1 - edge, 2)).toFixed(3));
      sh.style.transform = 'translateX(-50%) scaleX(' + (0.55 + 0.45 * edge) + ') scale(' + (1 - bob / 60) + ')';
      if (seen) requestAnimationFrame(frame);
    }
    el.addEventListener('pointerdown', function (e) { drag = e.clientX; last = e.clientX; v = 0; el.setPointerCapture(e.pointerId); el.classList.add('grab'); });
    el.addEventListener('pointermove', function (e) {
      var r = el.getBoundingClientRect(); tilt = ((e.clientY - r.top) / r.height - 0.5) * -14;
      if (drag === null) return; var dx = e.clientX - last; last = e.clientX; ry += dx * 0.6; v = dx * 0.6; base = ry;
    });
    function up() { drag = null; el.classList.remove('grab'); }
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', function () { if (drag === null) tilt = 0; });
    if ('IntersectionObserver' in window) new IntersectionObserver(function (es) {
      var was = seen; seen = es[0].isIntersecting; if (seen && !was) { t0 = performance.now(); requestAnimationFrame(frame); }
    }).observe(el);
    requestAnimationFrame(frame);
  }
  document.querySelectorAll('.coin3d').forEach(build);
  // Put any picture inside the gold rim of the coin face. Calls back with a data URL.
  function mint(src, cb) {
    var rim = new Image(), pic = new Image(), n = 0;
    function go() {
      if (++n < 2) return;
      var S = 512, cv = document.createElement('canvas'); cv.width = cv.height = S; var x = cv.getContext('2d');
      x.drawImage(rim, 0, 0, S, S);
      var r = S * 0.372; x.save(); x.beginPath(); x.arc(S / 2, S / 2, r, 0, 7); x.clip();
      var k = Math.max(2 * r / pic.width, 2 * r / pic.height), w = pic.width * k, h = pic.height * k;
      x.drawImage(pic, S / 2 - w / 2, S / 2 - h / 2, w, h);
      var g = x.createRadialGradient(S * .38, S * .32, 0, S / 2, S / 2, r);
      g.addColorStop(0, 'rgba(255,240,200,.18)'); g.addColorStop(.7, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(90,55,10,.45)');
      x.fillStyle = g; x.fillRect(0, 0, S, S); x.restore();
      x.lineWidth = S * 0.018; x.strokeStyle = '#c99a3e'; x.beginPath(); x.arc(S / 2, S / 2, r, 0, 7); x.stroke();
      x.lineWidth = S * 0.006; x.strokeStyle = '#fff0bd'; x.beginPath(); x.arc(S / 2, S / 2, r - S * 0.009, 0, 7); x.stroke();
      cb(cv.toDataURL('image/webp', 0.9));
    }
    rim.onload = pic.onload = go; rim.onerror = pic.onerror = function () { cb(null); };
    rim.src = 'assets/coin3-front.webp'; pic.src = src;
  }
  window.Coin3D = { front: function (el, src) {
    var img = el.querySelector('.c3-f img'); if (!img) return;
    if (!src) { img.src = el.getAttribute('data-front'); return; }
    mint(src, function (u) { img.src = u || el.getAttribute('data-front'); });
  } };
})();
