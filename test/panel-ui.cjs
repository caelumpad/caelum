// PANEL_RPC=... node test/panel-ui.cjs : the owner panel in a real browser: claim, post the CA, quote a buyback, check a dev burn. Nothing is signed or sent.
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright'), fs = require('fs'), os = require('os'), path = require('path'), A = require('assert'), { spawn } = require('child_process'), { ethers } = require('../panel/node_modules/ethers');
setTimeout(() => { console.log('STOPPED after 70 s'); process.exit(1); }, 70000).unref();
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cui-')), port = 20000 + Math.floor(Math.random() * 20000), w = ethers.Wallet.createRandom(), CA = '0xba082bc1b1C1cE001D19E48A1B103Af22e0532ce'.toLowerCase(); fs.copyFileSync(path.join(__dirname, '../site/config.js'), path.join(dir, 'config.js'));
  const kid = spawn(process.execPath, ['server.mjs'], { cwd: path.join(__dirname, '../panel'), env: { ...process.env, PORT: port, OWNER_PATH: '/owner-0123456789abcdef', PANEL_DIR: dir, SITE_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] }); process.on('exit', () => kid.kill()); await new Promise((k) => kid.stdout.once('data', k));
  const b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' }), bad = []; p.on('pageerror', (e) => bad.push(String(e))); p.setDefaultTimeout(25000); let sends = 0;
  await p.exposeFunction('__rpc', async (m, a) => { if (/Accounts/.test(m)) return [w.address]; if (m === 'eth_chainId') return '0x1237'; if (m === 'personal_sign') return w.signMessage(ethers.toUtf8String(a[0])); if (m === 'eth_sendTransaction') { sends++; throw new Error('User rejected'); } return null; }); await p.addInitScript(() => { window.ethereum = { on() {}, request: (r) => window.__rpc(r.method, r.params) }; });
  const ok = (m) => console.log('PASS', m), txt = (s) => p.textContent(s);
  try {
    await p.goto(`http://127.0.0.1:${port}/owner-0123456789abcdef`); await p.click('#connect'); await p.waitForSelector('#ca:visible'); ok('the first wallet claims and opens the panel');
    await p.fill('#ca', CA); await p.click('#caSave'); await p.waitForFunction(() => /Posted/.test(document.querySelector('#caMsg').textContent)); A(fs.readFileSync(path.join(dir, 'config.js'), 'utf8').toLowerCase().includes(CA)); await p.waitForFunction(() => /Pons v2 pool/.test(document.querySelector('#caState').textContent)); ok('posting the CA puts it on the site and finds its Pons v2 pool');
    await p.fill('#usd', '10'); await p.click('#quoteBtn'); await p.waitForFunction(() => /0x…dEaD/.test(document.querySelector('#quote').textContent)); A.match(await txt('#quote'), /creator tax3%/); ok('a $10 buyback is quoted: ' + (await txt('#quote')).slice(0, 170));
    await p.click('#devCheck'); await p.waitForFunction(() => /holds 0/.test(document.querySelector('#devMsg').textContent)); A(await p.isDisabled('#devBtn')); ok('dev burn stays locked while the wallet holds nothing'); await p.screenshot({ path: path.join(__dirname, 'shots/panel.png'), fullPage: true });
    A.equal(sends, 0); A.deepEqual(bad, []); ok('no script errors, nothing was sent to the wallet to sign');
  } catch (e) { console.log(String(e).slice(0, 400), '| page:', (await txt('body').catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)); process.exitCode = 1; await p.screenshot({ path: path.join(__dirname, 'shots/panel.png'), fullPage: true }); }
  await b.close(); kid.kill(); fs.rmSync(dir, { recursive: true, force: true }); process.exit();
})();
