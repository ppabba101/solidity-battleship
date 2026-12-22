// What both circuits agree on: where a fleet sits, and how a board is committed to.

pub global SIZE: u32 = 10;
pub global CELLS: u32 = 100;
pub global SHIPS: u32 = 5;
/// Carrier, battleship, cruiser, submarine, destroyer. Fixed here, so a player only chooses positions.
pub global LENGTHS: [u32; SHIPS] = [5, 4, 3, 3, 2];

/// Five ships. (x, y) is the top-left square. o is 0 for across and 1 for down.
pub struct Fleet {
    pub x: [u32; SHIPS],
    pub y: [u32; SHIPS],
    pub o: [u32; SHIPS],
}

impl Fleet {
    /// The k-th square of ship s, as an index into the board.
    pub fn square(self, s: u32, k: u32) -> u32 {
        let across = self.o[s] == 0;
        let dx = if across { k } else { 0 };
        let dy = if across { 0 } else { k };
        (self.y[s] + dy) * SIZE + self.x[s] + dx
    }

    /// Puts the ships on an empty board. Fails if one leaves the board or two share a square.
    pub fn board(self) -> [bool; CELLS] {
        let mut board = [false; CELLS];
        for s in 0..SHIPS {
            let last = LENGTHS[s] - 1;
            assert((self.o[s] == 0) | (self.o[s] == 1), "orientation must be 0 or 1");
            assert((self.x[s] < SIZE) & (self.y[s] < SIZE), "ship starts off the board");
            if self.o[s] == 0 {
                assert(self.x[s] + last < SIZE, "horizontal ship out of bounds");
            } else {
                assert(self.y[s] + last < SIZE, "vertical ship out of bounds");
            }
            for k in 0..LENGTHS[s] {
                let at = self.square(s, k);
                assert(!board[at], "ships overlap");
                board[at] = true;
            }
        }
        board
    }
}

/// The board as one number: bit i is square i.
pub fn pack(board: [bool; CELLS]) -> Field {
    let mut sum = 0;
    let mut bit = 1;
    for i in 0..CELLS {
        sum += board[i] as Field * bit;
        bit *= 2;
    }
    sum
}

/// Poseidon2 hash of the packed board and the salt. It is made for circuits: this costs a few dozen gates, where Pedersen
/// brings lookup tables of about 28,000. Same construction as `poseidon2Hash` in bb.js, so the browser gets the same number.
pub fn commit(board: [bool; CELLS], salt: Field) -> Field {
    let length = 2 * 18446744073709551616; // two inputs, times 2^64
    std::hash::poseidon2_permutation([pack(board), salt, 0, length])[0]
}

/// A legal fleet to test with.
pub fn sample() -> Fleet {
    Fleet { x: [1, 7, 3, 2, 5], y: [1, 3, 3, 7, 8], o: [0, 1, 1, 0, 0] }
}

#[test]
fn a_legal_fleet_covers_seventeen_squares() {
    let board = sample().board();
    let mut n = 0;
    for b in board {
        n += b as u32;
    }
    assert(n == 17);
}

#[test(should_fail_with = "ships overlap")]
fn ships_cannot_overlap() {
    let mut f = sample();
    f.x[2] = 1;
    f.y[2] = 1;
    let _ = f.board();
}

#[test(should_fail_with = "horizontal ship out of bounds")]
fn ships_cannot_hang_off_the_right() {
    let mut f = sample();
    f.x[0] = 6;
    let _ = f.board();
}

#[test(should_fail_with = "vertical ship out of bounds")]
fn ships_cannot_hang_off_the_bottom() {
    let mut f = sample();
    f.y[1] = 7;
    let _ = f.board();
}

#[test(should_fail)]
fn huge_coordinates_do_not_wrap() {
    let mut f = sample();
    f.x[0] = 4294967295;
    let _ = f.board();
}

#[test]
fn packing_uses_one_bit_per_square() {
    let mut board = [false; CELLS];
    board[0] = true;
    board[99] = true;
    assert(pack(board) == 1 + 2.pow_32(99));
}
