// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {HumanMeter} from "../src/HumanMeter.sol";
import {PerPerson} from "../src/PerPerson.sol";
import {MockRegistry} from "./mocks/MockRegistry.sol";

/// @dev What a developer writes: one review per person, per seller, per day, and one claim per person for ever.
contract Reviews is PerPerson {
    event Reviewed(address indexed seller, address indexed agent, uint8 stars);

    constructor(address meter_) PerPerson(meter_) {}

    function review(address seller, uint8 stars) external perPerson(_about(seller), 1, 1 days) {
        require(stars <= 5, "stars");
        emit Reviewed(seller, msg.sender, stars);
    }

    function claim() external perPerson("claim", 1, 0) {}

    function canReview(address agent, address seller) external view returns (bool) {
        return _leftFor(agent, _about(seller), 1, 1 days) != 0;
    }

    function _about(address seller) private pure returns (bytes32) {
        return keccak256(abi.encode("review", seller));
    }
}

contract PerPersonTest is Test {
    address constant SELF = address(0x5E1F);
    address ann1 = makeAddr("ann1");
    address ann2 = makeAddr("ann2");
    address bob = makeAddr("bob");
    address shop = makeAddr("shop");
    address cafe = makeAddr("cafe");
    HumanMeter meter;
    Reviews app;

    function setUp() public {
        vm.warp(1_800_000_000);
        MockRegistry registry = new MockRegistry(SELF);
        meter = new HumanMeter(address(registry));
        app = new Reviews(address(meter));
        address[3] memory agents = [ann1, ann2, bob];
        for (uint256 i; i < 3; ++i) {
            uint256 person = i < 2 ? 111 : 222;
            registry.setAgent(
                agents[i], i + 1, MockRegistry.Agent(true, true, type(uint256).max, person, SELF)
            );
        }
    }

    function test_second_agent_of_the_person_is_refused() public {
        vm.prank(ann1);
        app.review(shop, 5);
        assertFalse(app.canReview(ann2, shop));
        uint256 midnight = (block.timestamp / 1 days + 1) * 1 days;
        vm.expectRevert(abi.encodeWithSelector(HumanMeter.LimitReached.selector, midnight));
        vm.prank(ann2);
        app.review(shop, 1);
    }

    function test_other_people_other_sellers_and_other_days_have_their_own_count() public {
        vm.prank(ann1);
        app.review(shop, 5);
        vm.prank(bob);
        app.review(shop, 4);
        vm.prank(ann2);
        app.review(cafe, 3);
        skip(1 days);
        vm.prank(ann2);
        app.review(shop, 2);
    }

    function test_once_and_for_all() public {
        vm.prank(ann1);
        app.claim();
        skip(3650 days);
        vm.expectRevert(abi.encodeWithSelector(HumanMeter.LimitReached.selector, 0));
        vm.prank(ann2);
        app.claim();
    }

    function test_a_failed_call_costs_nothing() public {
        vm.expectRevert("stars");
        vm.prank(ann1);
        app.review(shop, 9);
        assertTrue(app.canReview(ann1, shop));
    }

    function test_a_router_in_the_middle_is_refused() public {
        address router = makeAddr("router");
        assertFalse(app.canReview(router, shop));
        vm.expectRevert(HumanMeter.NotHumanBacked.selector);
        vm.prank(router, ann1);
        app.review(shop, 5);
    }

    function test_a_meter_without_code_is_refused_at_the_start() public {
        vm.expectRevert("meter has no code");
        new Reviews(address(1234));
    }
}
