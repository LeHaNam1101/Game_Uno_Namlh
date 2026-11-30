import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canPlay, card, catchUno, challengeWild4, createRoom, currentPlayer,
  declareUno, drawAction, joinRoom, leaveRoom, playCard, publicState, startGame,
} from '../src/game-engine.js';

function roomWithPlayers(count = 3) {
  const room = createRoom('An', () => 0.42);
  const names = ['Bình', 'Chi', 'Dũng', 'Em', 'Giang'];
  for (let i = 1; i < count; i += 1) joinRoom(room, names[i - 1]);
  startGame(room, room.ownerId);
  room.status = 'playing';
  room.direction = 1;
  room.currentIndex = 0;
  room.pending = null;
  room.drawnThisTurn = null;
  room.unoWindow = null;
  room.discardPile = [card('red', 'number', 5)];
  room.effectiveColor = 'red';
  for (const player of room.players) player.hand = [];
  return room;
}

function fillPile(room, count = 30) {
  room.drawPile = Array.from({ length: count }, (_, i) => card(['red','blue','green','yellow'][i % 4], 'number', i % 10));
}

test('trạng thái công khai chỉ hiện số lá của chính người xem', () => {
  const room = roomWithPlayers(3);
  room.players[0].hand = [card('red', 'number', 1), card('blue', 'number', 2)];
  room.players[1].hand = [card('green', 'number', 3)];
  const state = publicState(room, room.players[0].id);
  assert.equal(state.players[0].cardCount, 2);
  assert.equal(state.players[1].cardCount, null);
  assert.equal(state.players[2].cardCount, null);
});

test('chỉ ghép cùng màu hoặc cùng số, không ghép cùng ký hiệu khác màu', () => {
  const room = roomWithPlayers(3);
  const player = room.players[0];
  room.discardPile = [card('red', 'skip')];
  room.effectiveColor = 'red';
  assert.equal(canPlay(room, player, card('blue', 'skip')), false);
  assert.equal(canPlay(room, player, card('red', 'draw2')), true);
  room.discardPile = [card('red', 'number', 7)];
  assert.equal(canPlay(room, player, card('blue', 'number', 7)), true);
  assert.equal(canPlay(room, player, card('blue', 'number', 8)), false);
});

test('sau Đổi màu chỉ được đánh đúng màu đã chọn', () => {
  const room = roomWithPlayers(3);
  const player = room.players[0];
  room.discardPile = [card(null, 'wild')];
  room.effectiveColor = 'yellow';
  assert.equal(canPlay(room, player, card('yellow', 'number', 4)), true);
  assert.equal(canPlay(room, player, card('red', 'number', 4)), false);
  assert.equal(canPlay(room, player, card(null, 'wild')), false);
});

test('không có màu đã chọn thì rút đến khi gặp đúng màu và có thể đánh ngay', () => {
  const room = roomWithPlayers(3);
  const player = room.players[0];
  room.discardPile = [card(null, 'wild')];
  room.effectiveColor = 'yellow';
  player.hand = [card('red', 'number', 1)];
  const yellow = card('yellow', 'number', 6);
  const anotherWild = card(null, 'wild');
  room.drawPile = [yellow, anotherWild, card('green', 'number', 2)];
  assert.equal(drawAction(room, player.id).canPlay, false);
  assert.equal(drawAction(room, player.id).canPlay, false);
  const result = drawAction(room, player.id);
  assert.equal(result.drew, 1);
  assert.equal(result.canPlay, true);
  assert.equal(room.drawnThisTurn.cardId, yellow.id);
  assert.equal(player.hand.some((item) => item.id === anotherWild.id), true);
  assert.equal(currentPlayer(room).id, player.id);
});

test('đã có lá hợp lệ thì không được rút thêm', () => {
  const room = roomWithPlayers(3);
  const player = room.players[0];
  room.discardPile = [card(null, 'wild')];
  room.effectiveColor = 'blue';
  player.hand = [card('blue', 'skip')];
  assert.throws(() => drawAction(room, player.id), /đang có lá hợp lệ/);
});

test('bắt đầu ván chia đúng 7 lá và để người đầu tiên tự mở bàn', () => {
  const room = createRoom('An', () => 0.42);
  joinRoom(room, 'Bình');
  startGame(room, room.ownerId);
  assert.equal(room.players[0].hand.length, 7);
  assert.equal(room.players[1].hand.length, 7);
  assert.equal(room.discardPile.length, 0);
  assert.equal(room.effectiveColor, null);
  assert.equal(currentPlayer(room).id, room.players[0].id);
  assert.equal(canPlay(room, room.players[0], room.players[0].hand[0]), true);
});

