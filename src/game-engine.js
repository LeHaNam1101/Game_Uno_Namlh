import crypto from 'node:crypto';

export const COLORS = ['red', 'yellow', 'green', 'blue'];
export const COLOR_LABELS = { red: 'Đỏ', yellow: 'Vàng', green: 'Xanh lá', blue: 'Xanh dương' };
export const MAX_PLAYERS = 6;
export const MIN_PLAYERS = 2;
export const PRESENCE_TIMEOUT_MS = 5_000;
export const OWNER_TRANSFER_MS = 15_000;
export const OFFLINE_TURN_GRACE_MS = 15_000;
export const TURN_TIMEOUT_MS = 45_000;
export const KICK_AFTER_MS = 30_000;
export const AUTO_REMOVE_AFTER_MS = 120_000;
export const MAX_MISSED_TURNS = 2;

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
    turnStartedAt: null,
    turnDeadlineAt: null,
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
    lastSeenAt: Date.now(),
    disconnectedAt: null,
    missedTurns: 0,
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
  const previousWinnerId = room.status === 'finished' ? room.winnerId : null;
  assert(activePlayers.length >= MIN_PLAYERS, 'Cần ít nhất 2 người đang kết nối.');
  room.players = activePlayers;
  room.players.forEach((p) => {
    p.hand = [];
    p.unoDeclared = false;
    p.missedTurns = 0;
    p.isOwner = p.id === room.ownerId;
  });
  room.direction = 1;
  const previousWinnerIndex = room.players.findIndex((p) => p.id === previousWinnerId);
  room.currentIndex = previousWinnerIndex >= 0
    ? previousWinnerIndex
    : Math.floor(room.random() * room.players.length);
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
  room.effectiveColor = null;
  room.status = 'playing';
  setTurnDeadline(room);
  update(room, `${currentPlayer(room).name} đánh lá mở bàn`);
}

export function canPlay(room, player, candidate) {
  if (!candidate) return false;
  if (room.pending?.drawing) return false;
  if (room.pending?.kind === 'draw2') {
    return candidate.type === 'draw2' || (candidate.type === 'reverse' && candidate.color === room.pending.color);
  }
  if (room.pending?.kind === 'wild4') {
    return candidate.type === 'wild4' || (candidate.type === 'reverse' && candidate.color === room.pending.color);
  }
  const top = topCard(room);
  if (!top) return true;
  // Sau lá Đổi màu thường, người kế tiếp phải theo đúng màu đã chọn.
  // Lá Đổi màu khác không được dùng để né màu và vòng rút chỉ dừng ở đúng màu đó.
  if (top.type === 'wild') return candidate.color === room.effectiveColor;
  if (candidate.type === 'wild') return true;
  // +4 có thể được đánh ở mọi thời điểm; máy chủ ghi kín việc người đánh còn
  // lá cùng màu trước đó để xử lý luật thách thức của phòng.
  if (candidate.type === 'wild4') return true;
  if (top.type === 'wild4') return candidate.color === room.effectiveColor;
  return candidate.color === room.effectiveColor ||
    (candidate.type === 'number' && top.type === 'number' && candidate.value === top.value);
}

