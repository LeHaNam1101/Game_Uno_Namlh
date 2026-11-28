import crypto from 'node:crypto';

export const COLORS = ['red', 'yellow', 'green', 'blue'];
export const COLOR_LABELS = { red: 'Đỏ', yellow: 'Vàng', green: 'Xanh lá', blue: 'Xanh dương' };
export const MAX_PLAYERS = 6;
export const MIN_PLAYERS = 2;

const uid = (prefix = '') => `${prefix}${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;

export function makeDeck() {
  const cards = [];
  for (const color of COLORS) {
    cards.push(card(color, 'number', 0));
    for (let value = 1; value <= 9; value += 1) {
      cards.push(card(color, 'number', value), card(color, 'number', value));
    }
    for (let i = 0; i < 2; i += 1) {
      cards.push(card(color, 'skip'), card(color, 'draw2'), card(color, 'reverse'));
    }
  }
  for (let i = 0; i < 4; i += 1) cards.push(card(null, 'wild'), card(null, 'wild4'));
  return cards;
}

export function card(color, type, value = null) {
  return { id: uid('c_'), color, type, value };
}

export function shuffle(cards, random = Math.random) {
  const result = [...cards];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function createRoom(ownerName, random = Math.random) {
  const owner = makePlayer(ownerName, true);
  return {
    code: makeRoomCode(random),
    status: 'lobby',
    ownerId: owner.id,
    players: [owner],
    direction: 1,
    currentIndex: 0,
    drawPile: [],
    discardPile: [],
    effectiveColor: null,
    pending: null,
    drawnThisTurn: null,
    unoWindow: null,
    winnerId: null,
    turnNumber: 0,
    message: `${owner.name} đã tạo phòng`,
    revision: 1,
    recentActions: new Map(),
    random,
    createdAt: Date.now(),
  };
}

export function makePlayer(name, isOwner = false) {
  return {
    id: uid('p_'),
    token: uid('t_'),
    name: cleanName(name),
    hand: [],
    connected: true,
    isOwner,
    unoDeclared: false,
    joinedAt: Date.now(),
  };
}

export function joinRoom(room, name) {
  if (room.status !== 'lobby') throw gameError('Ván đã bắt đầu, chỉ người chơi cũ có thể vào lại.');
  if (room.players.length >= MAX_PLAYERS) throw gameError('Phòng đã đủ 6 người.');
  const cleaned = cleanName(name);
  if (room.players.some((p) => p.name.toLocaleLowerCase('vi') === cleaned.toLocaleLowerCase('vi'))) {
    throw gameError('Biệt danh này đã có trong phòng.');
  }
  const player = makePlayer(cleaned);
  room.players.push(player);
  update(room, `${player.name} đã vào phòng`);
  return player;
}

export function startGame(room, requesterId, deckOverride = null) {
  assert(room.ownerId === requesterId, 'Chỉ chủ phòng mới có thể bắt đầu.');
  assert(room.status === 'lobby' || room.status === 'finished', 'Ván đang diễn ra.');
  const activePlayers = room.players.filter((p) => p.connected);
  assert(activePlayers.length >= MIN_PLAYERS, 'Cần ít nhất 2 người đang kết nối.');
  room.players = activePlayers;
  room.players.forEach((p) => {
    p.hand = [];
    p.unoDeclared = false;
    p.isOwner = p.id === room.ownerId;
  });
  room.direction = 1;
  room.currentIndex = 0;
  room.pending = null;
  room.drawnThisTurn = null;
  room.unoWindow = null;
  room.winnerId = null;
  room.turnNumber = 1;
  room.drawPile = deckOverride ? [...deckOverride] : shuffle(makeDeck(), room.random);
  room.discardPile = [];
  for (let i = 0; i < 7; i += 1) {
    for (const player of room.players) player.hand.push(takeTop(room));
  }
  let openingIndex = room.drawPile.findIndex((c) => c.type === 'number');
  if (openingIndex < 0) openingIndex = room.drawPile.length - 1;
  const [opening] = room.drawPile.splice(openingIndex, 1);
  room.discardPile.push(opening);
  room.effectiveColor = opening.color;
  room.status = 'playing';
  update(room, `${room.players[0].name} đi trước`);
}

export function canPlay(room, player, candidate) {
  if (!candidate) return false;
  if (room.pending?.kind === 'draw2') {
    return candidate.type === 'draw2' || (candidate.type === 'reverse' && candidate.color === room.pending.color);
  }
  if (room.pending?.kind === 'wild4') {
    return candidate.type === 'reverse' && candidate.color === room.pending.color;
  }
  const top = topCard(room);
  if (top?.type === 'wild' || top?.type === 'wild4') {
    return candidate.color === room.effectiveColor;
  }
  if (candidate.type === 'wild') return true;
  // +4 có thể được đánh như một cú "liều"; máy chủ ghi lại tính hợp lệ bí mật
  // để người kế tiếp có thể thách thức. Nếu bị phát hiện, người đánh chịu phạt.
  if (candidate.type === 'wild4') return true;
  return candidate.color === room.effectiveColor ||
    (candidate.type === 'number' && top.type === 'number' && candidate.value === top.value);
}

export function playCard(room, playerId, cardId, chosenColor = null) {
  requireTurn(room, playerId);
  const player = currentPlayer(room);
  const cardIndex = player.hand.findIndex((c) => c.id === cardId);
  assert(cardIndex >= 0, 'Bạn không có lá bài này.');
  const selected = player.hand[cardIndex];
  assert(!room.drawnThisTurn || room.drawnThisTurn.cardId === selected.id,
    'Sau khi rút, bạn chỉ có thể đánh ngay lá vừa rút.');
  assert(canPlay(room, player, selected), illegalMessage(room, selected));
  if (selected.type === 'wild' || selected.type === 'wild4') {
    assert(COLORS.includes(chosenColor), 'Hãy chọn một màu hợp lệ.');
  }

  closeUnoWindow(room);
  const previousColor = room.effectiveColor;
  player.hand.splice(cardIndex, 1);
  room.discardPile.push(selected);
  room.drawnThisTurn = null;
  const isPenaltyReturn = selected.type === 'reverse' && room.pending;
  room.effectiveColor = selected.color || chosenColor;

  if (isPenaltyReturn) {
    const attacker = room.players.find((p) => p.id === room.pending.lastAttackerId);
    const amount = room.pending.kind === 'wild4' ? 4 : room.pending.amount;
    drawMany(room, attacker, amount);
    room.pending = null;
    player.unoDeclared = player.hand.length === 1 && player.unoDeclared;
    setUnoWindowAfterPlay(room, player);
    if (finishIfEmpty(room, player)) return;
    advance(room, 1);
    update(room, `${player.name} trả phạt! ${attacker.name} rút ${amount} lá.`);
    return;
  }

  if (selected.type === 'draw2') {
    room.pending = {
      kind: 'draw2',
      amount: (room.pending?.kind === 'draw2' ? room.pending.amount : 0) + 2,
      color: selected.color,
      lastAttackerId: player.id,
    };
  } else if (selected.type === 'wild4') {
    room.pending = {
      kind: 'wild4',
      amount: 4,
      color: chosenColor,
      lastAttackerId: player.id,
      priorColor: previousColor,
      wasLegal: !player.hand.some((c) => c.color === previousColor),
    };
  }

  player.unoDeclared = player.hand.length === 1 && player.unoDeclared;
  setUnoWindowAfterPlay(room, player);
  if (finishIfEmpty(room, player)) return;

  if (selected.type === 'reverse') {
    room.direction *= -1;
    // Với 2 người, Đảo chiều cũng tương đương Bỏ lượt: người đánh được đi tiếp.
    advance(room, room.players.length === 2 ? 2 : 1);
    update(room, `${player.name} đã đảo chiều chơi`);
  } else if (selected.type === 'skip') {
    const skipped = playerAtOffset(room, 1);
    advance(room, 2);
    update(room, `${skipped.name} bị bỏ lượt`);
  } else {
    advance(room, 1);
    update(room, selected.type === 'wild4'
      ? `${player.name} chọn màu ${COLOR_LABELS[chosenColor]} và ra +4`
      : `${player.name} đã đánh một lá`);
  }
}

export function drawAction(room, playerId) {
  requireTurn(room, playerId);
  const player = currentPlayer(room);
  closeUnoWindow(room);
  if (room.pending) {
    const amount = room.pending.kind === 'wild4' ? 4 : room.pending.amount;
    drawMany(room, player, amount);
    room.pending = null;
    room.drawnThisTurn = null;
    player.unoDeclared = false;
    advance(room, 1);
    update(room, `${player.name} rút ${amount} lá và mất lượt`);
    return { drew: amount, canPlay: false };
  }
  assert(!room.drawnThisTurn, 'Bạn đã rút bài trong lượt này.');
  const top = topCard(room);
  if (top?.type === 'wild' || top?.type === 'wild4') {
    assert(!player.hand.some((candidate) => candidate.color === room.effectiveColor),
      `Bạn đang có lá màu ${COLOR_LABELS[room.effectiveColor]}, hãy đánh lá đó.`);
    let drawn = null;
    let amount = 0;
    do {
      drawn = drawOne(room, player);
      if (drawn) amount += 1;
    } while (drawn && drawn.color !== room.effectiveColor);
    player.unoDeclared = false;
    if (!drawn) {
      advance(room, 1);
      update(room, `${player.name} đã rút ${amount} lá nhưng không còn lá màu ${COLOR_LABELS[room.effectiveColor]}`);
      return { drew: amount, canPlay: false };
    }
    room.drawnThisTurn = { playerId, cardId: drawn.id };
    update(room, `${player.name} rút ${amount} lá để tìm màu ${COLOR_LABELS[room.effectiveColor]} và có thể đánh ngay`);
    return { drew: amount, canPlay: true, cardId: drawn.id };
  }
  const drawn = drawOne(room, player);
  player.unoDeclared = false;
  if (!drawn) {
    advance(room, 1);
    update(room, 'Không còn lá nào để rút');
    return { drew: 0, canPlay: false };
  }
  const playable = canPlay(room, player, drawn);
  if (playable) {
    room.drawnThisTurn = { playerId, cardId: drawn.id };
    update(room, `${player.name} đã rút 1 lá và có thể đánh ngay`);
  } else {
    advance(room, 1);
    update(room, `${player.name} đã rút 1 lá`);
  }
  return { drew: 1, canPlay: playable, cardId: drawn.id };
}

export function passAfterDraw(room, playerId) {
  requireTurn(room, playerId);
  assert(room.drawnThisTurn?.playerId === playerId, 'Bạn chỉ có thể kết thúc sau khi vừa rút lá hợp lệ.');
  room.drawnThisTurn = null;
  advance(room, 1);
  update(room, `${room.players.find((p) => p.id === playerId).name} giữ lá vừa rút`);
}

export function challengeWild4(room, playerId) {
  requireTurn(room, playerId);
  assert(room.pending?.kind === 'wild4', 'Không có lá +4 để thách thức.');
  closeUnoWindow(room);
  const challenger = currentPlayer(room);
  const offender = room.players.find((p) => p.id === room.pending.lastAttackerId);
  const success = !room.pending.wasLegal;
  room.pending = null;
  room.drawnThisTurn = null;
  if (success) {
    drawMany(room, offender, 4);
    update(room, `Thách thức thành công! ${offender.name} rút 4 lá.`);
  } else {
    drawMany(room, challenger, 6);
    advance(room, 1);
    update(room, `Thách thức thất bại! ${challenger.name} rút 6 lá và mất lượt.`);
  }
  return success;
}

export function declareUno(room, playerId) {
  assert(room.status === 'playing', 'Ván chưa diễn ra.');
  const player = room.players.find((p) => p.id === playerId);
  assert(player, 'Không tìm thấy người chơi.');
  assert(player.hand.length === 1 || (player.id === currentPlayer(room).id && player.hand.length === 2),
    'Chỉ có thể hô UNO khi còn 1 lá hoặc chuẩn bị đánh xuống còn 1 lá.');
  player.unoDeclared = true;
  if (room.unoWindow?.playerId === playerId) room.unoWindow = null;
  update(room, `${player.name} hô UNO!`);
}

export function catchUno(room, catcherId) {
  assert(room.status === 'playing' && room.unoWindow, 'Hiện không có ai quên hô UNO.');
  assert(room.unoWindow.playerId !== catcherId, 'Bạn không thể tự bắt lỗi mình.');
  const target = room.players.find((p) => p.id === room.unoWindow.playerId);
  assert(target && target.hand.length === 1 && !target.unoDeclared, 'Người chơi đã hô UNO đúng lúc.');
  drawMany(room, target, 2);
  target.unoDeclared = false;
  room.unoWindow = null;
  update(room, `${target.name} quên hô UNO và phải rút 2 lá!`);
}

export function leaveRoom(room, playerId) {
  const leavingIndex = room.players.findIndex((player) => player.id === playerId);
  assert(leavingIndex >= 0, 'Bạn không còn trong phòng.');

  const leaving = room.players[leavingIndex];
  const currentId = room.status === 'playing' ? currentPlayer(room)?.id : null;
  const nextId = room.status === 'playing' && currentId === playerId && room.players.length > 1
    ? playerAtOffset(room, 1)?.id
    : currentId;

  room.players.splice(leavingIndex, 1);
  if (room.players.length === 0) return { empty: true };

  if (room.ownerId === playerId) room.ownerId = room.players[0].id;
  room.players.forEach((player) => { player.isOwner = player.id === room.ownerId; });

  if (room.unoWindow?.playerId === playerId) room.unoWindow = null;
  if (room.drawnThisTurn?.playerId === playerId) room.drawnThisTurn = null;
  if (room.pending?.lastAttackerId === playerId || currentId === playerId) room.pending = null;
  if (room.winnerId === playerId) room.winnerId = null;

  if (room.status === 'playing') {
    if (room.players.length === 1) {
      room.status = 'finished';
      room.currentIndex = 0;
      room.winnerId = room.players[0].id;
      room.pending = null;
      room.unoWindow = null;
      update(room, `${leaving.name} đã rời phòng. ${room.players[0].name} thắng ván!`);
      return { empty: false };
    }
    const preservedId = currentId === playerId ? nextId : currentId;
    const preservedIndex = room.players.findIndex((player) => player.id === preservedId);
    room.currentIndex = preservedIndex >= 0 ? preservedIndex : 0;
    if (currentId === playerId) room.turnNumber += 1;
  }

  update(room, `${leaving.name} đã rời phòng`);
  return { empty: false };
}

export function publicState(room, viewerId) {
  const viewer = room.players.find((p) => p.id === viewerId);
  assert(viewer, 'Bạn không còn trong phòng.');
  const current = room.status === 'playing' ? currentPlayer(room) : null;
  return {
    code: room.code,
    status: room.status,
    ownerId: room.ownerId,
    viewerId,
    direction: room.direction,
    currentPlayerId: current?.id || null,
    effectiveColor: room.effectiveColor,
    topCard: topCard(room),
    pending: room.pending ? {
      kind: room.pending.kind,
      amount: room.pending.kind === 'wild4' ? 4 : room.pending.amount,
      color: room.pending.color,
      canChallenge: room.pending.kind === 'wild4' && current?.id === viewerId,
    } : null,
    drawnCardId: room.drawnThisTurn?.playerId === viewerId ? room.drawnThisTurn.cardId : null,
    unoTargetId: room.unoWindow?.playerId || null,
    winnerId: room.winnerId,
    message: room.message,
    revision: room.revision,
    turnNumber: room.turnNumber,
    drawCount: room.drawPile.length,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      cardCount: p.id === viewerId ? p.hand.length : null,
      connected: p.connected,
      isOwner: p.id === room.ownerId,
      unoDeclared: p.unoDeclared,
    })),
    hand: viewer.hand,
  };
}

export function validateAction(room, playerId, actionId) {
  assert(typeof actionId === 'string' && actionId.length >= 8, 'Mã hành động không hợp lệ.');
  const key = `${playerId}:${actionId}`;
  if (room.recentActions.has(key)) return false;
  room.recentActions.set(key, Date.now());
  if (room.recentActions.size > 500) {
    const oldest = room.recentActions.keys().next().value;
    room.recentActions.delete(oldest);
  }
  return true;
}

export function currentPlayer(room) {
  return room.players[room.currentIndex];
}

export function topCard(room) {
  return room.discardPile.at(-1) || null;
}

function makeRoomCode(random) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 5 }, () => alphabet[Math.floor(random() * alphabet.length)]).join('');
}

function cleanName(name) {
  const value = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 18);
  assert(value.length >= 2, 'Biệt danh cần từ 2 đến 18 ký tự.');
  return value;
}

function requireTurn(room, playerId) {
  assert(room.status === 'playing', 'Ván chưa diễn ra.');
  assert(currentPlayer(room)?.id === playerId, 'Chưa đến lượt của bạn.');
}

function advance(room, steps) {
  const length = room.players.length;
  room.currentIndex = ((room.currentIndex + room.direction * steps) % length + length) % length;
  room.turnNumber += 1;
  room.drawnThisTurn = null;
  const next = currentPlayer(room);
  if (next) next.unoDeclared = next.hand.length === 1 && next.unoDeclared;
}

function playerAtOffset(room, offset) {
  const length = room.players.length;
  return room.players[((room.currentIndex + room.direction * offset) % length + length) % length];
}

function takeTop(room) {
  if (room.drawPile.length === 0) refillDrawPile(room);
  return room.drawPile.pop() || null;
}

function drawOne(room, player) {
  const next = takeTop(room);
  if (next) player.hand.push(next);
  return next;
}

function drawMany(room, player, amount) {
  for (let i = 0; i < amount; i += 1) {
    if (!drawOne(room, player)) break;
  }
}

function refillDrawPile(room) {
  if (room.discardPile.length <= 1) return;
  const top = room.discardPile.pop();
  room.drawPile = shuffle(room.discardPile, room.random);
  room.discardPile = [top];
}

function closeUnoWindow(room) {
  room.unoWindow = null;
}

function setUnoWindowAfterPlay(room, player) {
  if (player.hand.length === 1 && !player.unoDeclared) {
    room.unoWindow = { playerId: player.id, openedAtTurn: room.turnNumber };
  } else if (room.unoWindow?.playerId === player.id) {
    room.unoWindow = null;
  }
}

function finishIfEmpty(room, player) {
  if (player.hand.length !== 0) return false;
  room.status = 'finished';
  room.winnerId = player.id;
  room.pending = null;
  room.unoWindow = null;
  update(room, `${player.name} đã thắng ván!`);
  return true;
}

function illegalMessage(room, selected) {
  if (room.pending?.kind === 'draw2') return 'Đang bị phạt: hãy đánh +2, dùng Đảo chiều đúng màu hoặc nhận phạt.';
  if (room.pending?.kind === 'wild4') return 'Hãy dùng Đảo chiều đúng màu, thách thức +4 hoặc nhận phạt.';
  if (selected.type === 'wild4') return 'Không được đánh +4 khi bạn còn lá cùng màu đang hiệu lực.';
  return 'Lá này không cùng màu hoặc cùng số với lá trên bàn.';
}

function update(room, message) {
  room.message = message;
  room.revision += 1;
}

function assert(condition, message) {
  if (!condition) throw gameError(message);
}

function gameError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}
