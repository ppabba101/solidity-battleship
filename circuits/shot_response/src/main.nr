// "On the board I committed to, this is what the shot at (x, y) hit, and this is the ship it sank."
//
// hits_before is every earlier hit on this board, one bit per square. The contract keeps its own copy and checks that
// the two are the same. sunk is 0, or 1 to 5 for the ship this shot finished.

use fleet::{CELLS, commit, Fleet, LENGTHS, SHIPS, SIZE};

fn main(
    ship_x: [u32; SHIPS],
    ship_y: [u32; SHIPS],
    ship_o: [u32; SHIPS],
    salt: Field,
    commitment: pub Field,
    x: pub u32,
    y: pub u32,
    hit: pub bool,
    hits_before: pub Field,
    sunk: pub u32,
) {
    let fleet = Fleet { x: ship_x, y: ship_y, o: ship_o };
    let board = fleet.board();
    assert(commit(board, salt) == commitment, "commitment mismatch");

    assert((x < SIZE) & (y < SIZE), "shot off the board");
    let shot = y * SIZE + x;
    assert(board[shot] == hit, "response does not match board");

    let before: [bool; CELLS] = hits_before.to_le_bits();
    assert(!before[shot], "square already hit");

    // A ship sinks if this shot landed on it and every other square of it was hit before.
    let mut found = 0;
    for s in 0..SHIPS {
        let mut struck = false;
        let mut down = 0;
        for k in 0..LENGTHS[s] {
            let at = fleet.square(s, k);
            struck |= at == shot;
            down += before[at] as u32;
        }
        if struck & (down + 1 == LENGTHS[s]) {
            found = s + 1;
        }
    }
    assert(sunk == found, "sunk ship mismatch");
}

fn answer(x: u32, y: u32, hit: bool, hits_before: Field, sunk: u32) {
    let f = fleet::sample();
    main(f.x, f.y, f.o, 7, commit(f.board(), 7), x, y, hit, hits_before, sunk);
}

fn bit(x: u32, y: u32) -> Field {
    2.pow_32((y * 10 + x) as Field)
}

#[test]
fn honest_answers_pass() {
    answer(1, 1, true, 0, 0);
    answer(0, 0, false, 0, 0);
}

#[test(should_fail_with = "response does not match board")]
fn a_hit_cannot_be_called_a_miss() {
    answer(1, 1, false, 0, 0);
}

#[test(should_fail_with = "response does not match board")]
fn a_miss_cannot_be_called_a_hit() {
    answer(0, 0, true, 0, 0);
}

#[test]
fn the_last_square_sinks_the_ship() {
    answer(6, 8, true, bit(5, 8), 5);
}

#[test(should_fail_with = "sunk ship mismatch")]
fn a_sinking_cannot_be_hidden() {
    answer(6, 8, true, bit(5, 8), 0);
}

#[test(should_fail_with = "sunk ship mismatch")]
fn a_ship_sunk_earlier_is_not_reported_again() {
    answer(1, 1, true, bit(5, 8) + bit(6, 8), 5);
}

#[test(should_fail_with = "square already hit")]
fn the_same_square_cannot_be_hit_twice() {
    answer(1, 1, true, bit(1, 1), 0);
}

#[test(should_fail_with = "commitment mismatch")]
fn the_board_cannot_change() {
    let f = fleet::sample();
    let mut moved = fleet::sample();
    moved.y[0] = 0;
    main(moved.x, moved.y, moved.o, 7, commit(f.board(), 7), 1, 1, false, 0, 0);
}

#[test(should_fail)]
fn the_record_of_hits_must_fit_the_board() {
    answer(1, 1, true, 2.pow_32(100), 0);
}
