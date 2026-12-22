// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Battleship, IVerifier} from "../src/Battleship.sol";
import {StandInVerifier} from "./Battleship.t.sol";

/// Three players making random moves in many games at once. Every move is legal, so runs reach all the ways to end a game.
contract Table is Test {
    Battleship public immutable ship;
    address[3] public players = [address(0xA11CE), address(0xB0B), address(0xCAFE)];
    uint256 public ended;
    uint256 private salt;

    constructor(Battleship s) {
        ship = s;
        for (uint256 i = 0; i < 3; i++) vm.deal(players[i], 1000 ether);
    }

    function _pick(uint256 seed) private view returns (uint256 id, Battleship.Game memory g) {
        uint256 n = ship.gameCount();
        if (n == 0) return (0, g);
        id = seed % n;
        g = ship.game(id);
    }

    function open(uint256 who, uint256 stake, bool invite) external {
        address p = players[who % 3];
        vm.prank(p);
        ship.open{value: stake % 1 ether}(invite ? players[(who % 3 + 1) % 3] : address(0), 60);
    }

    function join(uint256 seed, uint256 who) external {
        (uint256 id, Battleship.Game memory g) = _pick(seed);
        if (g.state != Battleship.State.Open) return;
        address p = g.players[1] != address(0) ? g.players[1] : players[who % 3];
        if (p == g.players[0]) return;
        vm.prank(p);
        ship.join{value: g.stake}(id);
    }

    function cancel(uint256 seed) external {
        (uint256 id, Battleship.Game memory g) = _pick(seed);
        if (g.state != Battleship.State.Open) return;
        vm.prank(g.players[0]);
        ship.cancel(id);
        ended++;
    }

    function commit(uint256 seed, uint256 who) external {
        (uint256 id, Battleship.Game memory g) = _pick(seed);
        if (g.state != Battleship.State.Placing || g.commitments[who % 2] != 0) return;
        vm.prank(g.players[who % 2]);
        ship.commit(id, keccak256(abi.encode(++salt)), "proof");
    }

    /// Up to forty shots in a row, or a game would never get to seventeen hits.
    function volley(uint256 seed, uint256 shots, uint256 luck) external {
        (uint256 id, Battleship.Game memory g) = _pick(seed);
        for (uint256 i = 0; i < shots % 40 && g.state == Battleship.State.Playing; i++) {
            uint8 square = g.square;
            if (!g.pending) {
                uint256 fired = g.fired[1 - g.turn];
                for (square = 0; square < 100 && fired & (1 << square) != 0;) square++;
                if (square == 100) return;
                vm.prank(g.players[g.turn]);
                ship.fire(id, square % 10, square / 10);
            }
            vm.prank(g.players[1 - g.turn]);
            ship.answer(id, luck >> i & 3 != 0, 0, "proof");
            g = ship.game(id);
        }
        if (g.state == Battleship.State.Over) ended++;
    }

    function draw(uint256 seed, uint256 who, bool standing) external {
        (uint256 id, Battleship.Game memory g) = _pick(seed);
        if (g.state != Battleship.State.Placing && g.state != Battleship.State.Playing) return;
        vm.prank(g.players[who % 2]);
        ship.offerDraw(id, standing);
    }

    function timeout(uint256 seed, uint256 who) external {
        (uint256 id, Battleship.Game memory g) = _pick(seed);
        if (g.state != Battleship.State.Placing && g.state != Battleship.State.Playing) return;
        vm.warp(g.movedAt + g.clock + 1 > block.timestamp ? g.movedAt + g.clock + 1 : block.timestamp);
        vm.prank(g.players[who % 2]);
        ship.timeout(id);
        ended++;
    }

    function withdraw(uint256 who) external {
        address p = players[who % 3];
        if (ship.owed(p) == 0) return;
        vm.prank(p);
        ship.withdraw();
    }
}

contract Money is Test {
    Battleship private ship;
    Table private table;

    function setUp() public {
        IVerifier v = new StandInVerifier();
        ship = new Battleship(v, v);
        table = new Table(ship);
        targetContract(address(table));
    }

    /// Everything the contract holds is either a stake in an unfinished game or owed to a named player, to the wei.
    function invariant_every_wei_is_accounted_for() public view {
        uint256 sum;
        for (uint256 id = 0; id < ship.gameCount(); id++) {
            Battleship.Game memory g = ship.game(id);
            if (g.state == Battleship.State.Open) sum += g.stake;
            else if (g.state != Battleship.State.Over) sum += 2 * g.stake;
        }
        for (uint256 i = 0; i < 3; i++) sum += ship.owed(table.players(i));
        assertEq(address(ship).balance, sum);
    }

    /// And the players can always get all of it out.
    function invariant_nothing_gets_stuck() public {
        for (uint256 id = 0; id < ship.gameCount(); id++) {
            Battleship.Game memory g = ship.game(id);
            if (g.state == Battleship.State.Over) continue;
            if (g.state == Battleship.State.Open) {
                vm.prank(g.players[0]);
                ship.cancel(id);
            } else {
                skip(61);
                vm.prank(g.players[0]);
                ship.timeout(id);
            }
        }
        for (uint256 i = 0; i < 3; i++) table.withdraw(i);
        assertEq(address(ship).balance, 0);
    }
}
