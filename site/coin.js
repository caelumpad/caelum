// The coin being prepared is kept in this browser tab only.
window.Coin = {
  get: function () { try { return JSON.parse(sessionStorage.getItem('caelum-coin')) || {}; } catch (e) { return {}; } },
  set: function (c) { try { sessionStorage.setItem('caelum-coin', JSON.stringify(c)); } catch (e) {} },
  face: function (el, c) {
    el.textContent = '';
    if (/^data:image\//.test(c.img || '')) { var i = new Image(); i.alt = ''; i.src = c.img; el.appendChild(i); }
    else { var m = new Image(); m.alt = ''; m.className = 'angel'; m.src = 'assets/coin-face.webp'; el.appendChild(m); }
  }
};
