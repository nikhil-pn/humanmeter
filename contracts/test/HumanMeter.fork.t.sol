// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {HumanMeter} from "../src/HumanMeter.sol";
import {Guestbook} from "../src/Guestbook.sol";
import {Reviews} from "./PerPerson.t.sol";

/// @notice Runs against the live Self Agent ID registry on a fork of Celo mainnet, pinned to one block. The three
///         agents are real: 211 and 212 belong to one person, 248 to another.
contract HumanMeterForkTest is Test {
    address constant REGISTRY = 0xaC3DF9ABf80d0F5c020C06B04Cced27763355944;
    address constant AGENT_211 = 0x33A80697Ac038279ca8d70F4c2Cef82672683b9F;
    address constant AGENT_212 = 0x964F176C16f484C4D035b3958a20F5F648897334;
    address constant AGENT_248 = 0x65DeE53B64d8Ad506eD973a8A75f56e54cbc94D8;

    HumanMeter meter;
    Guestbook book;

    function setUp() public {
        string memory rpc = vm.envOr("CELO_RPC_URL", string("https://forno.celo.org"));
        uint256 atBlock = vm.envOr("FORK_BLOCK", uint256(84_662_935));
        // FORK_BLOCK=0 runs on the newest block: the daily CI job uses it to notice when Self upgrades the registry.
        // There it tests the contracts we deployed, on the next day, when nobody has signed yet.
        if (atBlock == 0) {
            vm.createSelectFork(rpc);
            vm.warp(block.timestamp + 1 days);
            book = Guestbook(0xBFD5Cb68894381f453E90c7215ffbfbbcE2ab1c7);
            meter = book.meter();
            assertEq(address(meter), 0x9a9148d05c35A49d467C17638b4FA3aeeC217CCf);
            assertEq(address(meter.registry()), REGISTRY);
        } else {
            vm.createSelectFork(rpc, atBlock);
            meter = new HumanMeter(REGISTRY);
            book = new Guestbook(meter);
        }
    }

    function test_oneNotePerPersonAcrossRealAgents() public {
        assertEq(meter.personOf(AGENT_211), meter.personOf(AGENT_212));
        assertTrue(meter.personOf(AGENT_211) != meter.personOf(AGENT_248));

        vm.prank(AGENT_211);
        book.sign("first agent");

        vm.prank(AGENT_212);
        vm.expectRevert(
            abi.encodeWithSelector(HumanMeter.LimitReached.selector, (block.timestamp / 1 days + 1) * 1 days)
        );
        book.sign("second agent, same person");

        vm.prank(AGENT_248);
        book.sign("another person");
    }

    /// An app that inherits PerPerson, on the same meter.
    function test_perPersonAppAcrossRealAgents() public {
        Reviews app = new Reviews(address(meter));
        address shop = makeAddr("shop");
        vm.prank(AGENT_211);
        app.review(shop, 5);
        assertFalse(app.canReview(AGENT_212, shop));
        assertTrue(app.canReview(AGENT_248, shop));
        vm.prank(AGENT_212);
        vm.expectRevert(
            abi.encodeWithSelector(HumanMeter.LimitReached.selector, (block.timestamp / 1 days + 1) * 1 days)
        );
        app.review(shop, 1);
    }

    function test_unregisteredAddressIsRefused() public {
        vm.prank(makeAddr("nobody"));
        vm.expectRevert(HumanMeter.NotHumanBacked.selector);
        book.sign("hello");
    }

    /// An expired proof stays "verified" in the registry; only the freshness check catches it.
    function test_expiredProofIsRefused() public {
        vm.warp(meter.registry().proofExpiresAt(248) + 1);
        assertTrue(meter.registry().isVerifiedAgent(bytes32(uint256(uint160(AGENT_248)))));
        vm.prank(AGENT_248);
        vm.expectRevert(HumanMeter.StaleProof.selector);
        book.sign("hello");
    }
}
