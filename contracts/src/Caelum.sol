// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {FullMath} from "@uniswap/v4-core/src/libraries/FullMath.sol";

/// @title Caelum coin
/// @notice A fixed-supply ERC-20. While the coin is on its curve it only moves to and from the launchpad,
/// so the soft-landing refund always goes to the wallets that actually paid in. At the laurel it becomes
/// a normal token and the launchpad loses every special right over it.
contract CaelumToken {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    uint256 public immutable totalSupply;
    address public immutable pad;
    bool public free;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory name_, string memory symbol_, uint256 supply) {
        name = name_;
        symbol = symbol_;
        pad = msg.sender;
        totalSupply = supply;
        balanceOf[msg.sender] = supply;
        emit Transfer(address(0), msg.sender, supply);
    }

    /// @notice Called once by the launchpad when the coin reaches the laurel.
    function release() external {
        require(msg.sender == pad, "Caelum: launchpad only");
        free = true;
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _move(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        // The launchpad takes back coins that are sold into the curve. This right ends at the laurel.
        if (!(msg.sender == pad && !free)) {
            uint256 a = allowance[from][msg.sender];
            if (a != type(uint256).max) {
                require(a >= value, "Caelum: allowance");
                allowance[from][msg.sender] = a - value;
            }
        }
        _move(from, to, value);
        return true;
    }

    function _move(address from, address to, uint256 value) internal {
        require(free || from == pad || to == pad, "Caelum: trades on the curve only until the laurel");
        uint256 b = balanceOf[from];
        require(b >= value, "Caelum: balance");
        unchecked {
            balanceOf[from] = b - value;
        }
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}

/// @title Caelum pool guard
/// @notice A Uniswap v4 hook that only lets the launchpad open a pool with it, so nobody can open a coin's
/// pool early at a wrong price and block its laurel.
contract CaelumHook {
    address public immutable pad;

    constructor(address pad_) {
        pad = pad_;
    }

    function beforeInitialize(address sender, PoolKey calldata, uint160) external view returns (bytes4) {
        require(sender == pad, "Caelum: pools open only at the laurel");
        return IHooks.beforeInitialize.selector;
    }
}

/// @title Caelum launchpad
/// @notice Every coin gets a fixed time on a bonding curve to raise the laurel amount.
/// Reach it: the raised ETH and the pool share of the supply become a full-range Uniswap v4 pool that
/// this contract holds and can never remove. Miss it: trading stops and every wallet takes back all the
/// ETH it still has in.
/// The rule that makes this safe: until the laurel no wallet can take out more ETH than it put in. So the
/// ETH on the curve always equals the sum of what every wallet still has in, to the wei, and one person
/// using several wallets can never walk away with somebody else's ETH.
contract Caelum is IUnlockCallback {
    enum State {
        None,
        Sky,
        Laurel,
        Pool
    }

    struct Coin {
        address creator;
        uint64 deadline;
        State state;
        uint128 liquidity;
        uint256 raised; // ETH on the curve, always equal to the sum of net over all wallets
        uint256 sold; // coins out of the curve
    }

    uint256 public constant SUPPLY = 1_000_000_000 ether;
    uint256 public constant CURVE = 800_000_000 ether;
    uint256 public constant POOL = 200_000_000 ether;
    uint256 public constant FEE_BPS = 100; // 1% on every curve trade
    uint256 public constant CREATOR_BPS = 7000; // creator share of fees
    uint24 public constant LP_FEE = 10_000; // 1% pool fee
    int24 public constant SPACING = 200;
    int24 public constant LOWER = -887_200;
    int24 public constant UPPER = 887_200;
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    IPoolManager public immutable manager;
    uint256 public immutable goal;
    uint256 public immutable window;
    uint256 internal immutable T0; // virtual coin reserve at the start
    uint256 internal immutable V; // virtual ETH reserve at the start
    uint256 internal immutable K;

    address public owner;
    address public treasury;
    IHooks public hook;

    mapping(address => Coin) public coins;
    mapping(address => mapping(address => uint256)) public net; // ETH a wallet still has in a coin, after fees
    mapping(address => uint256) public owed;
    address[] public allCoins;
    uint256 private _lock = 1;

    event Launched(address indexed token, address indexed creator, string name, string symbol, string info, uint256 deadline);
    event Trade(address indexed token, address indexed trader, bool buy, uint256 eth, uint256 coins, uint256 fee, uint256 raised, uint256 sold);
    event Laurel(address indexed token);
    event PoolOpened(address indexed token, uint128 liquidity, uint256 eth, uint256 coins);
    event PoolTrade(address indexed token, address indexed trader, bool buy, uint256 eth, uint256 coins);
    event Refund(address indexed token, address indexed wallet, uint256 eth);
    event PoolFees(address indexed token, uint256 eth, uint256 coins);
    event Withdraw(address indexed to, uint256 eth);
    event Owner(address owner);
    event Treasury(address treasury);
    event HookSet(address hook);

    modifier guard() {
        require(_lock == 1, "Caelum: busy");
        _lock = 2;
        _;
        _lock = 1;
    }

    modifier onlyOwner() {
        require(msg.sender == owner, "Caelum: owner only");
        _;
    }

    constructor(IPoolManager manager_, address treasury_, uint256 goal_, uint256 window_) {
        require(treasury_ != address(0) && goal_ > 0 && window_ > 0, "Caelum: bad setup");
        manager = manager_;
        owner = msg.sender;
        treasury = treasury_;
        goal = goal_;
        window = window_;
        // Virtual reserves chosen so the last price on the curve equals the opening price of the pool:
        // (goal + V) / (T0 - CURVE) = goal / POOL and (goal + V)(T0 - CURVE) = V * T0
        uint256 t0 = CURVE * CURVE / (CURVE - POOL);
        uint256 v = goal_ * (t0 - CURVE) / POOL - goal_;
        T0 = t0;
        V = v;
        K = v * t0;
    }

    // ---------------------------------------------------------------- setup

    /// @notice Deploys the pool guard once. The salt is mined off-chain so the hook address carries only
    /// the beforeInitialize permission bit.
    function setHook(bytes32 salt) external onlyOwner {
        require(address(hook) == address(0), "Caelum: hook already set");
        CaelumHook h = new CaelumHook{salt: salt}(address(this));
        require(uint160(address(h)) & 0x3FFF == 0x2000, "Caelum: wrong hook address");
        hook = IHooks(address(h));
        emit HookSet(address(h));
    }

    function setTreasury(address t) external onlyOwner {
        require(t != address(0), "Caelum: zero");
        treasury = t;
        emit Treasury(t);
    }

    function setOwner(address o) external onlyOwner {
        owner = o;
        emit Owner(o);
    }

    // ---------------------------------------------------------------- launch and trade

    /// @notice Launch a coin. Any ETH sent is the creator's first buy.
    /// @param info description, link and picture hash as JSON. It is only written to the event log.
    function launch(string calldata name_, string calldata symbol_, string calldata info, uint256 minCoins) external payable guard returns (address token) {
        require(address(hook) != address(0), "Caelum: not open yet");
        uint256 nl = bytes(name_).length;
        uint256 sl = bytes(symbol_).length;
        require(nl > 0 && nl <= 32 && sl > 0 && sl <= 10, "Caelum: name 1-32, ticker 1-10");
        require(bytes(info).length <= 1200, "Caelum: info too long");
        token = address(new CaelumToken(name_, symbol_, SUPPLY));
        Coin storage c = coins[token];
        c.creator = msg.sender;
        c.deadline = uint64(block.timestamp + window);
        c.state = State.Sky;
        allCoins.push(token);
        emit Launched(token, msg.sender, name_, symbol_, info, c.deadline);
        if (msg.value > 0) _buy(token, minCoins);
    }

    function buy(address token, uint256 minCoins) external payable guard {
        _buy(token, minCoins);
    }

    /// @notice Sell coins back to the curve. A wallet can take out at most the ETH it still has in: if the
    /// coins are worth more, only as many as cover that are taken and the wallet keeps the rest.
    function sell(address token, uint256 amount, uint256 minEth) external guard {
        Coin storage c = _open(token);
        require(amount > 0, "Caelum: nothing to sell");
        require(CaelumToken(token).balanceOf(msg.sender) >= amount, "Caelum: balance");
        uint256 mineIn = net[token][msg.sender];
        require(mineIn > 0, "Caelum: you already took out what you put in");
        uint256 gross;
        (gross, amount) = _sale(c, mineIn, amount);
        require(gross > 0 && amount > 0, "Caelum: too small");
        uint256 fee = gross * FEE_BPS / 10_000;
        uint256 pay = gross - fee;
        require(pay >= minEth, "Caelum: price moved");
        c.sold -= amount;
        c.raised -= gross;
        net[token][msg.sender] = mineIn - gross;
        _fee(c, fee);
        CaelumToken(token).transferFrom(msg.sender, address(this), amount);
        emit Trade(token, msg.sender, false, pay, amount, fee, c.raised, c.sold);
        _send(msg.sender, pay);
    }

    function _buy(address token, uint256 minCoins) internal {
        Coin storage c = _open(token);
        require(msg.value > 0, "Caelum: no ETH");
        uint256 fee = msg.value * FEE_BPS / 10_000;
        uint256 netIn = msg.value - fee;
        uint256 room = goal - c.raised;
        uint256 used = msg.value;
        uint256 out;
        bool full = netIn >= room;
        if (full) {
            netIn = room;
            used = _ceilDiv(room * 10_000, 10_000 - FEE_BPS);
            if (used > msg.value) used = msg.value;
            fee = used - netIn;
            out = CURVE - c.sold;
        } else {
            uint256 y = T0 - c.sold;
            out = y - _ceilDiv(K, V + c.raised + netIn);
            if (c.sold + out > CURVE) out = CURVE - c.sold;
        }
        require(out > 0 && out >= minCoins, "Caelum: price moved");
        c.raised += netIn;
        c.sold += out;
        net[token][msg.sender] += netIn;
        _fee(c, fee);
        CaelumToken(token).transfer(msg.sender, out);
        emit Trade(token, msg.sender, true, used, out, fee, c.raised, c.sold);
        if (full) {
            c.state = State.Laurel;
            emit Laurel(token);
            // The pool opens in this same transaction or the buy does not happen at all, so a coin is never left
            // holding its laurel without a pool. If a pool could not be opened, the coin lands and refunds instead.
            _graduate(token);
        }
        if (msg.value > used) _send(msg.sender, msg.value - used);
    }

    // ---------------------------------------------------------------- the two endings

    /// @notice Opens the pool of a coin that holds the laurel. The buy that reaches the laurel already does this,
    /// so no coin waits in that state; the function stays for tools that expect it.
    function graduate(address token) external {
        _graduate(token);
    }

    function _graduate(address token) internal {
        Coin storage c = coins[token];
        require(c.state == State.Laurel, "Caelum: not at the laurel");
        c.state = State.Pool;
        CaelumToken(token).release();
        manager.unlock(abi.encode(uint8(0), token));
    }

    /// @notice After the time runs out without the laurel, each wallet takes back all the ETH it still has in.
    function refund(address token) external guard {
        uint256 amt = refundable(token, msg.sender);
        require(amt > 0, "Caelum: nothing to refund");
        net[token][msg.sender] = 0;
        coins[token].raised -= amt;
        emit Refund(token, msg.sender, amt);
        _send(msg.sender, amt);
    }

    /// @notice Collects the pool's trading fees for a coin that reached the laurel. The pool itself never moves.
    function collect(address token) external guard {
        require(coins[token].state == State.Pool, "Caelum: no pool");
        manager.unlock(abi.encode(uint8(1), token));
    }

    /// @notice Trade a coin in its pool after the laurel. Send ETH to buy, or approve this contract and pass
    /// coinsIn to sell. The only fee is the pool's own 1%. The pool is also open to every other v4 router.
    function swap(address token, uint256 coinsIn, uint256 minOut) external payable guard returns (uint256 out) {
        require(coins[token].state == State.Pool, "Caelum: no pool");
        require((msg.value > 0) != (coinsIn > 0), "Caelum: ETH or coins, not both");
        uint256 used;
        (out, used) = abi.decode(manager.unlock(abi.encode(uint8(2), token, msg.sender, msg.value, coinsIn)), (uint256, uint256));
        require(out > 0 && out >= minOut, "Caelum: price moved");
        if (msg.value > 0) emit PoolTrade(token, msg.sender, true, used, out);
        else emit PoolTrade(token, msg.sender, false, out, used);
        if (msg.value > used) _send(msg.sender, msg.value - used);
    }

    function withdraw() external guard {
        uint256 amt = owed[msg.sender];
        require(amt > 0, "Caelum: nothing owed");
        owed[msg.sender] = 0;
        emit Withdraw(msg.sender, amt);
        _send(msg.sender, amt);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "Caelum: manager only");
        (uint8 action, address token) = abi.decode(data, (uint8, address));
        PoolKey memory key = poolKey(token);
        Coin storage c = coins[token];
        if (action == 0) {
            uint160 p = _sqrtPrice(POOL, goal);
            manager.initialize(key, p);
            uint128 l = _liquidity(p, goal, POOL);
            (BalanceDelta d,) = manager.modifyLiquidity(key, ModifyLiquidityParams(LOWER, UPPER, int256(uint256(l)), 0), "");
            uint256 eth = uint256(uint128(-d.amount0()));
            uint256 coinsIn = uint256(uint128(-d.amount1()));
            require(eth <= goal && coinsIn <= POOL, "Caelum: pool math");
            manager.sync(key.currency0); // clears a token someone may have left synced in this transaction
            manager.settle{value: eth}();
            manager.sync(key.currency1);
            CaelumToken(token).transfer(address(manager), coinsIn);
            manager.settle();
            c.liquidity = l;
            if (goal > eth) owed[treasury] += goal - eth;
            if (POOL > coinsIn) CaelumToken(token).transfer(DEAD, POOL - coinsIn);
            emit PoolOpened(token, l, eth, coinsIn);
        } else if (action == 2) {
            (,, address who, uint256 ethIn, uint256 coinsIn) = abi.decode(data, (uint8, address, address, uint256, uint256));
            return _swap(key, token, who, ethIn, coinsIn);
        } else {
            (BalanceDelta d,) = manager.modifyLiquidity(key, ModifyLiquidityParams(LOWER, UPPER, 0, 0), "");
            uint256 eth = d.amount0() > 0 ? uint256(uint128(d.amount0())) : 0;
            uint256 cn = d.amount1() > 0 ? uint256(uint128(d.amount1())) : 0;
            if (eth > 0) {
                manager.take(key.currency0, address(this), eth);
                uint256 mine = eth * CREATOR_BPS / 10_000;
                owed[c.creator] += mine;
                owed[treasury] += eth - mine;
            }
            if (cn > 0) {
                manager.take(key.currency1, address(this), cn);
                uint256 mine = cn * CREATOR_BPS / 10_000;
                CaelumToken(token).transfer(c.creator, mine);
                CaelumToken(token).transfer(treasury, cn - mine);
            }
            emit PoolFees(token, eth, cn);
        }
        return "";
    }

    /// Pays exactly what the pool asks from the trader's own ETH or coins, and sends the result straight to them.
    function _swap(PoolKey memory key, address token, address who, uint256 ethIn, uint256 coinsIn) internal returns (bytes memory) {
        bool isBuy = ethIn > 0;
        uint256 amountIn = isBuy ? ethIn : coinsIn;
        require(amountIn <= uint256(uint128(type(int128).max)), "Caelum: too much");
        BalanceDelta d = manager.swap(
            key,
            SwapParams(isBuy, -int256(amountIn), isBuy ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1),
            ""
        );
        (int128 paid, int128 got) = isBuy ? (d.amount0(), d.amount1()) : (d.amount1(), d.amount0());
        require(paid < 0 && got > 0, "Caelum: too small");
        uint256 used = uint256(uint128(-paid));
        uint256 out = uint256(uint128(got));
        if (isBuy) {
            manager.sync(key.currency0);
            manager.settle{value: used}();
        } else {
            manager.sync(key.currency1);
            CaelumToken(token).transferFrom(who, address(manager), used);
            manager.settle();
        }
        manager.take(isBuy ? key.currency1 : key.currency0, who, out);
        return abi.encode(out, used);
    }

    // ---------------------------------------------------------------- views

    function poolKey(address token) public view returns (PoolKey memory) {
        return PoolKey(Currency.wrap(address(0)), Currency.wrap(token), LP_FEE, SPACING, hook);
    }

    /// @return 0 none, 1 on the curve, 2 at the laurel, 3 pool open, 4 landed
    function stateOf(address token) public view returns (uint8) {
        Coin storage c = coins[token];
        if (c.state == State.Sky && block.timestamp >= c.deadline) return 4;
        return uint8(c.state);
    }

    function refundable(address token, address wallet) public view returns (uint256) {
        return stateOf(token) == 4 ? net[token][wallet] : 0;
    }

    function quoteBuy(address token, uint256 eth) external view returns (uint256 coinsOut, uint256 used) {
        Coin storage c = coins[token];
        if (stateOf(token) != 1 || eth == 0) return (0, 0);
        uint256 netIn = eth - eth * FEE_BPS / 10_000;
        uint256 room = goal - c.raised;
        if (netIn >= room) {
            used = _ceilDiv(room * 10_000, 10_000 - FEE_BPS);
            return (CURVE - c.sold, used > eth ? eth : used);
        }
        coinsOut = (T0 - c.sold) - _ceilDiv(K, V + c.raised + netIn);
        used = eth;
    }

    /// @return eth what the wallet receives after the fee
    /// @return coinsTaken how many coins the sale takes, less than amount when the wallet's limit is reached
    function quoteSell(address token, address wallet, uint256 amount) external view returns (uint256 eth, uint256 coinsTaken) {
        Coin storage c = coins[token];
        uint256 mineIn = net[token][wallet];
        if (stateOf(token) != 1 || amount == 0 || amount > c.sold || mineIn == 0) return (0, 0);
        (eth, coinsTaken) = _sale(c, mineIn, amount);
        eth -= eth * FEE_BPS / 10_000;
    }

    function price(address token) external view returns (uint256) {
        Coin storage c = coins[token];
        return FullMath.mulDiv(V + c.raised, 1 ether, T0 - c.sold);
    }

    function coinCount() external view returns (uint256) {
        return allCoins.length;
    }

    // ---------------------------------------------------------------- internals

    function _open(address token) internal view returns (Coin storage c) {
        c = coins[token];
        require(c.state == State.Sky, "Caelum: not on the curve");
        require(block.timestamp < c.deadline, "Caelum: time is up");
    }

    /// ETH the curve pays for `amount` coins, limited to `limit`. At the limit fewer coins are taken.
    function _sale(Coin storage c, uint256 limit, uint256 amount) internal view returns (uint256 gross, uint256 taken) {
        uint256 x = V + c.raised;
        uint256 y = T0 - c.sold;
        taken = amount;
        gross = x - _ceilDiv(K, y + amount);
        if (gross > limit) {
            uint256 most = K / (x - limit) - y; // rounded down, so the price is never above the curve
            if (most < taken) taken = most;
            gross = x - _ceilDiv(K, y + taken);
            if (gross > limit) gross = limit;
        }
    }

    function _fee(Coin storage c, uint256 fee) internal {
        if (fee == 0) return;
        uint256 mine = fee * CREATOR_BPS / 10_000;
        owed[c.creator] += mine;
        owed[treasury] += fee - mine;
    }

    function _send(address to, uint256 amt) internal {
        (bool ok,) = to.call{value: amt}("");
        require(ok, "Caelum: ETH transfer failed");
    }

    function _ceilDiv(uint256 a, uint256 b) internal pure returns (uint256) {
        return a == 0 ? 0 : (a - 1) / b + 1;
    }

    function _sqrtPrice(uint256 amount1, uint256 amount0) internal pure returns (uint160) {
        uint256 r = _sqrt(FullMath.mulDiv(amount1, 1 << 192, amount0));
        require(r > TickMath.MIN_SQRT_PRICE && r < TickMath.MAX_SQRT_PRICE, "Caelum: price range");
        return uint160(r);
    }

    function _liquidity(uint160 p, uint256 amount0, uint256 amount1) internal pure returns (uint128) {
        uint160 a = TickMath.getSqrtPriceAtTick(LOWER);
        uint160 b = TickMath.getSqrtPriceAtTick(UPPER);
        uint256 l0 = FullMath.mulDiv(FullMath.mulDiv(amount0, p, 1 << 96), b, b - p);
        uint256 l1 = FullMath.mulDiv(amount1, 1 << 96, p - a);
        uint256 l = l0 < l1 ? l0 : l1;
        l = l - l / 1_000_000; // a hair under, so rounding never asks for more than the contract holds
        require(l <= type(uint128).max, "Caelum: liquidity");
        return uint128(l);
    }

    function _sqrt(uint256 x) internal pure returns (uint256 z) {
        if (x == 0) return 0;
        z = x;
        uint256 y = x / 2 + 1;
        while (y < z) {
            z = y;
            y = (x / y + y) / 2;
        }
    }

    receive() external payable {
        require(msg.sender == address(manager), "Caelum: use buy");
    }
}
