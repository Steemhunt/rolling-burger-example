// SPDX-License-Identifier: BSD-3-Clause
pragma solidity ^0.8.30;

interface IMCV2_Bond {
    function mint(
        address token,
        uint256 tokensToMint,
        uint256 maxReserveAmount,
        address receiver
    ) external returns (uint256);
}