test('ván đầu chọn ngẫu nhiên người đánh mở bàn', () => {
  const room = createRoom('An', () => 0.99);
  const second = joinRoom(room, 'Bình');
  startGame(room, room.ownerId);
  assert.equal(currentPlayer(room).id, second.id);
});

test('ván tiếp theo do người thắng ván trước đánh mở bàn', () => {
  const room = createRoom('An', () => 0.1);
  const previousWinner = joinRoom(room, 'Bình');
  startGame(room, room.ownerId);
  room.status = 'finished';
  room.winnerId = previousWinner.id;
  startGame(room, room.ownerId);
  assert.equal(currentPlayer(room).id, previousWinner.id);
});

test('không có lá hợp lệ thì rút từng lá đến khi gặp lá cùng số', () => {
  const room = roomWithPlayers(3);
  const player = room.players[0];
  player.hand = [card('blue', 'number', 1)];
  const playable = card('blue', 'number', 5);
  room.drawPile = [playable, card('green', 'number', 3), card('yellow', 'number', 2)];
  assert.equal(drawAction(room, player.id).canPlay, false);
  assert.equal(drawAction(room, player.id).canPlay, false);
  const result = drawAction(room, player.id);
  assert.equal(result.drew, 1);
  assert.equal(result.canPlay, true);
  assert.equal(room.drawnThisTurn.cardId, playable.id);
  assert.equal(currentPlayer(room).id, player.id);
});

test('hết chồng bài mà không có lá hợp lệ thì mất lượt', () => {
  const room = roomWithPlayers(3);
  const player = room.players[0];
  const nextId = room.players[1].id;
  player.hand = [card('blue', 'number', 1)];
  room.drawPile = [card('green', 'number', 3), card('yellow', 'number', 2)];
  assert.equal(drawAction(room, player.id).drew, 1);
  assert.equal(drawAction(room, player.id).drew, 1);
  const result = drawAction(room, player.id);
  assert.equal(result.drew, 0);
  assert.equal(result.canPlay, false);
  assert.equal(currentPlayer(room).id, nextId);
});

test('chủ phòng rời phòng chờ thì quyền chủ phòng chuyển cho người tiếp theo', () => {
  const room = createRoom('An', () => 0.42);
  const nextOwner = joinRoom(room, 'Bình');
  const result = leaveRoom(room, room.ownerId);
  assert.equal(result.empty, false);
  assert.equal(room.players.length, 1);
  assert.equal(room.ownerId, nextOwner.id);
  assert.equal(nextOwner.isOwner, true);
});

test('người đang tới lượt rời giữa ván thì lượt chuyển đúng và chuỗi phạt kết thúc', () => {
  const room = roomWithPlayers(3);
  const leavingId = room.players[0].id;
  const nextId = room.players[1].id;
  room.pending = { kind: 'draw2', amount: 2, color: 'red', lastAttackerId: room.players[2].id };
  leaveRoom(room, leavingId);
  assert.equal(room.players.length, 2);
  assert.equal(currentPlayer(room).id, nextId);
  assert.equal(room.pending, null);
});

test('còn một người sau khi đối thủ rời thì người còn lại thắng', () => {
  const room = roomWithPlayers(2);
  const winnerId = room.players[1].id;
  leaveRoom(room, room.players[0].id);
  assert.equal(room.status, 'finished');
  assert.equal(room.winnerId, winnerId);
});

test('A +2 đỏ → B Đảo chiều đỏ → A rút 2, chiều giữ nguyên, tới C', () => {
  const room = roomWithPlayers(3);
  fillPile(room);
  const plus2 = card('red', 'draw2');
  const reverse = card('red', 'reverse');
  room.players[0].hand = [plus2, card('blue', 'number', 1)];
  room.players[1].hand = [reverse, card('yellow', 'number', 2)];
  room.players[2].hand = [card('green', 'number', 3)];
  playCard(room, room.players[0].id, plus2.id);
  assert.equal(room.pending.amount, 2);
  playCard(room, room.players[1].id, reverse.id);
  assert.equal(room.players[0].hand.length, 3);
  assert.equal(room.pending, null);
  assert.equal(room.direction, 1);
  assert.equal(currentPlayer(room).id, room.players[2].id);
});

