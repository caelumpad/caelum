# Caelum

**Every coin starts on the ground.**

Caelum is a coin launchpad for Robinhood Chain built around one rule: a coin that never makes it lands softly.

- Every coin gets **72 hours** to reach the **laurel at 4 ETH**.
- Reach it in time and the coin graduates: the ETH and the last 200M tokens become a trading pool nobody can withdraw.
- Miss it and the coin **lands**: trading stops for good and the ETH left in the curve is split between the wallets still holding, by how much each one holds.

Live site: https://caelumpad.xyz · X: https://x.com/caelumpad

## Status

| Part | State |
|---|---|
| Site and rehearsal (`site/`) | Live. The rehearsal runs the planned rules in the browser, with no wallet and no real money. |
| Owner panel (`panel/`) | Live. Posts the $CAELUM contract address to the site, buys back $CAELUM with ETH and sends it to `0x…dEaD`, and burns the dev wallet. |
| Launchpad contracts | Not written yet. Real launches open only after they are written, tested and reviewed. |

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

## $CAELUM

$CAELUM trades on Pons, paired with ETH. The only official contract address is the one shown at the top of caelumpad.xyz.

## License

MIT. Fonts: Castoro Titling and Hanken Grotesk (SIL Open Font License).
