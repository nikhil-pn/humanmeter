// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IHumanMeter {
    function take(address agent, bytes32 action, uint32 limit, uint40 period) external returns (uint32 left);
    function left(address app, address agent, bytes32 action, uint32 limit, uint40 period)
        external
        view
        returns (uint32);
}

/// @title  PerPerson
/// @notice Inherit this to limit a function per person instead of per address. One file, no other imports.
///         It always counts the caller, so an app can't make the mistake of counting an address somebody typed in.
/// @dev    On Celo mainnet pass 0x9a9148d05c35A49d467C17638b4FA3aeeC217CCf.
///         If a trusted forwarder or a router calls your app, the caller is that contract, not the agent: every call
///         is refused, because no person stands behind it.
abstract contract PerPerson {
    IHumanMeter public immutable meter;

    constructor(address meter_) {
        require(meter_.code.length != 0, "meter has no code");
        meter = IHumanMeter(meter_);
    }

    /// @notice Uses one of the caller's allowance before the function runs, or reverts.
    /// @param action Your own name for what is limited. Functions that share a name and a period share the count.
    /// @param limit  Uses per person per period.
    /// @param period Seconds, or 0 for once and for all.
    modifier perPerson(bytes32 action, uint32 limit, uint40 period) {
        meter.take(msg.sender, action, limit, period);
        _;
    }

    /// @notice What the person behind `agent` still has here. For your website; uses nothing.
    function _leftFor(address agent, bytes32 action, uint32 limit, uint40 period)
        internal
        view
        returns (uint32)
    {
        return meter.left(address(this), agent, action, limit, period);
    }
}