test('A +2 → B +2 xanh → C Đảo chiều xanh → B rút 4', () => {
  const room = roomWithPlayers(3);
  fillPile(room);
  const first = card('red', 'draw2');
  const second = card('green', 'draw2');
  const reverse = card('green', 'reverse');
  room.players[0].hand = [first, card('blue', 'number', 1)];
  room.players[1].hand = [second, card('yellow', 'number', 2)];
  room.players[2].hand = [reverse, card('red', 'number', 3)];
  playCard(room, room.players[0].id, first.id);
  playCard(room, room.players[1].id, second.id);
  assert.equal(room.pending.amount, 4);
  playCard(room, room.players[2].id, reverse.id);
  assert.equal(room.players[1].hand.length, 5);
  assert.equal(currentPlayer(room).id, room.players[0].id);
});

test('A +4 chọn vàng → B Đảo chiều vàng → A rút 4', () => {
  const room = roomWithPlayers(3);
  fillPile(room);
  const wild4 = card(null, 'wild4');
  const reverse = card('yellow', 'reverse');
  room.players[0].hand = [wild4, card('blue', 'number', 1)];
  room.players[1].hand = [reverse, card('red', 'number', 2)];
  room.players[2].hand = [card('green', 'number', 3)];
  playCard(room, room.players[0].id, wild4.id, 'yellow');
  playCard(room, room.players[1].id, reverse.id);
  assert.equal(room.players[0].hand.length, 5);
  assert.equal(room.direction, 1);
  assert.equal(currentPlayer(room).id, room.players[2].id);
});

test('Đảo chiều sai màu không thể trả +4; rút từng lá phạt rồi được đánh', () => {
  const room = roomWithPlayers(3);
  fillPile(room);
  const wild4 = card(null, 'wild4');
  const wrongReverse = card('red', 'reverse');
  room.players[0].hand = [wild4, card('blue', 'number', 1)];
  room.players[1].hand = [wrongReverse];
  room.players[2].hand = [card('green', 'number', 3)];
  playCard(room, room.players[0].id, wild4.id, 'yellow');
  assert.equal(canPlay(room, room.players[1], wrongReverse), false);
  for (let i = 0; i < 3; i += 1) assert.equal(drawAction(room, room.players[1].id).canPlay, false);
  const result = drawAction(room, room.players[1].id);
  assert.equal(result.canPlay, true);
  assert.equal(room.players[1].hand.length, 5);
  assert.equal(currentPlayer(room).id, room.players[1].id);
  const playable = room.players[1].hand.find((item) => item.id === room.drawnThisTurn.cardId);
  assert.equal(playable.color, 'yellow');
  playCard(room, room.players[1].id, playable.id);
  assert.equal(currentPlayer(room).id, room.players[2].id);
});

test('nhận +2 phải rút tiếp đến khi trên tay có màu của lá phạt', () => {
  const room = roomWithPlayers(3);
  const player = room.players[0];
  player.hand = [];
  room.pending = { kind: 'draw2', amount: 2, color: 'red', lastAttackerId: room.players[2].id };
  room.drawPile = [
    card('red', 'number', 4),
    card('green', 'number', 3),
    card('blue', 'number', 2),
  ];

  assert.equal(drawAction(room, player.id).remaining, 1);
  assert.equal(drawAction(room, player.id).remaining, 0);
  const result = drawAction(room, player.id);

  assert.equal(result.penaltyAmount, 2);
  assert.equal(result.drew, 1);
  assert.equal(result.canPlay, true);
  assert.equal(player.hand.length, 3);
  assert.equal(player.hand.some((item) => item.color === 'red'), true);
  assert.equal(currentPlayer(room).id, player.id);
  playCard(room, player.id, room.drawnThisTurn.cardId);
  assert.equal(currentPlayer(room).id, room.players[1].id);
});

test('nhận +4 phải rút tiếp đến khi trên tay có màu đã chọn', () => {
  const room = roomWithPlayers(3);
  const player = room.players[0];
  player.hand = [card('red', 'number', 9)];
  room.discardPile = [card(null, 'wild4')];
  room.effectiveColor = 'yellow';
  room.pending = { kind: 'wild4', amount: 4, color: 'yellow', lastAttackerId: room.players[2].id, wasLegal: true };
  room.drawPile = [
    card('yellow', 'number', 6),
    card('red', 'number', 5),
    card('blue', 'number', 4),
    card('green', 'number', 3),
    card('red', 'number', 2),
    card('blue', 'number', 1),
  ];

  for (let i = 0; i < 5; i += 1) assert.equal(drawAction(room, player.id).canPlay, false);
  const result = drawAction(room, player.id);

  assert.equal(result.penaltyAmount, 4);
  assert.equal(result.drew, 1);
  assert.equal(result.canPlay, true);
  assert.equal(player.hand.length, 7);
  assert.equal(player.hand.some((item) => item.color === 'yellow'), true);
  assert.equal(currentPlayer(room).id, player.id);
  playCard(room, player.id, room.drawnThisTurn.cardId);
  assert.equal(currentPlayer(room).id, room.players[1].id);
});

