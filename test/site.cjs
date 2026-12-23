// node test/site.cjs : checks every page and takes screenshots into test/shots
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const http = require('http'), fs = require('fs'), path = require('path'), A = require('assert');
const S = path.join(__dirname, '../site'), O = path.join(__dirname, 'shots') + '/'; fs.mkdirSync(O, { recursive: true });
const T = { html: 'text/html', css: 'text/css', js: 'text/javascript', webp: 'image/webp', svg: 'image/svg+xml', woff2: 'font/woff2', jpg: 'image/jpeg', png: 'image/png' };
const srv = http.createServer((q, r) => { if (q.url === '/api/pad') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end('{"open":false,"coins":[]}'); } let f = path.join(S, decodeURIComponent(q.url.split('?')[0])); if (f.endsWith(path.sep)) f += 'index.html'; fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': T[f.split('.').pop()] || 'text/plain' }); r.end(e ? '' : d); }); });
(async () => {
  await new Promise(r => srv.listen(0, r)); const U = 'http://localhost:' + srv.address().port + '/', b = await chromium.launch({ channel: 'chrome' }), bad = [];
  async function run(tag, w, h) {
    const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: w < 600 }), p = await c.newPage();
    p.on('console', m => m.type() === 'error' && bad.push(tag + ' ' + m.text())); p.on('pageerror', e => bad.push(tag + ' ' + e)); p.on('response', r => r.status() >= 400 && bad.push(tag + ' ' + r.url()));
    const shot = n => p.screenshot({ path: O + tag + '-' + n + '.png' }), wide = async () => A.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, tag + ' sideways scroll');
    const note = () => p.textContent('#note'), see = async s => { await p.evaluate(x => { document.documentElement.style.scrollBehavior = 'auto'; document.querySelector(x).scrollIntoView(); }, s); await p.waitForTimeout(1500); };
    await p.goto(U, { waitUntil: 'networkidle' }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(3200); await wide(); await shot('1-hero');
    await p.evaluate(h => scrollTo(0, h * .62), h); await p.waitForTimeout(400); await shot('2-zoom');
    await p.check('[value=crowd]', { force: true }); await p.click('[data-buy="1"]'); await p.check('[value=you]', { force: true }); await p.click('[data-buy="0.5"]'); await p.waitForTimeout(300);
    await see('#rehearse'); A.match(await p.textContent('#raised'), /1\.4[89]/); await p.click('[data-buy="0.1"]'); await p.waitForTimeout(500); await shot('3-sky'); await p.waitForTimeout(800);
    await p.click('#wait'); A.equal(await p.textContent('#hold'), '0'); A.match(await note(), /takes back all the ETH.*you get 0\.(58|59) ETH/); await p.waitForTimeout(1200); if (w < 600) await see('.desk'); await shot('4-landed');
    await p.click('#reset'); for (let i = 0; i < 5; i++) if (await p.isEnabled('[data-buy="1"]')) await p.click('[data-buy="1"]');
    A.match(await note(), /laurel/); await p.waitForTimeout(1300); A.equal(await p.textContent('#cap'), '20.0 ETH'); if (w < 600) await see('#rehearse'); await p.waitForTimeout(1500); await shot('5-laurel');
    await see('.rise'); await shot('6-rise'); await see('#rules'); await shot('7-rules'); await see('#questions'); await shot('8-questions');
    await p.goto(U + 'launch.html', { waitUntil: 'networkidle' }); await p.addStyleTag({ content: 'html{scroll-behavior:auto!important}' }); await wide(); await p.click('#form .reh'); A(await p.isVisible('#e-name') && await p.isVisible('#e-tick'));
    await p.fill('#name', 'Morning Star'); await p.fill('#tick', 'st-ar'); A.equal(await p.inputValue('#tick'), 'STAR'); await p.fill('#desc', 'First light over the marble.'); await p.fill('#first', '0.25');
    await p.setInputFiles('#img', S + '/assets/sky.webp'); await p.waitForSelector('#face img:not(.angel)', { state: 'attached' }); await p.waitForSelector('#thumb:not([hidden])'); await p.waitForTimeout(300); A.equal(await p.locator('.err:visible').count(), 0); await p.screenshot({ path: O + tag + '-9-launch.png', fullPage: true });
    await p.click('#form .reh'); await p.waitForURL('**/index.html*', { waitUntil: 'commit', timeout: 15000 }); await p.waitForSelector('#note:not(:empty)'); await p.waitForTimeout(1800); A.match(await note(), /STAR/); A(await p.$('#face img:not(.angel)')); await shot('10-mine');
    await c.close();
  }
  await (process.argv[2] === 'phone' ? run('phone', 390, 844) : run('desk', 1440, 820)); await b.close(); srv.close();
  console.log(bad.length ? bad : 'all checks passed');
})().catch(e => { console.error(e); process.exit(1); });
