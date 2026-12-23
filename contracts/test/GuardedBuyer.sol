// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReasonBoard} from "../ReasonBoard.sol";
import {ReasonGuard} from "../ReasonGuard.sol";

/// @dev Test only. Stands in for a bot that buys while its reason holds.
contract GuardedBuyer is ReasonGuard {
    uint256 public buys;

    constructor(ReasonBoard board_) ReasonGuard(board_) {}

    function buy(Reason calldata r) external onlyWhileAlive(r) {
        ++buys;
    }
}
