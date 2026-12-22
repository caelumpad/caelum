const make=require('../site/curve.js'),A=require('assert');
const c={supply:1e9,curveTokens:8e8,poolTokens:2e8,goalEth:4,feePct:1};
let k=make(c);const near=(a,b,e=1e-6)=>A(Math.abs(a-b)<=e*Math.max(1,Math.abs(b)),a+' vs '+b);
near(k.cap(),1.25);k.buy('a',100);A.equal(k.s.state,'laurel');near(k.cap(),20);near(k.price()*2e8,4);near(k.s.w.a.tokens,8e8);A(!k.buy('a',1)&&!k.sell('a',1)&&!k.land());
k=make(c);k.buy('a',.5);const t=k.wal('a').tokens;k.sell('a',t);near(k.s.raised,0);near(k.wal('a').got,.5*.99*.99);
let max=0;for(let r=0;r<4000;r++){k=make(c);for(let i=0;i<25;i++){const n='w'+(Math.random()*6|0);Math.random()<.65?k.buy(n,Math.random()*.4):k.sell(n,k.wal(n).tokens*Math.random());
 const s=k.s;A(s.raised>=-1e-9&&s.raised<=4+1e-9);near(Object.values(s.w).reduce((x,w)=>x+w.tokens,0),s.sold,1e-6)}
 const had=k.s.raised,b=JSON.parse(JSON.stringify(k.s.w));const L=k.land();if(L){const p=Object.values(L.paid).reduce((x,y)=>x+y,0);A(p<=had+1e-9);near(p,had,1e-6);for(const n in b)A(L.paid[n]<=Math.max(0,b[n].net)+1e-9);max=Math.max(max,L.pct)}}
console.log('curve ok, best landing pct',max.toFixed(3));
