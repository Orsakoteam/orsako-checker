// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title ReasonBoard
/// @notice Public numbers about companies and crypto projects, and a check that tells a bot or
/// another contract whether a reason for holding something is still true.
///
/// The publisher can only add numbers. It cannot change or remove one, and it cannot set a
/// verdict: `check` works it out from the numbers every time. The board holds no funds.
/// The numbers are only as honest as the publisher, so every one is logged with a link to
/// its source for anyone to compare.
contract ReasonBoard {
    enum Metric { Usd, Growth }
    enum Status { Unknown, Alive, Weakened, Dead }

    /// @dev One storage slot. Days count from 1 January 1970 (unix time / 86400).
    struct Period {
        uint32 endDay;
        uint32 knownDay; // first day the number was public
        int128 usd; // whole dollars
        int64 growthPpm; // 10_000 = 1%. NO_GROWTH when there is nothing to compare with
    }

    struct Source {
        bool exists;
        bool retired;
        uint16 staleDays; // after this many days without a newer period, checks return Unknown
        string key;
        string name;
        Period[] periods;
    }

    int64 public constant NO_GROWTH = type(int64).min;

    address public owner;
    address public pendingOwner;
    address public publisher;
    bytes32[] public sourceIds;
    mapping(bytes32 id => Source) private sources;

    event SourceAdded(bytes32 indexed id, string key, string name, uint16 staleDays);
    event Published(bytes32 indexed id, uint32 endDay, uint32 knownDay, int128 usd, int64 growthPpm, string proof);
    event SourceRetired(bytes32 indexed id, string why);
    event PublisherChanged(address publisher);
    event OwnerChanged(address owner);

    error NotOwner();
    error NotPublisher();
    error UnknownSource();
    error SourceExists();
    error Retired();
    error BadPeriod(uint256 index);
    error BadInput();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(address owner_, address publisher_) {
        if (owner_ == address(0)) revert BadInput();
        owner = owner_;
        publisher = publisher_;
        emit OwnerChanged(owner_);
        emit PublisherChanged(publisher_);
    }

    /// @notice Is the reason still true?
    /// @param id Source, from `idOf`.
    /// @param above The number must be greater than this: dollars, or growth in ppm.
    /// @param sinceDay The day the reason was written. Judging starts at the last period known then.
    /// @param failuresToKill Misses in a row that make the reason Dead. Dead is permanent.
    /// @return status Unknown also covers a retired source and data that is too old.
    /// @return endDay The period that decided it.
    /// @return measured Its number, in the unit of `metric`.
    function check(bytes32 id, Metric metric, int256 above, uint32 sinceDay, uint8 failuresToKill)
        external
        view
        returns (Status status, uint32 endDay, int256 measured)
    {
        if (failuresToKill == 0) revert BadInput();
        Source storage s = sources[id];
        if (!s.exists) revert UnknownSource();
        uint256 n = s.periods.length;
        if (s.retired || n == 0) return (Status.Unknown, 0, 0);

        uint256 i = n - 1;
        while (i > 0 && s.periods[i].knownDay > sinceDay) --i;

        uint256 failures;
        for (; i < n; ++i) {
            Period memory p = s.periods[i];
            endDay = p.endDay;
            if (metric == Metric.Usd) {
                measured = p.usd;
            } else {
                if (p.growthPpm == NO_GROWTH) return (Status.Unknown, endDay, 0);
                measured = p.growthPpm;
            }
            if (measured > above) {
                failures = 0;
                status = Status.Alive;
            } else {
                if (++failures >= failuresToKill) return (Status.Dead, endDay, measured);
                status = Status.Weakened;
            }
        }
        if (block.timestamp / 1 days > uint256(endDay) + s.staleDays) status = Status.Unknown;
    }

    function idOf(string calldata key) external pure returns (bytes32) {
        return keccak256(bytes(key));
    }

    function sourceCount() external view returns (uint256) {
        return sourceIds.length;
    }

    function sourceInfo(bytes32 id)
        external
        view
        returns (string memory key, string memory name, uint16 staleDays, bool retired, uint256 periodCount)
    {
        Source storage s = sources[id];
        if (!s.exists) revert UnknownSource();
        return (s.key, s.name, s.staleDays, s.retired, s.periods.length);
    }

    function periodsOf(bytes32 id) external view returns (Period[] memory) {
        if (!sources[id].exists) revert UnknownSource();
        return sources[id].periods;
    }

    /// @notice Adds newer periods to a source, oldest first.
    function publish(bytes32 id, Period[] calldata periods, string[] calldata proofs) external {
        if (msg.sender != publisher) revert NotPublisher();
        Source storage s = sources[id];
        if (!s.exists) revert UnknownSource();
        if (s.retired) revert Retired();
        if (periods.length == 0 || periods.length != proofs.length) revert BadInput();

        uint256 n = s.periods.length;
        uint32 lastEnd = n == 0 ? 0 : s.periods[n - 1].endDay;
        uint32 lastKnown = n == 0 ? 0 : s.periods[n - 1].knownDay;
        for (uint256 i; i < periods.length; ++i) {
            Period calldata p = periods[i];
            bool ok = p.endDay > lastEnd && p.knownDay >= lastKnown && p.knownDay >= p.endDay
                && p.knownDay <= block.timestamp / 1 days;
            if (!ok) revert BadPeriod(i);
            (lastEnd, lastKnown) = (p.endDay, p.knownDay);
            s.periods.push(p);
            emit Published(id, p.endDay, p.knownDay, p.usd, p.growthPpm, proofs[i]);
        }
    }

    function addSource(string calldata key, string calldata name, uint16 staleDays) external onlyOwner {
        bytes32 id = keccak256(bytes(key));
        if (sources[id].exists) revert SourceExists();
        if (staleDays == 0) revert BadInput();
        Source storage s = sources[id];
        (s.exists, s.staleDays, s.key, s.name) = (true, staleDays, key, name);
        sourceIds.push(id);
        emit SourceAdded(id, key, name, staleDays);
    }

    /// @notice For a source with a wrong number. Its history stays readable, but every check
    /// returns Unknown from now on. There is no way back; corrected data needs a new source.
    function retireSource(bytes32 id, string calldata why) external onlyOwner {
        if (!sources[id].exists) revert UnknownSource();
        sources[id].retired = true;
        emit SourceRetired(id, why);
    }

    /// @notice Runs several calls to this contract in one transaction, as the same sender.
    function multicall(bytes[] calldata calls) external {
        for (uint256 i; i < calls.length; ++i) {
            (bool ok, bytes memory reason) = address(this).delegatecall(calls[i]);
            if (!ok) {
                assembly ("memory-safe") {
                    revert(add(reason, 32), mload(reason))
                }
            }
        }
    }

    function setPublisher(address next) external onlyOwner {
        publisher = next;
        emit PublisherChanged(next);
    }

    function transferOwnership(address next) external onlyOwner {
        pendingOwner = next;
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnerChanged(msg.sender);
    }
}
