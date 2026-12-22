// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Battleship, IVerifier} from "../src/Battleship.sol";
import {BoardVerifier} from "../src/verifiers/BoardVerifier.sol";
import {ShotVerifier} from "../src/verifiers/ShotVerifier.sol";

/// Real proofs, made by `node scripts/make-fixtures.mjs`, against the real verifiers.
contract RealProofs is Test {
    Battleship private ship;
    bytes32 private commitment;
    bytes private board;
    bytes private hit;
    bytes private miss;

    address private ann = makeAddr("ann");
    address private bob = makeAddr("bob");

    /// Bob has the board from the fixtures, and it is Ann's shot.
    function setUp() public {
        string memory json = vm.readFile("test/fixtures/proofs.json");
        commitment = vm.parseJsonBytes32(json, ".commitment");
        board = vm.parseJsonBytes(json, ".board");
        hit = vm.parseJsonBytes(json, ".hit");
        miss = vm.parseJsonBytes(json, ".miss");

        ship = new Battleship(IVerifier(address(new BoardVerifier())), IVerifier(address(new ShotVerifier())));
        vm.prank(ann);
        ship.open(address(0), 60);
        vm.startPrank(bob);
        ship.join(0);
        ship.commit(0, commitment, board);
        vm.stopPrank();
        // One proof fixture is enough, so Ann's board is let through without one.
        vm.mockCall(address(ship.boardVerifier()), abi.encodeWithSelector(IVerifier.verify.selector), abi.encode(true));
        vm.prank(ann);
        ship.commit(0, bytes32(uint256(1)), "");
        vm.clearMockedCalls();
    }

    function fire(uint8 x, uint8 y) private {
        vm.prank(ann);
        ship.fire(0, x, y);
        vm.startPrank(bob);
    }

    function test_honest_answers_are_accepted() public {
        fire(1, 1);
        ship.answer(0, true, 0, hit);
        vm.stopPrank();
        fire(0, 0);
        ship.answer(0, false, 0, miss);
        assertEq(ship.game(0).hitCount[0], 1);
        assertEq(ship.game(0).turn, 1);
    }

    function test_a_proof_for_another_board_is_refused() public {
        vm.prank(ann);
        ship.open(address(0), 60);
        vm.startPrank(bob);
        ship.join(1);
        vm.expectRevert();
        ship.commit(1, bytes32(uint256(commitment) ^ 1), board);
    }

    function test_calling_a_hit_a_miss_is_refused() public {
        fire(1, 1);
        vm.expectRevert();
        ship.answer(0, false, 0, hit);
    }

    function test_claiming_a_sinking_that_did_not_happen_is_refused() public {
        fire(1, 1);
        vm.expectRevert();
        ship.answer(0, true, 5, hit);
    }

    function test_a_proof_about_another_square_is_refused() public {
        fire(2, 1); // also a hit, on the same ship
        vm.expectRevert();
        ship.answer(0, true, 0, hit);
    }

    function test_a_proof_from_another_turn_is_refused() public {
        fire(0, 0); // the proof of this miss was made for after the first hit
        vm.expectRevert();
        ship.answer(0, false, 0, miss);
    }

    function test_no_proof_is_refused() public {
        fire(1, 1);
        vm.expectRevert();
        ship.answer(0, true, 0, "");
    }
}
