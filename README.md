# Caelum

**Every coin starts on the ground.**

Caelum is a coin launchpad for Robinhood Chain built around one rule: a coin that never makes it lands softly.

- Every coin gets **72 hours** to reach the **laurel at 4 ETH**.
- Reach it in time and the coin graduates: the ETH and the last 200M tokens become a trading pool nobody can withdraw.
- Miss it and the coin **lands**: trading stops for good and every wallet takes back all the ETH it still has in.
- Until the laurel no wallet can take out more ETH than it put in. That is why a landing can pay everyone.

Live site: https://caelumpad.xyz · X: https://x.com/caelumpad

## Status

| Part | State |
|---|---|
| Site and rehearsal (`site/`) | Live. The rehearsal runs the contract's rules in the browser, with no wallet and no real money. |
| Launching and trading (`site/coins.html`, `site/coin.html`, `panel/market.mjs`) | Built and tested from launch to pool with a test wallet on a local chain. The contract is deployed, launching is still closed, and it has not handled real ETH yet. |
| Owner panel (`panel/`) | Live. Posts the $CAELUM contract address to the site, buys back $CAELUM with ETH and sends it to `0x…dEaD`, and burns the dev wallet. |
| Launchpad contracts (`contracts/`) | Written and tested against the real Uniswap v4 PoolManager on a local chain (95 checks), and simulated on Robinhood Chain's current state. Deployed on Robinhood Chain at [`0xba4ffA9A2452a5CF35D64CAC2011796f77Dbe4D3`](https://robinhoodchain.blockscout.com/address/0xba4ffA9A2452a5CF35D64CAC2011796f77Dbe4D3), source verified on [Sourcify](https://sourcify.dev/server/v2/contract/4663/0xba4ffA9A2452a5CF35D64CAC2011796f77Dbe4D3) (exact match). Launching is closed and the contract holds no ETH. Not audited: real launches open after an outside review. |
| $CAELUM | Not launched. |

The current state of every claim, checked against the chain: https://caelumpad.xyz/proof

## The rules

All numbers live in one file, `site/config.js`, and both the page text and the rehearsal read from it:

| Rule | Value |
|---|---|
| Supply per coin | 1,000,000,000 |
| Sold on the curve | 800,000,000 |
| Kept for the pool | 200,000,000 |
| Laurel | 4 ETH |
| Time limit | 72 hours |
| Trading fee | 1% |
| Selling before the laurel | at most the ETH the wallet put in; coins above that stay in the wallet |
| Landing refund | all ETH the wallet still has in, after the 1% fee per trade |

The bonding curve and the soft-landing split are in `site/curve.js`.

## Run it

```bash
python build.py                 # writes site/*.html
npx serve site                  # or any static server
node test/curve.test.cjs        # curve and landing maths
```

Owner panel:

```bash
cd panel && npm install
node test-panel.mjs             # posting the CA, buyback and dev burn, dry-run on real Pons v2 and v3 coins
node test-server.mjs            # the server stays up whatever a stranger sends
node test-pad.mjs               # simulates deploy, launch, laurel and pool trades on Robinhood Chain; sends nothing
node test-market.mjs            # coins, quotes, trades, landing and pool on a local chain
node server.mjs                 # listens on 127.0.0.1:5768
```

The server never holds a key. Every action is a transaction the owner signs in their own wallet. Dollar prices come from the ETH/USDG pool on Robinhood Chain.

Visitors work the same way: the server reads coins and trades from the contract's events, prepares a transaction and simulates it, and the visitor's own wallet signs it. Quotes allow the price to move by at most 3% before the chain refuses the trade.

```bash
node test/live.cjs desk         # or phone: launch, buy, sell, laurel, pool and fees through the real pages (needs Playwright and Chrome)
```

A coin's name, ticker, text and link are written to the chain at launch. Its picture is kept on the Caelum server and only its SHA-256 is on chain. The owner can hide a coin from the lists; its holders can still sell or take their ETH back.

## Contracts

`contracts/src/Caelum.sol` holds three contracts:

- **Caelum**, the launchpad. A coin's curve, its 72-hour clock, the laurel and the soft landing all live here.
- **CaelumToken**, one per coin. Until the laurel it only moves between a wallet and the curve, so a landing pays exactly the wallets that paid in. A sale before the laurel pays at most what the wallet still has in, so the ETH on the curve always equals the sum of what every wallet has in, to the wei. One person with several wallets cannot take another buyer's ETH; the tests include that attack. At the laurel it becomes a normal ERC-20 and the launchpad loses every special right over it.
- **CaelumHook**, a Uniswap v4 hook that lets only the launchpad open a coin's pool, so nobody can open it early at a wrong price.

At the laurel the 4 ETH and 200,000,000 coins go into a full-range Uniswap v4 pool (1% fee) at the curve's last price. The launchpad holds that position and has no function that removes it. `swap` lets holders trade in that pool through the launchpad with no extra fee, and the pool stays open to every other Uniswap v4 router. Pool fees can be collected by anyone and go 70% to the creator, 30% to the treasury. The owner can only change the treasury address, hand over ownership, and set the hook once, which is what opens launching. No function lets anyone move a coin's ETH.

```bash
cd contracts && npm install
node build.cjs                  # compiles; the first run also compiles Uniswap v4 PoolManager for the tests
node test/caelum.test.cjs       # launch, curve, laurel, pool, landing, refunds, two-wallet attack, random trading
```

The tests check the contracts against the site rehearsal (`site/curve.js`): the same buys, sells and refunds give the same numbers.

## $CAELUM

$CAELUM is not live yet. It will launch on Pons, paired with ETH. The only official contract address will be the one shown at the top of caelumpad.xyz.

## License

MIT. Fonts: Castoro Titling and Hanken Grotesk (SIL Open Font License).