export function playCard(room, playerId, cardId, chosenColor = null) {
  requireTurn(room, playerId);
  const player = currentPlayer(room);
  recordTurnActivity(player);
  const cardIndex = player.hand.findIndex((c) => c.id === cardId);
  assert(cardIndex >= 0, 'Bạn không có lá bài này.');
  const selected = player.hand[cardIndex];
  assert(!room.drawnThisTurn || room.drawnThisTurn.fromPenalty || room.drawnThisTurn.cardId === selected.id,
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
    const amount = room.pending.amount;
    const penaltyColor = room.pending.color;
    const drew = drawPenaltyUntilColor(room, attacker, amount, penaltyColor);
    attacker.unoDeclared = false;
    room.pending = null;
    player.unoDeclared = player.hand.length === 1 && player.unoDeclared;
    setUnoWindowAfterPlay(room, player);
    if (finishIfEmpty(room, player)) return;
    advance(room, 1);
    update(room, `${player.name} trả phạt! ${attacker.name} rút ${drew} lá (phạt ${amount}, tới khi có màu ${COLOR_LABELS[penaltyColor]}).`);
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
      amount: (room.pending?.kind === 'wild4' ? room.pending.amount : 0) + 4,
      color: chosenColor,
      lastAttackerId: player.id,
      priorColor: previousColor,
      hadPriorColor: Boolean(previousColor) && player.hand.some((c) => c.color === previousColor),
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
  recordTurnActivity(player);
  closeUnoWindow(room);
  if (room.pending) {
    const amount = room.pending.amount;
    const penaltyColor = room.pending.color;
    if (!room.pending.drawing) {
      room.pending.drawing = true;
      room.pending.remaining = amount;
    }
    const drawn = drawOne(room, player);
    player.unoDeclared = false;
    if (!drawn) {
      room.pending = null;
      room.drawnThisTurn = null;
      advance(room, 1);
      update(room, `Không còn lá để rút, ${player.name} mất lượt`);
      return { drew: 0, penaltyAmount: amount, canPlay: false };
    }
    if (room.pending.remaining > 0) room.pending.remaining -= 1;
    if (room.pending.remaining > 0) {
      update(room, `${player.name} rút 1 lá phạt, còn ${room.pending.remaining}/${amount} lá`);
      return { drew: 1, penaltyAmount: amount, remaining: room.pending.remaining, canPlay: false };
    }
    const playable = player.hand.find((candidate) => candidate.color === penaltyColor);
    if (!playable) {
      update(room, `${player.name} đã rút đủ ${amount} lá phạt, tiếp tục rút từng lá đến màu ${COLOR_LABELS[penaltyColor]}`);
      return { drew: 1, penaltyAmount: amount, remaining: 0, canPlay: false };
    }
    room.pending = null;
    room.drawnThisTurn = { playerId, cardId: playable.id, fromPenalty: true };
    update(room, `${player.name} đã rút đủ phạt và có thể đánh lá màu ${COLOR_LABELS[penaltyColor]}`);
    return { drew: 1, penaltyAmount: amount, remaining: 0, canPlay: true, cardId: playable.id };
  }
  assert(!room.drawnThisTurn, 'Bạn đã rút bài trong lượt này.');
  assert(!player.hand.some((candidate) => canPlay(room, player, candidate)),
    'Bạn đang có lá hợp lệ, hãy đánh lá đó.');
  const drawn = drawOne(room, player);
  player.unoDeclared = false;
  if (!drawn) {
    advance(room, 1);
    update(room, 'Không còn lá nào để rút, người chơi mất lượt');
    return { drew: 0, canPlay: false };
  }
  if (!canPlay(room, player, drawn)) {
    update(room, `${player.name} rút 1 lá chưa hợp lệ, hãy rút tiếp`);
    return { drew: 1, canPlay: false };
  }
  room.drawnThisTurn = { playerId, cardId: drawn.id };
  update(room, `${player.name} rút được lá hợp lệ và có thể đánh ngay`);
  return { drew: 1, canPlay: true, cardId: drawn.id };
}

export function passAfterDraw(room, playerId) {
  requireTurn(room, playerId);
  recordTurnActivity(currentPlayer(room));
  assert(room.drawnThisTurn?.playerId === playerId, 'Bạn chỉ có thể kết thúc sau khi vừa rút lá hợp lệ.');
  room.drawnThisTurn = null;
  advance(room, 1);
  update(room, `${room.players.find((p) => p.id === playerId).name} giữ lá vừa rút`);
}

export function challengeWild4(room, playerId) {
  requireTurn(room, playerId);
  recordTurnActivity(currentPlayer(room));
  assert(room.pending?.kind === 'wild4', 'Không có lá +4 để thách thức.');
  closeUnoWindow(room);
  const challenger = currentPlayer(room);
  const offender = room.players.find((p) => p.id === room.pending.lastAttackerId);
  const success = !room.pending.hadPriorColor;
  room.pending = null;
  room.drawnThisTurn = null;
  if (success) {
    const before = offender.hand.length;
    drawMany(room, offender, 4);
    const drew = offender.hand.length - before;
    offender.unoDeclared = false;
    update(room, `Thách thức thành công! ${offender.name} không có lá cùng màu và phải rút ${drew} lá.`);
  } else {
    drawMany(room, challenger, 6);
    challenger.unoDeclared = false;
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
      room.turnStartedAt = null;
      room.turnDeadlineAt = null;
      update(room, `${leaving.name} đã rời phòng. ${room.players[0].name} thắng ván!`);
      return { empty: false };
    }
    const preservedId = currentId === playerId ? nextId : currentId;
    const preservedIndex = room.players.findIndex((player) => player.id === preservedId);
    room.currentIndex = preservedIndex >= 0 ? preservedIndex : 0;
    if (currentId === playerId) {
      room.turnNumber += 1;
      setTurnDeadline(room);
    }
  }

  update(room, `${leaving.name} đã rời phòng`);
  return { empty: false };
}

