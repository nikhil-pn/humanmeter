// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {HumanMeter} from "./HumanMeter.sol";

/// @title  Guestbook
/// @notice Example app: one note per person per UTC day, whichever of their agents signs.
contract Guestbook {
    HumanMeter public immutable meter;

    event Signed(address indexed agent, string note);

    error NoteLength();

    constructor(HumanMeter meter_) {
        meter = meter_;
    }

    /// @param note 1 to 140 bytes.
    function sign(string calldata note) external {
        uint256 length = bytes(note).length;
        if (length == 0 || length > 140) revert NoteLength();
        meter.take(msg.sender, "guestbook", 1, 1 days);
        emit Signed(msg.sender, note);
    }
}
