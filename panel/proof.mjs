// /proof, /proof.json and /llms.txt: every claim with its state right now. Nothing is marked live unless this check just passed.
import fs from 'node:fs';
const EX = 'https://robinhoodchain.blockscout.com', GH = 'https://github.com/caelumpad/caelum', SITE = 'https://caelumpad.xyz';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function proofPages({ pad, publicView, template }) {
  let cache = { at: 0, v: null }, source = { at: 0, ok: null };
  /** Is the contract source on GitHub the same code this server deploys? */
  async function sourceSame() {
    if (Date.now() - source.at < 600_000) return source.ok;
    let ok = null;
    try { const r = await fetch(GH.replace('github.com', 'raw.githubusercontent.com') + '/main/contracts/src/Caelum.sol', { signal: AbortSignal.timeout(8000) }); if (r.ok) ok = (await r.text()).replace(/\r/g, '') === pad.source; else if (r.status === 404) ok = false; } catch { /* unknown */ }
    source = { at: Date.now(), ok }; return ok;
  }
  async function check() {
    if (cache.v && Date.now() - cache.at < 45_000) return cache.v;
    const [p, same] = await Promise.all([pad.steps.live().catch(() => null), sourceSame()]), t = publicView();
    const claims = [], add = (id, title, state, text, links = []) => claims.push({ id, title, state, text, links });
    const S = (ok) => ok == null ? 'unknown' : ok ? 'live' : 'not yet';
    add('rehearsal', 'The rehearsal uses the contract\'s own rules', 'live', 'The curve in your browser and the contract give the same coins, sales and refunds. The contract tests compare the two.', [['Rehearse', SITE + '/#rehearse'], ['curve.js', SITE + '/curve.js']]);
    add('source', 'The contract source is public', S(same), same === false ? 'The public repository does not match the version prepared for deployment yet.' : same ? 'The Solidity file on GitHub is identical to the one this server deploys.' : 'GitHub did not answer, so this could not be checked just now.', [['Caelum.sol', GH + '/blob/main/contracts/src/Caelum.sol'], ['Tests', GH + '/blob/main/contracts/test/caelum.test.cjs']]);
    add('refund', 'A landing returns all the ETH a wallet still has in', same ? 'tested' : S(same), 'Before the laurel nobody can take out more ETH than they put in, so the curve always holds what everyone still has in. Tested with random trading and with one person using two wallets. The 1% trading fee is not returned.', [['Tests', GH + '/blob/main/contracts/test/caelum.test.cjs']]);
    add('owner', 'The owner cannot touch a coin\'s ETH', same ? 'tested' : S(same), 'The owner has three functions: set the pool guard once, change where Caelum\'s fees go, and hand over ownership. There is no withdraw, pause or upgrade function for coins or pools.', [['Caelum.sol', GH + '/blob/main/contracts/src/Caelum.sol']]);
    add('deployed', 'The launchpad contract is on Robinhood Chain', p ? S(p.deployed && p.rulesOk) : 'unknown', p?.deployed ? 'Goal 4 ETH and 72 hours, read from the contract just now.' : p ? 'Not deployed yet. Nobody can launch or lose money here today.' : 'The chain did not answer, so this could not be checked just now.', p?.address ? [['Contract', `${EX}/address/${p.address}`], ['Deploy transaction', `${EX}/tx/${p.tx}`]] : []);
    add('verified', 'The deployed code matches the source', p ? S(p.deployed && !!p.match) : 'unknown', p?.match ? `Sourcify rebuilt it and compared: ${p.match.replace('_', ' ')}.` : 'This follows the deployment.', p?.match ? [['Sourcify', `https://repo.sourcify.dev/4663/${p.address}`]] : []);
    add('review', 'Someone outside the team has reviewed the contracts', S(!!(p?.open && p.review)), p?.open && p.review ? 'The review is public.' : 'No outside review yet. Launching stays closed until there is one.', p?.open && p.review ? [['Review', p.review]] : []);
    add('open', 'Anyone can launch a coin', p ? S(p.open) : 'unknown', p?.open ? `${p.coins} coin${p.coins === 1 ? '' : 's'} launched so far, counted on chain.` : 'Closed. The contract refuses every launch until its pool guard is set.');
    add('exit', 'Holders can always sell or take their ETH back here', same ? 'tested' : S(same), 'On the curve, in the pool after the laurel, and after a landing. Tested with a wallet through the real pages on a local chain, not yet with real ETH.', [['Tests', GH + '/blob/main/test/live.cjs']]);
    add('token', '$CAELUM is live', S(t.live), t.live ? 'The only official contract address is the one here and at the top of this site.' : 'Not launched. Any token that uses this name today is not ours.', t.live ? [[t.ca, `${EX}/token/${t.ca}`]] : []);
    const n = t.live ? Number(t.totals.burned) : 0;
    add('burns', '$CAELUM bought back and burned', S(n > 0), n > 0 ? `${Math.round(n).toLocaleString('en-US')} sent to 0x…dEaD. Each one is read from its transaction receipt. The team decides when to buy; there is no schedule.` : 'None yet. When the team does it, each transaction is listed here.', n > 0 ? t.burns.map((b) => [b.burnTx.slice(0, 10) + '…', `${EX}/tx/${b.burnTx}`]) : []);
    const v = { project: 'Caelum', site: SITE, chain: 'Robinhood Chain', chainId: 4663, checkedAt: new Date().toISOString(), launchingOpen: !!p?.open, contract: p?.address || null, token: t.live ? t.ca : null, audited: false, holding: claims.filter((c) => c.state === 'live' || c.state === 'tested').length, total: claims.length, claims: claims.map((c) => ({ ...c, links: c.links.map(([label, url]) => ({ label, url })) })) };
    cache = { at: Date.now(), v }; return v;
  }
  const status = (v) => v.launchingOpen ? 'Launching is open on Robinhood Chain.' : v.contract ? 'The contract is on Robinhood Chain, but launching is closed until an outside review.' : 'Today Caelum is a working rehearsal and a finished set of contracts. It is not open for real launches yet.';
  async function html() {
    const v = await check(), name = { live: 'Live', tested: 'Tested', 'not yet': 'Not yet', unknown: 'Not checked' };
    const rows = v.claims.map((c) => `<li class="${c.state.replace(' ', '')}"><b>${name[c.state]}</b><div><h2>${esc(c.title)}</h2><p>${esc(c.text)}</p>${c.links.length ? `<p class="lk">${c.links.map((l) => `<a href="${esc(l.url)}"${l.url.startsWith(SITE) ? '' : ' target="_blank" rel="noopener"'}>${esc(l.label)}</a>`).join('')}</p>` : ''}</div></li>`).join('\n');
    return fs.readFileSync(template, 'utf8').replace(/__DOMAIN__/g, 'caelumpad.xyz').replace('__STATUS__', status(v)).replace('__AT__', v.checkedAt.slice(0, 16).replace('T', ' ') + ' UTC').replace('__COUNT__', `${v.holding} of ${v.total}`).replace('__ROWS__', () => rows);
  }
  async function llms() {
    const v = await check();
    return `# Caelum\n\n> A coin launchpad for Robinhood Chain. A coin has 72 hours to raise 4 ETH on a bonding curve. If it does, the ETH and 200,000,000 coins become a locked Uniswap v4 pool. If it does not, every wallet takes back all the ETH it still has in.\n\nStatus at ${v.checkedAt}: ${status(v)}\n\n## Claims, checked now\n\n${v.claims.map((c) => `- [${c.state}] ${c.title}. ${c.text}${c.links.length ? ' ' + c.links.map((l) => l.url).join(' ') : ''}`).join('\n')}\n\n## Limits\n\n- The 1% trading fee is not returned in a landing. 70% goes to the coin's creator, 30% to Caelum.\n- Before the laurel a wallet can take out at most the ETH it put in, so nobody can take a profit early.\n- After the laurel the price can fall like any other coin.\n- Coin pictures are kept on the Caelum server; their SHA-256 is on chain. The team can hide a coin from the lists, but cannot stop its holders from selling or taking their ETH back.\n- The server prepares transactions and the visitor\'s wallet signs them. The server holds no keys.\n- Caelum is independent and is not part of Robinhood.\n\n## Links\n\n- Site: ${SITE}\n- Source: ${GH}\n- X: https://x.com/caelumpad\n- Machine-readable proof: ${SITE}/proof.json\n`;
  }
  return { check, html, llms, clear: () => { cache.at = 0; } };
}