test('thách thức +4 thành công khi người đánh còn lá cùng màu cũ', () => {
  const room = roomWithPlayers(3);
  fillPile(room);
  const wild4 = card(null, 'wild4');
  room.players[0].hand = [wild4, card('red', 'number', 7), card('blue', 'number', 1)];
  room.players[1].hand = [card('yellow', 'number', 2)];
  room.players[2].hand = [card('green', 'number', 3)];
  // Có thể liều đánh trái luật, nhưng máy chủ lưu bằng chứng cho cơ chế thách thức.
  playCard(room, room.players[0].id, wild4.id, 'yellow');
  assert.equal(room.pending.wasLegal, false);
  const success = challengeWild4(room, room.players[1].id);
  assert.equal(success, true);
  assert.equal(room.players[0].hand.length, 6);
  assert.equal(currentPlayer(room).id, room.players[1].id);
});

test('thách thức +4 sai: người thách thức rút 6 và mất lượt', () => {
  const room = roomWithPlayers(3);
  fillPile(room);
  room.pending = { kind: 'wild4', amount: 4, color: 'yellow', lastAttackerId: room.players[0].id, wasLegal: true };
  room.currentIndex = 1;
  room.players[1].hand = [card('blue', 'number', 2)];
  const success = challengeWild4(room, room.players[1].id);
  assert.equal(success, false);
  assert.equal(room.players[1].hand.length, 7);
  assert.equal(currentPlayer(room).id, room.players[2].id);
});

test('Đảo chiều thường trong ván 2 người cho người đánh đi tiếp', () => {
  const room = roomWithPlayers(2);
  fillPile(room);
  const reverse = card('red', 'reverse');
  room.players[0].hand = [reverse, card('blue', 'number', 1)];
  room.players[1].hand = [card('yellow', 'number', 2)];
  playCard(room, room.players[0].id, reverse.id);
  assert.equal(room.direction, -1);
  assert.equal(currentPlayer(room).id, room.players[0].id);
});

test('quên UNO có thể bị bắt và rút 2 lá', () => {
  const room = roomWithPlayers(3);
  fillPile(room);
  const red = card('red', 'number', 2);
  room.players[0].hand = [red, card('blue', 'number', 1)];
  room.players[1].hand = [card('yellow', 'number', 2)];
  room.players[2].hand = [card('green', 'number', 3)];
  playCard(room, room.players[0].id, red.id);
  assert.equal(room.unoWindow.playerId, room.players[0].id);
  catchUno(room, room.players[2].id);
  assert.equal(room.players[0].hand.length, 3);
  assert.equal(room.unoWindow, null);
});

test('hô UNO trước khi đánh lá áp chót tránh bị bắt', () => {
  const room = roomWithPlayers(3);
  fillPile(room);
  const red = card('red', 'number', 2);
  room.players[0].hand = [red, card('blue', 'number', 1)];
  room.players[1].hand = [card('yellow', 'number', 2)];
  room.players[2].hand = [card('green', 'number', 3)];
  declareUno(room, room.players[0].id);
  playCard(room, room.players[0].id, red.id);
  assert.equal(room.unoWindow, null);
  assert.equal(room.players[0].unoDeclared, true);
});

test('sau khi rút lá hợp lệ, máy chủ chỉ cho đánh chính lá vừa rút', () => {
  const room = roomWithPlayers(3);
  const oldUnplayable = card('blue', 'number', 1);
  const drawnPlayable = card('red', 'number', 4);
  room.players[0].hand = [oldUnplayable, card('green', 'number', 2)];
  room.players[1].hand = [card('yellow', 'number', 2)];
  room.players[2].hand = [card('green', 'number', 3)];
  room.drawPile = [drawnPlayable];
  const result = drawAction(room, room.players[0].id);
  assert.equal(result.canPlay, true);
  assert.throws(() => playCard(room, room.players[0].id, oldUnplayable.id), /chỉ có thể đánh ngay lá vừa rút/);
  playCard(room, room.players[0].id, drawnPlayable.id);
  assert.equal(room.discardPile.at(-1).id, drawnPlayable.id);
});
