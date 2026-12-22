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
    function quoteSell(t) { return s.raised - (K / (T0 - s.sold + t) - V); }
    function sell(n, t) {
      var w = wal(n); t = Math.min(t, w.tokens);
      if (s.state !== 'sky' || !(t > 0)) return null;
      var gross = Math.min(quoteSell(t), s.raised), fee = gross * c.feePct / 100;
      s.raised -= gross; s.sold -= t; s.fees += fee; w.tokens -= t; w.net -= gross; w.got += gross - fee;
      if (s.sold < 1e-3) { s.sold = 0; s.raised = 0; }
      return { eth: gross - fee };
    }
    // Soft landing: the ETH left is shared by what each wallet still has in, so everyone gets the same percentage.
    function land() {
      if (s.state !== 'sky') return null;
      var sum = 0, k; for (k in s.w) sum += Math.max(0, s.w[k].net);
      var pct = sum > 0 ? Math.min(1, s.raised / sum) : 0, paid = {};
      for (k in s.w) { paid[k] = Math.max(0, s.w[k].net) * pct; s.w[k].got += paid[k]; s.w[k].tokens = 0; }
      s.state = 'landed'; return { pct: pct, paid: paid };
    }
    return { s: s, wal: wal, price: price, buy: buy, sell: sell, quoteSell: quoteSell, land: land, cap: function () { return price() * c.supply; }, capAt: function (e) { return (V + e) * (V + e) / K * c.supply; } };
  }
  root.Curve = make; if (typeof module !== 'undefined') module.exports = make;
})(typeof window !== 'undefined' ? window : globalThis);
