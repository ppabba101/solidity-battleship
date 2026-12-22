// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {Battleship, IVerifier} from "../src/Battleship.sol";
import {BoardVerifier} from "../src/verifiers/BoardVerifier.sol";
import {ShotVerifier} from "../src/verifiers/ShotVerifier.sol";

contract Deploy is Script {
    function run() external returns (Battleship game) {
        vm.startBroadcast();
        game = new Battleship(IVerifier(address(new BoardVerifier())), IVerifier(address(new ShotVerifier())));
        vm.stopBroadcast();
        console.log("Battleship:", address(game));
    }
}
