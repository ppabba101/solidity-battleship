// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Battleship, IVerifier} from "../src/Battleship.sol";

/// Says yes to any proof except the word "bad". The real verifiers are tested in RealProofs.t.sol.
contract StandInVerifier is IVerifier {
    function verify(bytes calldata proof, bytes32[] calldata) external pure returns (bool) {
        return keccak256(proof) != keccak256("bad");
    }
}

contract Rules is Test {
    Battleship internal ship;
    address internal ann = makeAddr("ann");
    address internal bob = makeAddr("bob");
    address internal eve = makeAddr("eve");
    uint256 internal constant STAKE = 1 ether;
    uint32 internal constant CLOCK = 60;

    function setUp() public {
        IVerifier v = new StandInVerifier();
        ship = new Battleship(v, v);
        vm.deal(ann, 10 ether);
        vm.deal(bob, 10 ether);
        vm.deal(eve, 10 ether);
    }

    function opened() internal returns (uint256 id) {
        vm.prank(ann);
        id = ship.open{value: STAKE}(address(0), CLOCK);
    }

    function joined() internal returns (uint256 id) {
        id = opened();
        vm.prank(bob);
        ship.join{value: STAKE}(id);
    }

    function commit(uint256 id, address who) internal {
        vm.prank(who);
        ship.commit(id, keccak256(abi.encode(who)), "proof");
    }

    function playing() internal returns (uint256 id) {
        id = joined();
        commit(id, ann);
        commit(id, bob);
    }

    function fire(uint256 id, address who, uint8 x, uint8 y) internal {
        vm.prank(who);
        ship.fire(id, x, y);
    }

    function answer(uint256 id, address who, bool hit) internal {
        vm.prank(who);
        ship.answer(id, hit, 0, "proof");
    }

    function test_a_whole_game_pays_the_winner_both_stakes() public {
        uint256 id = playing();
        for (uint8 i = 0; i < 17; i++) {
            fire(id, ann, i % 10, i / 10);
            answer(id, bob, true);
        }
        Battleship.Game memory g = ship.game(id);
        assertEq(uint8(g.state), uint8(Battleship.State.Over));
        assertEq(g.winner, ann);
        assertEq(g.hits[1], (1 << 17) - 1);
        vm.prank(ann);
        ship.withdraw();
        assertEq(ann.balance, 10 ether + STAKE);
        assertEq(address(ship).balance, 0);
    }

    function test_a_hit_keeps_the_turn_and_a_miss_passes_it() public {
        uint256 id = playing();
        fire(id, ann, 0, 0);
        answer(id, bob, true);
        assertEq(ship.game(id).turn, 0);
        fire(id, ann, 1, 0);
        answer(id, bob, false);
        assertEq(ship.game(id).turn, 1);
        vm.expectRevert("not your turn");
        fire(id, ann, 2, 0);
    }

    function test_moves_out_of_order_are_refused() public {
        uint256 id = playing();
        vm.expectRevert("no shot to answer");
        answer(id, bob, true);
        fire(id, ann, 3, 4);
        vm.expectRevert("a shot is waiting");
        fire(id, ann, 5, 5);
        vm.expectRevert("not your shot to answer");
        answer(id, ann, true);
        vm.expectRevert("not a player");
        answer(id, eve, true);
        answer(id, bob, true);
        vm.expectRevert("already fired there");
        fire(id, ann, 3, 4);
        vm.expectRevert("off the board");
        fire(id, ann, 10, 0);
        vm.expectRevert("off the board");
        fire(id, ann, 0, 255);
    }

    function test_bad_proofs_are_refused() public {
        uint256 id = joined();
        vm.prank(ann);
        vm.expectRevert("bad board proof");
        ship.commit(id, bytes32(uint256(1)), "bad");
        commit(id, ann);
        commit(id, bob);
        fire(id, ann, 0, 0);
        vm.prank(bob);
        vm.expectRevert("bad shot proof");
        ship.answer(id, false, 0, "bad");
        assertTrue(ship.game(id).pending);
    }

    function test_a_board_is_committed_once_and_cannot_be_copied() public {
        uint256 id = joined();
        commit(id, ann);
        vm.expectRevert("already committed");
        commit(id, ann);
        vm.prank(bob);
        vm.expectRevert("copied commitment");
        ship.commit(id, keccak256(abi.encode(ann)), "proof");
    }

    /// The first version let an invited player commit without paying. A draw then paid out two stakes for one.
    function test_nobody_plays_without_paying() public {
        vm.prank(eve);
        ship.open{value: 5 ether}(address(0), CLOCK); // a stranger's money, in the same contract
        vm.prank(ann);
        uint256 id = ship.open{value: STAKE}(bob, CLOCK);
        vm.expectRevert("wrong state");
        commit(id, bob);
        vm.prank(bob);
        vm.expectRevert("wrong state");
        ship.offerDraw(id, true);
        vm.prank(bob);
        vm.expectRevert("wrong stake");
        ship.join{value: STAKE - 1}(id);
    }

    /// The first version kept both stakes for good if both players paid and neither committed.
    function test_stakes_come_back_if_nobody_commits() public {
        uint256 id = joined();
        vm.prank(ann);
        vm.expectRevert("still on the clock");
        ship.timeout(id);
        skip(CLOCK + 1);
        vm.prank(ann);
        ship.timeout(id);
        assertEq(ship.owed(ann), STAKE);
        assertEq(ship.owed(bob), STAKE);
    }

    function test_timeout_goes_to_the_player_who_was_not_late() public {
        uint256 id = joined();
        commit(id, bob);
        skip(CLOCK + 1);
        vm.prank(bob);
        ship.timeout(id);
        assertEq(ship.game(id).winner, bob);

        id = playing(); // ann has not fired
        skip(CLOCK + 1);
        vm.prank(ann); // claiming it for yourself does not help
        ship.timeout(id);
        assertEq(ship.game(id).winner, bob);

        id = playing();
        fire(id, ann, 0, 0); // bob will not answer
        skip(CLOCK + 1);
        vm.prank(ann);
        ship.timeout(id);
        assertEq(ship.game(id).winner, ann);
    }

    function test_a_draw_needs_both_offers_standing() public {
        uint256 id = playing();
        vm.prank(ann);
        ship.offerDraw(id, true);
        vm.prank(ann);
        ship.offerDraw(id, false);
        vm.prank(bob);
        ship.offerDraw(id, true);
        assertEq(uint8(ship.game(id).state), uint8(Battleship.State.Playing));
        vm.prank(ann);
        ship.offerDraw(id, true);
        assertEq(ship.owed(ann), STAKE);
        assertEq(ship.owed(bob), STAKE);
    }

    function test_open_join_and_cancel() public {
        uint256 id = opened();
        vm.prank(ann);
        vm.expectRevert("cannot play yourself");
        ship.join{value: STAKE}(id);
        vm.prank(bob);
        vm.expectRevert("not your game");
        ship.cancel(id);
        vm.prank(ann);
        ship.cancel(id);
        assertEq(ship.owed(ann), STAKE);
        vm.prank(bob);
        vm.expectRevert("wrong state");
        ship.join{value: STAKE}(id);

        vm.prank(ann);
        id = ship.open{value: STAKE}(bob, CLOCK);
        vm.prank(eve);
        vm.expectRevert("not invited");
        ship.join{value: STAKE}(id);
    }

    function test_calling_back_in_while_being_paid_gets_nothing_more() public {
        uint256 other = joined(); // leaves two more stakes in the contract
        Greedy greedy = new Greedy{value: STAKE}(ship);
        greedy.openAndCancel(STAKE);
        greedy.collect();
        assertTrue(greedy.tried());
        assertEq(address(greedy).balance, STAKE);
        assertEq(address(ship).balance, 2 * STAKE);
        assertEq(uint8(ship.game(other).state), uint8(Battleship.State.Placing));
    }
}

/// Asks to be paid again while the first payment is still arriving.
contract Greedy {
    Battleship private immutable ship;
    bool public tried;

    constructor(Battleship s) payable {
        ship = s;
    }

    function openAndCancel(uint256 stake) external {
        ship.cancel(ship.open{value: stake}(address(0), 60));
    }

    function collect() external {
        ship.withdraw();
    }

    receive() external payable {
        tried = true;
        try ship.withdraw() {} catch {}
    }
}
