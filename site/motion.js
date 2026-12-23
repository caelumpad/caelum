// Page-wide motion: hero entrance, gold dust, ceiling zoom, reveals, nav line.
(function () {
  var still = matchMedia('(prefers-reduced-motion:reduce)').matches, $ = function (s) { return document.querySelector(s); };
  var nav = $('.nav'), hero = $('#hero'), stage = $('#stage');

  // Reveal blocks as they come into view, with a small stagger inside each group.
  var sel = 'main h2:not(.claims h2), .eye, .lead, .rise>img, .steps li, .tab, details, .desk, .forge h1, .field, .closed, .view, .end .btn, .col, .more';
  var io = 'IntersectionObserver' in window && !still ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); } });
  }, { rootMargin: '0px 0px -8% 0px' }) : null;
  document.querySelectorAll(sel).forEach(function (el) {
    if (!io || el.closest('.say')) return;
    var sib = el.parentElement ? [].indexOf.call(el.parentElement.children, el) : 0;
    el.setAttribute('data-r', ''); el.style.setProperty('--d', Math.min(sib, 6) * 0.08 + 's'); io.observe(el);
  });

  // Count numbers up when the rules table appears.
  document.querySelectorAll('.tab b').forEach(function (td) {
    var m = td.textContent.match(/^([\d,]+)(.*)$/); if (!m || still || !io) return;
    var end = +m[1].replace(/,/g, ''), rest = m[2], o = new IntersectionObserver(function (es) {
      if (!es[0].isIntersecting) return; o.disconnect(); var t0 = performance.now();
      (function f(t) { var k = Math.min(1, (t - t0) / 1400), v = Math.round(end * (1 - Math.pow(1 - k, 3))); td.textContent = v.toLocaleString('en-US') + rest; if (k < 1) requestAnimationFrame(f); })(t0);
    }); o.observe(td);
  });

  // Nav: shadow, reading line, and the section in view.
  var links = [].slice.call(document.querySelectorAll('.nav a.l'));
  function navTick() {
    var max = document.documentElement.scrollHeight - innerHeight;
    nav.style.setProperty('--p', max > 0 ? (scrollY / max).toFixed(4) : 0); nav.classList.toggle('down', scrollY > 8);
    var here = null; links.forEach(function (a) { var t = document.getElementById(a.hash.slice(1)); if (t && t.getBoundingClientRect().top < innerHeight * .4) here = a; });
    links.forEach(function (a) { a.classList.toggle('here', a === here); });
  }

  // Hero: entrance, mouse drift, zoom into the sky on scroll.
  var mx = 0, my = 0, tx = 0, ty = 0, raf = 0;
  function heroTick() {
    if (!hero) return;
    var p = Math.min(1, Math.max(0, scrollY / Math.max(1, hero.offsetHeight - stage.offsetHeight)));
    stage.style.setProperty('--z', (1.04 + 1.9 * p * p).toFixed(4));
    stage.style.setProperty('--o', Math.min(1, Math.max(0, 1 - (p - .18) * 3.6)).toFixed(3));
    stage.style.setProperty('--t', Math.min(1, Math.max(0, (p - .5) / .16)).toFixed(3));
    stage.style.setProperty('--c', Math.min(1, Math.max(0, (p - .3) / .34)).toFixed(3));
    stage.style.setProperty('--v', Math.max(0, (p - .62) / .38 * .55).toFixed(3));
    coinTick(p);
  }
  // The hero coin leaves the sky and lands on the launch line of the rehearsal chart.
  var hc = $('.hcoin'), cc = $('#air .coin'), rh = $('#rehearse');
  if (hc && cc && rh && !still) { document.body.appendChild(hc); hc.classList.add('fly'); } else hc = null;
  function coinTick(p) {
    if (!hc) return;
    var inner = hc.firstChild, d = inner.offsetWidth || 190, vh = innerHeight, sr = stage.getBoundingClientRect();
    var H = hero.offsetHeight - stage.offsetHeight, c = Math.min(1, Math.max(0, (p - .3) / .34)), x = innerWidth / 2, y, s, o = 1;
    var top = parseFloat(getComputedStyle(stage).top) || 0, y0 = top + stage.offsetHeight / 2 - .27 * vh;
    var span = Math.max(200, rh.offsetTop - top - H - 160), q = Math.min(1, Math.max(0, (scrollY - H) / span));
    if (q <= 0) { y = sr.top + sr.height / 2 + (1 - c) * .62 * vh - c * .27 * vh; s = .7 + .3 * c; o = Math.min(1, c * 3); }
    else {
      var r = (cc.querySelector('.disc') || cc).getBoundingClientRect(), e = 1 - Math.pow(1 - q, 2.4);
      var ty = Math.min(r.top + r.height / 2, vh - r.height * .75); x += (r.left + r.width / 2 - x) * e; y = y0 + (ty - y0) * e; s = 1 + (r.width / d - 1) * e;
    }
    stage.style.setProperty('--q', q.toFixed(3));
    var gone = q >= 1 || o <= 0;
    hc.style.display = gone ? 'none' : '';
    cc.style.opacity = q >= 1 ? '' : '0';
    inner.dataset.settle = q > 0 ? '1' : '';
    if (gone) return;
    hc.style.opacity = o.toFixed(3);
    hc.style.transform = 'translate(' + (x - d / 2).toFixed(1) + 'px,' + (y - d / 2).toFixed(1) + 'px) scale(' + s.toFixed(4) + ')';
  }
  function loop() {
    raf = 0; mx += (tx - mx) * .06; my += (ty - my) * .06;
    if (stage) { stage.style.setProperty('--mx', mx.toFixed(2) + 'px'); stage.style.setProperty('--my', my.toFixed(2) + 'px'); }
    if (Math.abs(tx - mx) + Math.abs(ty - my) > .05) raf = requestAnimationFrame(loop);
  }
  function onScroll() { navTick(); heroTick(); }
  addEventListener('scroll', function () { requestAnimationFrame(onScroll); }, { passive: true });
  addEventListener('resize', onScroll); onScroll();

  if (hero) {
    var img = hero.querySelector('img'), go = function () {
      requestAnimationFrame(function () { hero.classList.add('in'); setTimeout(function () { hero.classList.add('settled'); }, 2600); });
    };
    if (still) hero.classList.add('in', 'settled');
    else if (img.complete) go(); else { img.addEventListener('load', go); img.addEventListener('error', go); setTimeout(go, 2500); }
    if (!still && matchMedia('(pointer:fine)').matches) stage.addEventListener('mousemove', function (e) {
      var r = stage.getBoundingClientRect(); tx = -((e.clientX - r.left) / r.width - .5) * 22; ty = -((e.clientY - r.top) / r.height - .5) * 14; raf = raf || requestAnimationFrame(loop);
    });
    if (!still) dust($('#dust'));
  }

  // Gold dust drifting up through the open sky. Pauses when the hero is off screen.
  function dust(cv) {
    var cx = cv.getContext('2d'), W, H, d = Math.min(2, devicePixelRatio || 1), P = [], on = true, last = 0;
    function size() { W = cv.clientWidth; H = cv.clientHeight; cv.width = W * d; cv.height = H * d; cx.setTransform(d, 0, 0, d, 0, 0); }
    function seed(p, top) { var a = Math.random() * 6.283, r = Math.sqrt(Math.random()); p.x = W / 2 + Math.cos(a) * r * W * .3; p.y = top ? H + 10 : H / 2 + Math.sin(a) * r * H * .42; p.s = .6 + Math.random() * 1.9; p.v = .12 + Math.random() * .35; p.w = Math.random() * 6.283; p.l = 0; return p; }
    size(); addEventListener('resize', size);
    for (var i = 0; i < (W < 600 ? 34 : 70); i++) P.push(seed({}));
    new IntersectionObserver(function (e) { on = e[0].isIntersecting; if (on) requestAnimationFrame(draw); }).observe(cv);
    function draw(t) {
      if (!on) return; var dt = Math.min(50, t - (last || t)) / 16; last = t; cx.clearRect(0, 0, W, H);
      P.forEach(function (p) {
        p.y -= p.v * dt; p.w += .02 * dt; p.x += Math.sin(p.w) * .25 * dt; p.l = Math.min(1, p.l + .01 * dt);
        if (p.y < -10) seed(p, true);
        var a = p.l * (.45 + .4 * Math.sin(p.w * 2.3)), g = cx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.s * 3);
        g.addColorStop(0, 'rgba(255,236,176,' + a + ')'); g.addColorStop(1, 'rgba(255,214,120,0)'); cx.fillStyle = g;
        cx.beginPath(); cx.arc(p.x, p.y, p.s * 3, 0, 6.283); cx.fill();
      });
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  }
})();
