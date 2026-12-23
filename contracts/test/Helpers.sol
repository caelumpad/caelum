// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams, ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Caelum, CaelumToken} from "../src/Caelum.sol";

/// Test only: swaps on a v4 pool, paying with ETH or with coins the caller approved.
contract Swapper is IUnlockCallback {
    IPoolManager public immutable m;

    constructor(IPoolManager m_) {
        m = m_;
    }

    function swap(PoolKey memory key, bool ethIn, uint256 amountIn) external payable returns (int256 a0, int256 a1) {
        bytes memory r = m.unlock(abi.encode(msg.sender, key, ethIn, amountIn));
        (a0, a1) = abi.decode(r, (int256, int256));
        if (address(this).balance > 0) payable(msg.sender).transfer(address(this).balance);
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(m));
        (address who, PoolKey memory key, bool z, uint256 amt) = abi.decode(data, (address, PoolKey, bool, uint256));
        BalanceDelta d = m.swap(key, SwapParams(z, -int256(amt), z ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1), "");
        int128 d0 = d.amount0();
        int128 d1 = d.amount1();
        if (d0 < 0) m.settle{value: uint256(uint128(-d0))}();
        if (d1 < 0) {
            m.sync(key.currency1);
            CaelumToken(Currency.unwrap(key.currency1)).transferFrom(who, address(m), uint256(uint128(-d1)));
            m.settle();
        }
        if (d0 > 0) m.take(key.currency0, who, uint256(uint128(d0)));
        if (d1 > 0) m.take(key.currency1, who, uint256(uint128(d1)));
        return abi.encode(int256(d0), int256(d1));
    }

    receive() external payable {}
}

/// Test only: tries to open a coin's pool before the laurel, and to pull liquidity out of a pool.
contract EarlyPool is IUnlockCallback {
    IPoolManager public m;

    function open(IPoolManager m_, PoolKey memory key) external {
        m_.initialize(key, 1 << 96);
    }

    function pull(IPoolManager m_, PoolKey memory key, int256 liq) external {
        m = m_;
        m_.unlock(abi.encode(key, liq));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        (PoolKey memory key, int256 liq) = abi.decode(data, (PoolKey, int256));
        m.modifyLiquidity(key, ModifyLiquidityParams(-887_200, 887_200, -liq, 0), "");
        return "";
    }
}

/// Test only: a buyer that tries to re-enter when it receives ETH.
contract Greedy {
    Caelum public immutable pad;
    address public token;
    uint256 public tries;

    constructor(Caelum p) {
        pad = p;
    }

    function buy(address t) external payable {
        token = t;
        pad.buy{value: msg.value}(t, 0);
    }

    function refund() external {
        pad.refund(token);
    }

    receive() external payable {
        if (tries < 3) {
            tries++;
            try pad.refund(token) {} catch {}
        }
    }
}

/// Test only: leaves a token synced in the PoolManager, then makes the last buy, to try to stop the pool from opening.
contract Syncer {
    function go(IPoolManager m, Caelum pad, address token) external payable {
        m.sync(Currency.wrap(token));
        pad.buy{value: msg.value}(token, 0);
    }

    receive() external payable {}
}
