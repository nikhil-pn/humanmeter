// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {HumanMeter} from "../src/HumanMeter.sol";
import {Guestbook} from "../src/Guestbook.sol";
import {MockRegistry} from "./mocks/MockRegistry.sol";

/// @dev An app that can fail after it has taken a use.
contract FailingApp {
    HumanMeter immutable meter;

    constructor(HumanMeter m) {
        meter = m;
    }

    function run(bool fail) external {
        meter.take(msg.sender, "run", 1, 1 days);
        require(!fail, "app failed");
    }
}

contract HumanMeterUnitTest is Test {
    bytes32 constant TRIAL = "trial";
    address constant SELF = address(0x5E1F);

    MockRegistry registry;
    HumanMeter meter;
    address appX = makeAddr("appX");
    address appY = makeAddr("appY");
    address ann1 = makeAddr("ann1");
    address ann2 = makeAddr("ann2");
    address bob = makeAddr("bob");
    address nobody = makeAddr("nobody");

    function setUp() public {
        vm.warp(1_800_000_000);
        registry = new MockRegistry(SELF);
        meter = new HumanMeter(address(registry));
        _register(ann1, 1, 111);
        _register(ann2, 2, 111);
        _register(bob, 3, 222);
    }

    function _agent(uint256 person) internal pure returns (MockRegistry.Agent memory) {
        return MockRegistry.Agent({
            verified: true, fresh: true, expiresAt: type(uint256).max, nullifier: person, provider: SELF
        });
    }

    function _register(address agent, uint256 id, uint256 person) internal {
        registry.setAgent(agent, id, _agent(person));
    }

    function _take(address app, address agent, uint32 limit, uint40 period) internal returns (uint32) {
        vm.prank(app);
        return meter.take(agent, TRIAL, limit, period);
    }

    function _expectLimit(address app, address agent, uint32 limit, uint40 period, uint256 resetsAt)
        internal
    {
        vm.expectRevert(abi.encodeWithSelector(HumanMeter.LimitReached.selector, resetsAt));
        _take(app, agent, limit, period);
    }

    // ── The count ───────────────────────────────────────────────────────────

    function test_agentsOfOnePersonShareTheCount() public {
        assertEq(_take(appX, ann1, 2, 1 days), 1);
        assertEq(_take(appX, ann2, 2, 1 days), 0);
        _expectLimit(appX, ann1, 2, 1 days, (block.timestamp / 1 days + 1) * 1 days);
        _expectLimit(appX, ann2, 2, 1 days, (block.timestamp / 1 days + 1) * 1 days);
    }

    function test_peopleAppsAndActionsAreSeparate() public {
        assertEq(_take(appX, ann1, 1, 1 days), 0);
        assertEq(_take(appX, bob, 1, 1 days), 0); // another person
        assertEq(_take(appY, ann1, 1, 1 days), 0); // another app
        vm.prank(appX);
        assertEq(meter.take(ann1, "other", 1, 1 days), 0); // another action
    }

    function test_resetsInTheNextWindowAtTheAnnouncedTime() public {
        _take(appX, ann1, 1, 1 days);
        uint256 resetsAt = (block.timestamp / 1 days + 1) * 1 days;
        vm.warp(resetsAt - 1);
        _expectLimit(appX, ann1, 1, 1 days, resetsAt);
        vm.warp(resetsAt);
        assertEq(_take(appX, ann1, 1, 1 days), 0);
    }

    /// The documented weakness of fixed windows.
    function test_twiceTheLimitFitsAroundMidnight() public {
        vm.warp((block.timestamp / 1 days + 1) * 1 days - 1);
        _take(appX, ann1, 1, 1 days);
        vm.warp(block.timestamp + 1);
        _take(appX, ann1, 1, 1 days);
    }

    function test_periodZeroNeverResets() public {
        _take(appX, ann1, 1, 0);
        vm.warp(block.timestamp + 3650 days);
        _expectLimit(appX, ann1, 1, 0, 0);
    }

    function test_changingTheLimitKeepsTheCountChangingThePeriodDoesNot() public {
        _take(appX, ann1, 1, 1 days);
        assertEq(_take(appX, ann1, 3, 1 days), 1);
        _expectLimit(appX, ann1, 1, 1 days, (block.timestamp / 1 days + 1) * 1 days);
        assertEq(_take(appX, ann1, 1, 7 days), 0);
    }

    function test_aFailedAppCallGivesTheUseBack() public {
        FailingApp app = new FailingApp(meter);
        vm.startPrank(ann1);
        vm.expectRevert("app failed");
        app.run(true);
        app.run(false);
        vm.stopPrank();
        assertEq(meter.left(address(app), ann2, "run", 1, 1 days), 0);
    }

    /// Registering again gives a new agent id, but Self's number for the person stays.
    function test_registeringAgainKeepsTheCount() public {
        _take(appX, ann1, 1, 1 days);
        _register(ann1, 9, 111);
        _expectLimit(appX, ann1, 1, 1 days, (block.timestamp / 1 days + 1) * 1 days);
    }

    function test_event() public {
        vm.expectEmit(true, true, true, true, address(meter));
        emit HumanMeter.Taken(
            appX, TRIAL, keccak256(abi.encode(appX, uint256(111))), block.timestamp / 1 days, 1, 5
        );
        _take(appX, ann2, 5, 1 days);
    }

    // ── Who counts as a person ──────────────────────────────────────────────

    function _expectRefused(address agent, bytes4 reason) internal {
        assertEq(meter.left(appX, agent, TRIAL, 1, 1 days), 0);
        vm.expectRevert(reason);
        _take(appX, agent, 1, 1 days);
    }

    function test_unregisteredAgentIsRefused() public {
        _expectRefused(nobody, HumanMeter.NotHumanBacked.selector);
    }

    function test_agentWithoutHumanProofIsRefused() public {
        MockRegistry.Agent memory a = _agent(333);
        a.verified = false;
        registry.setAgent(nobody, 4, a);
        _expectRefused(nobody, HumanMeter.NotHumanBacked.selector);
    }

    function test_expiredProofIsRefused() public {
        registry.setFresh(1, false);
        _expectRefused(ann1, HumanMeter.StaleProof.selector);
    }

    function test_proofFromAnotherProviderIsRefused() public {
        MockRegistry.Agent memory a = _agent(333);
        a.provider = address(0xBAD);
        registry.setAgent(nobody, 4, a);
        _expectRefused(nobody, HumanMeter.NotFromSelf.selector);
    }

    function test_personNumberZeroIsRefused() public {
        _register(nobody, 4, 0);
        _expectRefused(nobody, HumanMeter.NotHumanBacked.selector);
    }

    // ── Edges ───────────────────────────────────────────────────────────────

    function test_limitZeroIsRefused() public {
        vm.expectRevert(HumanMeter.BadLimit.selector);
        _take(appX, ann1, 0, 1 days);
    }

    function test_largestLimitAndPeriod() public {
        assertEq(_take(appX, ann1, type(uint32).max, type(uint40).max), type(uint32).max - 1);
        _expectLimit(appX, ann1, 1, type(uint40).max, type(uint40).max);
    }

    function test_registryMustHaveCode() public {
        vm.expectRevert("registry has no code");
        new HumanMeter(nobody);
    }

    function testFuzz_leftAgreesWithTake(uint8 limit_, uint40 period, uint8 uses, uint40 time) public {
        uint32 limit = uint32(bound(limit_, 1, 20));
        vm.warp(bound(time, 1, type(uint40).max));
        uint256 n = bound(uses, 0, limit);
        for (uint256 i; i < n; ++i) {
            address agent = i % 2 == 0 ? ann1 : ann2;
            uint32 before = meter.left(appX, agent, TRIAL, limit, period);
            assertEq(_take(appX, agent, limit, period), before - 1);
        }
        assertEq(meter.left(appX, ann1, TRIAL, limit, period), limit - n);
        assertEq(meter.left(appX, bob, TRIAL, limit, period), limit);
        if (n == limit) {
            uint256 resetsAt = period == 0 ? 0 : (block.timestamp / period + 1) * period;
            _expectLimit(appX, ann1, limit, period, resetsAt);
        }
    }

    /// Whoever calls `take` directly, and with whatever arguments, only burns counts in their own space.
    function testFuzz_nobodyCanSpendAnotherAppsCount(
        address attacker,
        bytes32 action,
        uint32 limit,
        uint40 period
    ) public {
        vm.assume(attacker != appX);
        limit = uint32(bound(limit, 1, type(uint32).max));
        vm.prank(attacker);
        meter.take(ann1, action, limit, period);
        assertEq(meter.left(appX, ann1, action, limit, period), limit);
    }

    // ── The example app ─────────────────────────────────────────────────────

    function test_guestbook() public {
        Guestbook book = new Guestbook(meter);
        vm.startPrank(ann1);
        vm.expectRevert(Guestbook.NoteLength.selector);
        book.sign("");
        vm.expectRevert(Guestbook.NoteLength.selector);
        book.sign(string(new bytes(141)));
        vm.expectEmit(true, false, false, true, address(book));
        emit Guestbook.Signed(ann1, "hello");
        book.sign("hello");
        vm.stopPrank();

        vm.prank(ann2);
        vm.expectRevert(
            abi.encodeWithSelector(HumanMeter.LimitReached.selector, (block.timestamp / 1 days + 1) * 1 days)
        );
        book.sign("same person");
        vm.prank(bob);
        book.sign(string(new bytes(140)));
    }
}
