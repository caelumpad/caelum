# Caelum

**Every coin starts on the ground.**

Caelum is a coin launchpad for Robinhood Chain built around one rule: a coin that never makes it lands softly.

- Every coin gets **72 hours** to reach the **laurel at 4 ETH**.
- Reach it in time and the coin graduates: the ETH and the last 200M tokens become a trading pool nobody can withdraw.
- Miss it and the coin **lands**: trading stops for good and the ETH left on the curve goes back to the wallets that still have ETH in, every wallet at the same percentage.

Live site: https://caelumpad.xyz · X: https://x.com/caelumpad

## Status

| Part | State |
|---|---|
| Site and rehearsal (`site/`) | Live. The rehearsal runs the planned rules in the browser, with no wallet and no real money. |
| Owner panel (`panel/`) | Live. Posts the $CAELUM contract address to the site, buys back $CAELUM with ETH and sends it to `0x…dEaD`, and burns the dev wallet. |
| Launchpad contracts (`contracts/`) | Written and tested against the real Uniswap v4 PoolManager on a local chain (73 checks). Not deployed yet. Real launches open after an outside review and the mainnet deploy. |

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
| Landing fee | none |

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
node test-panel.mjs             # read-only checks against Robinhood Chain
node server.mjs                 # listens on 127.0.0.1:5768
```

The panel never holds a key. Every action is a transaction the owner signs in their own wallet. Prices come from the ETH/USDG pool on Robinhood Chain.

## Contracts

`contracts/src/Caelum.sol` holds three contracts:

- **Caelum**, the launchpad. A coin's curve, its 72-hour clock, the laurel and the soft landing all live here.
- **CaelumToken**, one per coin. Until the laurel it only moves between a wallet and the curve, so a landing pays exactly the wallets that paid in. At the laurel it becomes a normal ERC-20 and the launchpad loses every special right over it.
- **CaelumHook**, a Uniswap v4 hook that lets only the launchpad open a coin's pool, so nobody can open it early at a wrong price.

At the laurel the 4 ETH and 200,000,000 coins go into a full-range Uniswap v4 pool (1% fee) at the curve's last price. The launchpad holds that position and has no function that removes it. Pool fees can be collected by anyone and go 70% to the creator, 30% to the treasury. The owner can only change the treasury address, hand over ownership, and set the hook once. No function lets anyone move a coin's ETH.

```bash
cd contracts && npm install
node build.cjs                  # compiles; the first run also compiles Uniswap v4 PoolManager for the tests
node test/caelum.test.cjs       # launch, curve, laurel, pool, landing, refunds, re-entry
```

The tests check the contracts against the site rehearsal (`site/curve.js`): the same buys, sells and refunds give the same numbers.

## $CAELUM

$CAELUM trades on Pons, paired with ETH. The only official contract address is the one shown at the top of caelumpad.xyz.

## License

MIT. Fonts: Castoro Titling and Hanken Grotesk (SIL Open Font License).
