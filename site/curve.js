// Constant-product curve with virtual reserves chosen so the last curve price equals the opening pool price.
(function (root) {
  function make(c) {
    var C = c.curveTokens, P = c.poolTokens, R = c.goalEth;
    // (R+v) / (T0-C) = R / P   and   (R+v)(T0-C) = v*T0   =>   T0 = C^2 / (C - P)
    var T0 = (C * C) / (C - P);
    var V = R * (T0 - C) / P - R, K = V * T0;
    var s = { raised: 0, sold: 0, fees: 0, state: 'sky', w: {} };
    function wal(n) { return s.w[n] || (s.w[n] = { tokens: 0, net: 0, spent: 0, got: 0 }); }
    function price() { return (V + s.raised) / (T0 - s.sold); }
    function buy(n, eth) {
      if (s.state !== 'sky' || !(eth > 0)) return null;
      var f = c.feePct / 100, room = R - s.raised, net = eth * (1 - f), used = eth;
      if (net >= room) { net = room; used = room / (1 - f); }
      var out = net >= room ? C - s.sold : (T0 - s.sold) - K / (V + s.raised + net);
      var w = wal(n); s.raised += net; s.sold += out; s.fees += used - net;
      w.tokens += out; w.net += net; w.spent += used;
      if (R - s.raised < 1e-9) { s.raised = R; s.sold = C; s.state = 'laurel'; }
      return { tokens: out, used: used, back: eth - used };
    }
    // Until the laurel a wallet can take out at most the ETH it still has in. If its coins are worth more,
    // only as many as cover that are taken and it keeps the rest.
    function quoteSell(n, t) {
      var w = wal(n), x = V + s.raised, y = T0 - s.sold; t = Math.min(t, w.tokens);
      var gross = x - K / (y + t), capped = false;
      if (gross > w.net + 1e-12) { gross = w.net; t = Math.min(t, K / (x - gross) - y); capped = true; }
      return { gross: Math.max(0, gross), tokens: t, eth: Math.max(0, gross) * (1 - c.feePct / 100), capped: capped };
    }
    function sell(n, t) {
      var w = wal(n); t = Math.min(t, w.tokens);
      if (s.state !== 'sky' || !(t > 0)) return null;
      var q = quoteSell(n, t), gross = q.gross, fee = gross * c.feePct / 100; t = q.tokens;
      if (!(gross > 1e-12)) return null;
      s.raised -= gross; s.sold -= t; s.fees += fee; w.tokens -= t; w.net -= gross; w.got += gross - fee;
      if (s.sold < 1e-3) { s.sold = 0; s.raised = 0; }
      return { eth: gross - fee, tokens: t, capped: q.capped };
    }
    // Soft landing: every wallet takes back all the ETH it still has in. The curve always holds exactly that much.
    function land() {
      if (s.state !== 'sky') return null;
      var k, paid = {};
      for (k in s.w) { paid[k] = s.w[k].net; s.w[k].got += paid[k]; s.w[k].net = 0; s.w[k].tokens = 0; }
      s.state = 'landed'; return { paid: paid };
    }
    return { s: s, wal: wal, price: price, buy: buy, sell: sell, quoteSell: quoteSell, land: land, cap: function () { return price() * c.supply; }, capAt: function (e) { return (V + e) * (V + e) / K * c.supply; } };
  }
  root.Curve = make; if (typeof module !== 'undefined') module.exports = make;
})(typeof window !== 'undefined' ? window : globalThis);
