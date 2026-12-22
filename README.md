# Battleship, refereed by a contract

Online Battleship has a trust problem: when you fire at a square, all you get back is the other player's word. The usual fix is a server that knows both boards. Here the referee is a Solidity contract, which can't keep a secret because everything it stores is public. So it never sees a board. Each player commits to a hidden one, and sends a zero-knowledge proof with every answer.

[Play it here](https://www.pranavpabba.com/play/battleship). You're up against a bot in your browser, and can try to cheat it. The proofs are real and are made on your machine in about 0.3 seconds each on a recent laptop. The contract is the compiled Solidity from this repository, running on an Ethereum virtual machine inside the page, so there is no wallet, node or testnet to set up.

![A game in progress. The player tried to call a miss a hit, and the contract refused it.](docs/game.png)

## Run it

You need Node 22.

```bash
git clone https://github.com/ppabba101/solidity-battleship
cd solidity-battleship
npm install
npm run dev
```

The **Detail** control sets how much of the machinery you see. *Game* is just the boards. *Explained* says what happened at each move. *Everything* opens up the proofs, transactions, gas, contract storage and source.

## How a game goes

1. **Open and join.** Both players pay the same stake.
2. **Commit.** Each player hashes their board with a random salt and sends the hash, along with a proof that the board behind it holds a legal fleet. From here on, neither can move a ship.
3. **Fire.** The contract writes the square down and waits for an answer.
4. **Answer.** The defender sends hit or miss, the ship it sank if any, and a proof that this is true of the committed board. A hit earns another shot.
5. **Win.** The first to hit all 17 squares can withdraw both stakes. A player who stops answering loses when the clock runs out.

The contract fills in what each proof is checked against from its own record: the commitment, the square, and the earlier hits. A true proof about some other square, turn or board is therefore no use.

| Cheat | What stops it |
| --- | --- |
| Commit an empty board, or one with overlapping ships | No proof exists. The circuit places all five ships itself. |
| Call a hit a miss | No proof exists, and the true proof doesn't fit the false answer. |
| Move a ship | The moved board doesn't match the commitment. |
| Reuse an old proof | It doesn't match the contract's record of this shot. |
| Hide a sinking | The proof covers which ship sank. |
| Stop answering | The clock. |

## What's here

```
circuits/     Noir. fleet is the rules, board_validity and shot_response are the two proofs.
contracts/    Foundry. Battleship.sol is the game. The verifiers are generated from the circuits.
frontend/     React. src/game is the whole match, and runs without the page.
scripts/      Regenerates the verifiers, the browser's artifacts and the test fixtures.
```

## Tests

```bash
npm test                             # whole games and every cheat, with real proofs
cd contracts && forge test           # after: git submodule update --init
cd circuits && nargo test
```

`Money.t.sol` plays random games between three players, thousands of moves at a time. After every move it checks that each wei in the contract belongs to an unfinished game or to a named player, and that the players could still get all of it out.

## Changing the circuits

You need Noir 1.0.0-beta.20 and Foundry. This recompiles the circuits, regenerates the verifiers and exports what the page uses:

```bash
npm run circuits
node scripts/make-fixtures.mjs       # new proofs for the Foundry tests
```

## Hosting it

`npm run build` makes a static site in `frontend/dist`. Any static host works. One that can send the two headers in `vercel.json` lets the prover use several threads, which makes it about twice as fast.

## Limits

The contract has not been audited, so don't put real money in it. On a chain, checking one proof costs about 2.3 million gas.

The first version was a two-player game with wallets on Base Sepolia, and is kept at the tag [`wallet-version`](https://github.com/ppabba101/solidity-battleship/tree/wallet-version). The contract here handles stakes more safely, so use this one if you deploy.

## License

[MIT](LICENSE)
