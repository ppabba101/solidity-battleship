// "I know five ships and a salt. The fleet is legal, and the board it makes hashes to this commitment."

use fleet::{commit, Fleet, SHIPS};

fn main(ship_x: [u32; SHIPS], ship_y: [u32; SHIPS], ship_o: [u32; SHIPS], salt: Field, commitment: pub Field) {
    let board = Fleet { x: ship_x, y: ship_y, o: ship_o }.board();
    assert(commit(board, salt) == commitment, "commitment mismatch");
}

#[test]
fn a_legal_board_passes() {
    let f = fleet::sample();
    main(f.x, f.y, f.o, 7, commit(f.board(), 7));
}

#[test(should_fail_with = "commitment mismatch")]
fn an_empty_board_cannot_be_committed() {
    let f = fleet::sample();
    main(f.x, f.y, f.o, 7, commit([false; 100], 7));
}