export function publicState(room, viewerId, now = Date.now()) {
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
      amount: room.pending.amount,
      color: room.pending.color,
      drawing: Boolean(room.pending.drawing),
      remaining: room.pending.drawing ? room.pending.remaining : room.pending.amount,
      canChallenge: room.pending.kind === 'wild4' && !room.pending.drawing && current?.id === viewerId,
    } : null,
    drawnCardId: room.drawnThisTurn?.playerId === viewerId && !room.drawnThisTurn.fromPenalty
      ? room.drawnThisTurn.cardId
      : null,
    canPlayAfterPenalty: room.drawnThisTurn?.playerId === viewerId && Boolean(room.drawnThisTurn.fromPenalty),
    unoTargetId: room.unoWindow?.playerId || null,
    winnerId: room.winnerId,
    message: room.message,
    revision: room.revision,
    turnNumber: room.turnNumber,
    turnDeadlineAt: room.turnDeadlineAt,
    serverTime: now,
    drawCount: room.drawPile.length,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      cardCount: p.id === viewerId ? p.hand.length : null,
      connected: p.connected,
      disconnectedAt: p.disconnectedAt,
      canBeKicked: room.ownerId === viewerId && p.id !== viewerId && !p.connected &&
        now - p.disconnectedAt >= KICK_AFTER_MS,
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

export function markPlayerSeen(room, player, now = Date.now()) {
  const reconnected = !player.connected;
  player.lastSeenAt = now;
  player.connected = true;
  player.disconnectedAt = null;
  if (reconnected) update(room, `${player.name} đã kết nối lại`);
}

export function kickPlayer(room, requesterId, targetId, now = Date.now()) {
  assert(room.ownerId === requesterId, 'Chỉ chủ phòng mới có thể loại người chơi.');
  assert(targetId !== requesterId, 'Bạn không thể tự loại mình.');
  const target = room.players.find((player) => player.id === targetId);
  assert(target, 'Không tìm thấy người chơi.');
  assert(!target.connected && target.disconnectedAt && now - target.disconnectedAt >= KICK_AFTER_MS,
    'Chỉ có thể loại người chơi đã mất kết nối ít nhất 30 giây.');
  return leaveRoom(room, targetId);
}

