// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// The part of the ReasonBoard you need.
/// On Robinhood Chain (4663): 0x216F31d45Aa575Be6ad4eD7B71a947A291Dad1c7
interface IReasonBoard {
    function idOf(string calldata key) external pure returns (bytes32);
    /// status: 0 Unknown, 1 Alive, 2 Weakened, 3 Dead
    function check(bytes32 id, uint8 metric, int256 above, uint32 sinceDay, uint8 failuresToKill)
        external view returns (uint8 status, uint32 endDay, int256 measured);
}

/// @title Example: a contract that acts only while its reason is true
/// @notice Not audited. Test it with an amount you can lose, and put your own action in `act`.
contract GuardedAction {
    IReasonBoard public immutable board;
    address public immutable owner;
    bytes32 public immutable source;
    bool public immutable growth;
    int256 public immutable above;
    uint32 public immutable sinceDay;
    uint256 public actions;

    error NotOwner();
    error ReasonExpired();
    error ReasonNotAlive(uint8 status);

    /// @param key Which numbers, such as "sec:1045810:Revenues" for NVIDIA revenue.
    /// @param growth_ true: growth in millionths, so 10000 is 1%. false: whole dollars per period.
    /// @param above_ The number must be greater than this.
    constructor(IReasonBoard board_, string memory key, bool growth_, int256 above_) {
        board = board_;
        owner = msg.sender;
        source = board_.idOf(key);
        growth = growth_;
        above = above_;
        // The day you wrote the reason. It never moves, so a dead reason stays dead.
        sinceDay = uint32(block.timestamp / 1 days);
        reasonStatus(); // Fails here when the key is wrong.
    }

    function reasonStatus() public view returns (uint8 status) {
        // Two misses in a row kill the reason.
        (status,,) = board.check(source, growth ? 1 : 0, above, sinceDay, 2);
    }

    /// Unknown, Weakened and Dead all stop it. Never put this check on a withdrawal.
    function act() external {
        if (msg.sender != owner) revert NotOwner();
        if (block.timestamp / 1 days > sinceDay + 365) revert ReasonExpired();
        uint8 status = reasonStatus();
        if (status != 1) revert ReasonNotAlive(status);
        ++actions;
        // Your own action goes here, such as a swap.
    }
}
