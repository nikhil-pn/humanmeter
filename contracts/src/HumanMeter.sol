// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISelfAgentRegistry} from "./ISelfAgentRegistry.sol";

/// @title  HumanMeter
/// @notice Counts uses per person instead of per agent, for any contract, using Self Agent ID.
///         Every agent registered by one person shares that person's allowance.
/// @dev    No owner, no upgrade, holds no funds.
///         The app is always msg.sender, so an app can only use up its own counts.
///         THE APP MUST MAKE SURE `agent` IS THE CALLER, normally by passing its own msg.sender. An app that passes
///         an address the user typed in lets anyone spend somebody else's allowance.
///         Periods are fixed windows counted from the Unix epoch (1 days = one UTC day), so a person can use up to
///         twice the limit around a boundary.
///         Counts are public, and so is the person number in Self's registry: this is not a privacy tool.
contract HumanMeter {
    /// The agent is not registered, or has no person behind it.
    error NotHumanBacked();
    /// The agent's proof has expired.
    error StaleProof();
    /// The proof was not issued by Self's own provider.
    error NotFromSelf();
    error BadLimit();
    /// This person has none left. `resetsAt` is a Unix time, or 0 for never.
    error LimitReached(uint256 resetsAt);

    /// @param personTag keccak256(app, person): the same person has a different tag in every app.
    event Taken(
        address indexed app,
        bytes32 indexed action,
        bytes32 indexed personTag,
        uint256 window,
        uint32 used,
        uint32 limit
    );

    ISelfAgentRegistry public immutable registry;

    mapping(bytes32 => uint32) private _used;

    constructor(address registry_) {
        require(registry_.code.length != 0, "registry has no code");
        registry = ISelfAgentRegistry(registry_);
    }

    /// @notice Uses one of the person's allowance in the calling app, or reverts.
    /// @param agent  The agent acting now. See the warning above.
    /// @param action The app's own name for what is being limited.
    /// @param limit  Uses per person per period. Changing it keeps the count.
    /// @param period Seconds, or 0 for once and for all. Changing it starts a new count.
    /// @return left  Uses this person still has in this period.
    function take(address agent, bytes32 action, uint32 limit, uint40 period) external returns (uint32) {
        if (limit == 0) revert BadLimit();
        uint256 person = personOf(agent);
        uint256 window = _window(period);
        bytes32 key = _key(msg.sender, action, person, period, window);

        uint32 used = _used[key];
        if (used >= limit) revert LimitReached(period == 0 ? 0 : (window + 1) * period);
        unchecked {
            ++used; // used < limit <= type(uint32).max
        }
        _used[key] = used;

        emit Taken(msg.sender, action, keccak256(abi.encode(msg.sender, person)), window, used, limit);
        return limit - used;
    }

    /// @notice What `take` would still allow. 0 for an agent without a valid proof.
    function left(address app, address agent, bytes32 action, uint32 limit, uint40 period)
        external
        view
        returns (uint32)
    {
        try this.personOf(agent) returns (uint256 person) {
            uint32 used = _used[_key(app, action, person, period, _window(period))];
            return used >= limit ? 0 : limit - used;
        } catch {
            return 0;
        }
    }

    /// @notice Self's number for the person behind an agent. Reverts with the reason when there is none.
    /// @dev    The checks and their order follow Self's guide for contract developers.
    function personOf(address agent) public view returns (uint256 person) {
        bytes32 key = bytes32(uint256(uint160(agent)));
        if (!registry.isVerifiedAgent(key)) revert NotHumanBacked();
        uint256 id = registry.getAgentId(key);
        if (!registry.isProofFresh(id)) revert StaleProof();
        if (registry.getProofProvider(id) != registry.selfProofProvider()) revert NotFromSelf();
        person = registry.getHumanNullifier(id);
        if (person == 0) revert NotHumanBacked();
    }

    function _window(uint40 period) private view returns (uint256) {
        return period == 0 ? 0 : block.timestamp / period;
    }

    function _key(address app, bytes32 action, uint256 person, uint40 period, uint256 window)
        private
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(app, action, person, period, window));
    }
}