export function processRoomTimers(room, now = Date.now()) {
  for (const player of room.players) {
    if (player.connected && now - player.lastSeenAt >= PRESENCE_TIMEOUT_MS) {
      player.connected = false;
      player.disconnectedAt = player.lastSeenAt + PRESENCE_TIMEOUT_MS;
      update(room, `${player.name} đang mất kết nối`);
    }
  }

  transferOfflineOwner(room, now);

  if (room.status === 'playing') {
    const current = currentPlayer(room);
    if (current && !current.connected) {
      const offlineDeadline = current.disconnectedAt + OFFLINE_TURN_GRACE_MS;
      room.turnDeadlineAt = Math.min(room.turnDeadlineAt || offlineDeadline, offlineDeadline);
    }
    if (room.turnDeadlineAt && now >= room.turnDeadlineAt) resolveTurnTimeout(room, now);
  }

  const expired = room.players.filter((player) => !player.connected && player.disconnectedAt &&
    now - player.disconnectedAt >= AUTO_REMOVE_AFTER_MS);
  for (const player of expired) {
    if (!room.players.some((candidate) => candidate.id === player.id)) continue;
    const result = leaveRoom(room, player.id);
    if (result.empty) return { empty: true };
  }
  return { empty: room.players.length === 0 };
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
  setTurnDeadline(room);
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

function drawPenaltyUntilColor(room, player, amount, color) {
  const before = player.hand.length;
  drawMany(room, player, amount);
  while (color && !player.hand.some((candidate) => candidate.color === color)) {
    if (!drawOne(room, player)) break;
  }
  return player.hand.length - before;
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
  room.turnStartedAt = null;
  room.turnDeadlineAt = null;
  update(room, `${player.name} đã thắng ván!`);
  return true;
}

function recordTurnActivity(player) {
  if (player) player.missedTurns = 0;
}

function setTurnDeadline(room, now = Date.now()) {
  if (room.status !== 'playing') return;
  room.turnStartedAt = now;
  room.turnDeadlineAt = now + TURN_TIMEOUT_MS;
}

function transferOfflineOwner(room, now) {
  if (room.status !== 'lobby' && room.status !== 'finished') return;
  const owner = room.players.find((player) => player.id === room.ownerId);
  if (!owner || owner.connected || !owner.disconnectedAt || now - owner.disconnectedAt < OWNER_TRANSFER_MS) return;
  const replacement = room.players
    .filter((player) => player.connected)
    .sort((a, b) => a.joinedAt - b.joinedAt)[0];
  if (!replacement) return;
  room.ownerId = replacement.id;
  room.players.forEach((player) => { player.isOwner = player.id === room.ownerId; });
  update(room, `${replacement.name} đã trở thành chủ phòng`);
}

function resolveTurnTimeout(room, now) {
  const player = currentPlayer(room);
  if (!player) return;
  closeUnoWindow(room);
  player.missedTurns += 1;
  let drew = 0;

  if (room.pending) {
    const total = room.pending.amount;
    const required = room.pending.drawing ? room.pending.remaining : total;
    drew = drawPenaltyUntilColor(room, player, required, room.pending.color);
    room.pending = null;
    room.drawnThisTurn = null;
    player.unoDeclared = false;
  } else if (!player.hand.some((candidate) => canPlay(room, player, candidate))) {
    let drawn;
    do {
      drawn = drawOne(room, player);
      if (drawn) drew += 1;
    } while (drawn && !canPlay(room, player, drawn));
    if (drew) player.unoDeclared = false;
  }

  const missedTurns = player.missedTurns;
  advance(room, 1);
  update(room, `${player.name} hết giờ${drew ? ` và tự động rút ${drew} lá` : ''}; lượt đã được chuyển.`);

  if (missedTurns >= MAX_MISSED_TURNS && room.players.some((candidate) => candidate.id === player.id)) {
    leaveRoom(room, player.id);
  }
  if (room.status === 'playing' && room.turnDeadlineAt <= now) setTurnDeadline(room, now);
}

function illegalMessage(room, selected) {
  if (room.pending?.kind === 'draw2') return 'Đang bị phạt: hãy đánh +2, dùng Đảo chiều đúng màu hoặc nhận phạt.';
  if (room.pending?.kind === 'wild4') return 'Hãy đánh tiếp +4, dùng Đảo chiều đúng màu, thách thức hoặc nhận toàn bộ phạt.';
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
