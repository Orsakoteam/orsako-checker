// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReasonBoard} from "./ReasonBoard.sol";

/// @title ReasonGuard
/// @notice Inherit this to let a contract act only while a reason is Alive. Weakened, Dead and
/// Unknown all stop the action. Do not put it on withdrawals: users must always be able to
/// leave, even when data is missing. Pass a reason that your contract stores, never one that
/// the caller supplies: a caller could otherwise pick a reason that happens to be Alive.
abstract contract ReasonGuard {
    struct Reason {
        bytes32 source;
        ReasonBoard.Metric metric;
        int256 above;
        uint32 sinceDay;
        uint8 failuresToKill;
    }

    ReasonBoard public immutable board;

    error ReasonNotAlive(ReasonBoard.Status status);

    constructor(ReasonBoard board_) {
        board = board_;
    }

    modifier onlyWhileAlive(Reason memory r) {
        (ReasonBoard.Status status,,) = board.check(r.source, r.metric, r.above, r.sinceDay, r.failuresToKill);
        if (status != ReasonBoard.Status.Alive) revert ReasonNotAlive(status);
        _;
    }
}
