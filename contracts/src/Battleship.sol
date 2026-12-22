// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IVerifier {
    function verify(bytes calldata proof, bytes32[] calldata publicInputs) external view returns (bool);
}

/// @title Battleship
/// @notice Referees a game of Battleship without ever seeing a board. Each player commits to a hidden board with a proof
///         that the fleet on it is legal, and answers every shot with a proof that the answer is true of that board.
///         Both players put up the same stake, and the winner collects both.
contract Battleship {
    enum State {
        None,
        Open, // waiting for someone to join
        Placing, // both have paid, and boards are being committed
        Playing,
        Over
    }

    struct Game {
        address[2] players;
        bytes32[2] commitments;
        uint256[2] fired; // squares fired at on each player's board, one bit each: square (x, y) is bit 10 * y + x
        uint256[2] hits; // of those, the ones that hit
        uint8[2] hitCount;
        bool[2] wantsDraw;
        State state;
        uint8 turn; // whose shot it is
        bool pending; // a shot is waiting for its answer
        uint8 square; // where that shot landed
        uint32 clock; // seconds allowed for each move
        uint64 movedAt;
        uint256 stake; // what each player paid
        address winner;
    }

    uint8 public constant SIZE = 10;
    uint8 public constant FLEET_SQUARES = 17;

    IVerifier public immutable boardVerifier;
    IVerifier public immutable shotVerifier;

    uint256 public gameCount;
    mapping(uint256 => Game) private _games;

    /// @notice Money that games have paid out and its owner has not withdrawn yet.
    mapping(address => uint256) public owed;

    event Opened(uint256 indexed id, address indexed player, address invited, uint256 stake, uint32 clock);
    event Joined(uint256 indexed id, address indexed player);
    event Committed(uint256 indexed id, address indexed player, bytes32 commitment);
    event Fired(uint256 indexed id, address indexed player, uint8 x, uint8 y);
    event Answered(uint256 indexed id, address indexed player, uint8 x, uint8 y, bool hit, uint8 sunk);
    event DrawOffered(uint256 indexed id, address indexed player, bool standing);
    event Ended(uint256 indexed id, address winner);

    constructor(IVerifier board, IVerifier shot) {
        boardVerifier = board;
        shotVerifier = shot;
    }

    // --- Starting a game -----------------------------------------------------

    /// @param invited The only address that may join, or zero to let anyone.
    function open(address invited, uint32 clock) external payable returns (uint256 id) {
        require(invited != msg.sender, "cannot play yourself");
        require(clock > 0, "clock is zero");
        id = gameCount++;
        Game storage g = _games[id];
        g.players = [msg.sender, invited];
        g.state = State.Open;
        g.stake = msg.value;
        g.clock = clock;
        emit Opened(id, msg.sender, invited, msg.value, clock);
    }

    function join(uint256 id) external payable {
        Game storage g = _in(id, State.Open);
        require(msg.sender != g.players[0], "cannot play yourself");
        require(g.players[1] == address(0) || g.players[1] == msg.sender, "not invited");
        require(msg.value == g.stake, "wrong stake");
        g.players[1] = msg.sender;
        g.state = State.Placing;
        g.movedAt = uint64(block.timestamp);
        emit Joined(id, msg.sender);
    }

    /// @notice Takes back a game that nobody has joined.
    function cancel(uint256 id) external {
        Game storage g = _in(id, State.Open);
        require(msg.sender == g.players[0], "not your game");
        _end(id, g, address(0));
        owed[msg.sender] += g.stake;
    }

    /// @notice Commits to a board. The proof says that the board behind the commitment holds a legal fleet.
    function commit(uint256 id, bytes32 commitment, bytes calldata proof) external {
        Game storage g = _in(id, State.Placing);
        uint8 me = _seat(g);
        require(g.commitments[me] == 0, "already committed");
        // The salt makes every honest commitment different, so an equal one was copied from the other player.
        require(commitment != g.commitments[1 - me], "copied commitment");

        bytes32[] memory inputs = new bytes32[](1);
        inputs[0] = commitment;
        require(boardVerifier.verify(proof, inputs), "bad board proof");

        g.commitments[me] = commitment;
        g.movedAt = uint64(block.timestamp);
        emit Committed(id, msg.sender, commitment);
        if (g.commitments[1 - me] != 0) g.state = State.Playing;
    }

    // --- Playing -------------------------------------------------------------

    function fire(uint256 id, uint8 x, uint8 y) external {
        Game storage g = _in(id, State.Playing);
        uint8 me = _seat(g);
        require(me == g.turn, "not your turn");
        require(!g.pending, "a shot is waiting");
        require(x < SIZE && y < SIZE, "off the board");
        uint8 square = y * SIZE + x;
        uint256 bit = 1 << square;
        require(g.fired[1 - me] & bit == 0, "already fired there");

        g.fired[1 - me] |= bit;
        g.pending = true;
        g.square = square;
        g.movedAt = uint64(block.timestamp);
        emit Fired(id, msg.sender, x, y);
    }

    /// @notice Answers the waiting shot. Everything the proof is checked against comes from the contract's own record, so
    ///         a true proof about another square, turn or board is no use here.
    /// @param sunk 0, or 1 to 5 for the ship this shot finished: carrier, battleship, cruiser, submarine, destroyer.
    function answer(uint256 id, bool hit, uint8 sunk, bytes calldata proof) external {
        Game storage g = _in(id, State.Playing);
        uint8 me = _seat(g);
        require(g.pending, "no shot to answer");
        require(me != g.turn, "not your shot to answer");

        uint8 square = g.square;
        bytes32[] memory inputs = new bytes32[](6);
        inputs[0] = g.commitments[me];
        inputs[1] = bytes32(uint256(square % SIZE));
        inputs[2] = bytes32(uint256(square / SIZE));
        inputs[3] = bytes32(uint256(hit ? 1 : 0));
        inputs[4] = bytes32(g.hits[me]);
        inputs[5] = bytes32(uint256(sunk));
        require(shotVerifier.verify(proof, inputs), "bad shot proof");

        g.pending = false;
        g.movedAt = uint64(block.timestamp);
        emit Answered(id, msg.sender, square % SIZE, square / SIZE, hit, sunk);

        if (!hit) {
            g.turn = me; // a miss passes the turn, and a hit earns another shot
            return;
        }
        g.hits[me] |= 1 << square;
        if (++g.hitCount[1 - me] == FLEET_SQUARES) _win(id, g, g.players[1 - me]);
    }

    // --- Ending a game early -------------------------------------------------

    /// @notice Offers a draw, or takes the offer back. When both offers stand, each player gets their stake back.
    function offerDraw(uint256 id, bool standing) external {
        Game storage g = _games[id];
        require(g.state == State.Placing || g.state == State.Playing, "wrong state");
        uint8 me = _seat(g);
        g.wantsDraw[me] = standing;
        emit DrawOffered(id, msg.sender, standing);
        if (standing && g.wantsDraw[1 - me]) _draw(id, g);
    }

    /// @notice Ends a game whose clock has run out. The player who was not being waited for wins. If both were, because
    ///         neither committed a board, it is a draw.
    function timeout(uint256 id) external {
        Game storage g = _games[id];
        require(g.state == State.Placing || g.state == State.Playing, "wrong state");
        _seat(g);
        require(block.timestamp > uint256(g.movedAt) + g.clock, "still on the clock");

        if (g.state == State.Playing) {
            // A waiting shot is the defender's move. Otherwise it is the shooter's.
            _win(id, g, g.players[g.pending ? g.turn : 1 - g.turn]);
        } else if (g.commitments[0] != 0) {
            _win(id, g, g.players[0]);
        } else if (g.commitments[1] != 0) {
            _win(id, g, g.players[1]);
        } else {
            _draw(id, g);
        }
    }

    /// @notice Sends the caller everything they are owed. The only function that sends money.
    function withdraw() external {
        uint256 amount = owed[msg.sender];
        require(amount > 0, "nothing owed");
        owed[msg.sender] = 0; // before the call, so calling back in finds nothing
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok, "transfer failed");
    }

    // --- Reading -------------------------------------------------------------

    function game(uint256 id) external view returns (Game memory) {
        return _games[id];
    }

    // --- Internals -----------------------------------------------------------

    function _in(uint256 id, State state) private view returns (Game storage g) {
        g = _games[id];
        require(g.state == state, "wrong state");
    }

    function _seat(Game storage g) private view returns (uint8) {
        if (msg.sender == g.players[0]) return 0;
        require(msg.sender == g.players[1], "not a player");
        return 1;
    }

    function _win(uint256 id, Game storage g, address winner) private {
        _end(id, g, winner);
        owed[winner] += 2 * g.stake;
    }

    function _draw(uint256 id, Game storage g) private {
        _end(id, g, address(0));
        owed[g.players[0]] += g.stake;
        owed[g.players[1]] += g.stake;
    }

    function _end(uint256 id, Game storage g, address winner) private {
        g.state = State.Over;
        g.winner = winner;
        emit Ended(id, winner);
    }
}
