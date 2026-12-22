// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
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
/// this contract holds and can never remove. Miss it: trading stops and the ETH left on the curve is
/// shared by the wallets that still have ETH in, all at the same percentage.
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
        uint256 raised; // net ETH on the curve
        uint256 sold; // coins out of the curve
        uint256 positive; // sum of every wallet's net ETH in, counting only wallets above zero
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
    mapping(address => mapping(address => int256)) public net;
    mapping(address => mapping(address => bool)) public refunded;
    mapping(address => uint256) public owed;
    address[] public allCoins;
    uint256 private _lock = 1;

    event Launched(address indexed token, address indexed creator, string name, string symbol, uint256 deadline);
    event Trade(address indexed token, address indexed trader, bool buy, uint256 eth, uint256 coins, uint256 fee, uint256 raised, uint256 sold);
    event Laurel(address indexed token);
    event PoolOpened(address indexed token, uint128 liquidity, uint256 eth, uint256 coins);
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
    function launch(string calldata name_, string calldata symbol_, uint256 minCoins) external payable guard returns (address token) {
        require(address(hook) != address(0), "Caelum: not open yet");
        uint256 nl = bytes(name_).length;
        uint256 sl = bytes(symbol_).length;
        require(nl > 0 && nl <= 32 && sl > 0 && sl <= 10, "Caelum: name 1-32, ticker 1-10");
        token = address(new CaelumToken(name_, symbol_, SUPPLY));
        Coin storage c = coins[token];
        c.creator = msg.sender;
        c.deadline = uint64(block.timestamp + window);
        c.state = State.Sky;
        allCoins.push(token);
        emit Launched(token, msg.sender, name_, symbol_, c.deadline);
        if (msg.value > 0) _buy(token, minCoins);
    }

    function buy(address token, uint256 minCoins) external payable guard {
        _buy(token, minCoins);
    }

    function sell(address token, uint256 amount, uint256 minEth) external guard {
        Coin storage c = _open(token);
        require(amount > 0, "Caelum: nothing to sell");
        uint256 x = V + c.raised;
        uint256 y = T0 - c.sold;
        uint256 gross = x - _ceilDiv(K, y + amount);
        if (gross > c.raised) gross = c.raised;
        require(gross > 0, "Caelum: too small");
        uint256 fee = gross * FEE_BPS / 10_000;
        uint256 pay = gross - fee;
        require(pay >= minEth, "Caelum: price moved");
        c.sold -= amount;
        c.raised -= gross;
        _setNet(token, c, msg.sender, net[token][msg.sender] - int256(gross));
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
        _setNet(token, c, msg.sender, net[token][msg.sender] + int256(netIn));
        _fee(c, fee);
        CaelumToken(token).transfer(msg.sender, out);
        emit Trade(token, msg.sender, true, used, out, fee, c.raised, c.sold);
        if (full) {
            c.state = State.Laurel;
            emit Laurel(token);
            // Open the pool in the same transaction. If that ever fails, anyone can call graduate later.
            try this.graduate(token) {} catch {}
        }
        if (msg.value > used) _send(msg.sender, msg.value - used);
    }

    // ---------------------------------------------------------------- the two endings

    /// @notice Opens the coin's pool once it holds the laurel. Anyone may call it.
    function graduate(address token) external {
        Coin storage c = coins[token];
        require(c.state == State.Laurel, "Caelum: not at the laurel");
        c.state = State.Pool;
        CaelumToken(token).release();
        manager.unlock(abi.encode(uint8(0), token));
    }

    /// @notice After the time runs out without the laurel, each wallet takes back its share of the ETH left.
    function refund(address token) external guard {
        uint256 amt = refundable(token, msg.sender);
        require(amt > 0, "Caelum: nothing to refund");
        refunded[token][msg.sender] = true;
        emit Refund(token, msg.sender, amt);
        _send(msg.sender, amt);
    }

    /// @notice Collects the pool's trading fees for a coin that reached the laurel. The pool itself never moves.
    function collect(address token) external guard {
        require(coins[token].state == State.Pool, "Caelum: no pool");
        manager.unlock(abi.encode(uint8(1), token));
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
            manager.settle{value: eth}();
            manager.sync(key.currency1);
            CaelumToken(token).transfer(address(manager), coinsIn);
            manager.settle();
            c.liquidity = l;
            if (goal > eth) owed[treasury] += goal - eth;
            if (POOL > coinsIn) CaelumToken(token).transfer(DEAD, POOL - coinsIn);
            emit PoolOpened(token, l, eth, coinsIn);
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
        Coin storage c = coins[token];
        if (stateOf(token) != 4 || refunded[token][wallet] || c.positive == 0) return 0;
        int256 n = net[token][wallet];
        if (n <= 0) return 0;
        return FullMath.mulDiv(uint256(n), c.raised, c.positive);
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

    function quoteSell(address token, uint256 amount) external view returns (uint256 eth) {
        Coin storage c = coins[token];
        if (stateOf(token) != 1 || amount == 0 || amount > c.sold) return 0;
        uint256 gross = (V + c.raised) - _ceilDiv(K, T0 - c.sold + amount);
        if (gross > c.raised) gross = c.raised;
        return gross - gross * FEE_BPS / 10_000;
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

    function _setNet(address token, Coin storage c, address w, int256 n) internal {
        int256 o = net[token][w];
        c.positive = c.positive - (o > 0 ? uint256(o) : 0) + (n > 0 ? uint256(n) : 0);
        net[token][w] = n;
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
