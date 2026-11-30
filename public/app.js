const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const screens = ['home', 'lobby', 'game', 'result'];
const colors = { red: 'Đỏ', yellow: 'Vàng', green: 'Xanh lá', blue: 'Xanh dương' };
const avatars = ['#dfff35', '#ff7f8a', '#70a3ff', '#66d89a', '#ffd45c', '#c38aff'];
let session = loadSession();
let state = null;
let pollTimer = null;
let clockTimer = null;
let sending = false;
let stateReceivedAt = Date.now();

init();

function init() {
  $('#create-btn').addEventListener('click', createRoom);
  $('#join-btn').addEventListener('click', joinRoom);
  $('#room-code').addEventListener('input', (event) => { event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  $('#start-btn').addEventListener('click', () => action('start'));
  $('#rematch-btn').addEventListener('click', () => action('rematch'));
  $('#copy-code').addEventListener('click', copyRoomCode);
  $('#share-btn').addEventListener('click', shareInvite);
  $('#draw-btn').addEventListener('click', () => action('draw'));
  $('#draw-stack').addEventListener('click', () => { if (state?.currentPlayerId === state?.viewerId) action('draw'); });
  $('#pass-btn').addEventListener('click', () => action('pass'));
  $('#challenge-btn').addEventListener('click', () => action('challenge'));
  $('#uno-btn').addEventListener('click', () => action('uno'));
  $('#catch-btn').addEventListener('click', () => action('catch-uno'));
  $('#rules-btn').addEventListener('click', () => $('#rules-dialog').showModal());
  window.addEventListener('resize', updateHandLayout, { passive: true });
  $$('[data-action="leave"]').forEach((button) => button.addEventListener('click', leave));
  $$('#color-dialog .color-choice').forEach((button) => button.addEventListener('click', (event) => {
    event.preventDefault();
    const cardId = $('#color-dialog').dataset.cardId;
    $('#color-dialog').close();
    action('play', { cardId, color: button.value });
  }));
  applyInviteCode();
  if (session) reconnect(); else showScreen('home');
}

async function createRoom() {
  const name = $('#nickname').value.trim();
  try {
    setBusy($('#create-btn'), true, 'Đang tạo…');
    const data = await api('/api/rooms', { method: 'POST', body: { name } });
    saveSession(data);
    state = data.state;
    render();
    startPolling();
  } catch (error) { showHomeError(error.message); }
  finally { setBusy($('#create-btn'), false, 'Tạo phòng mới'); }
}

async function joinRoom() {
  const name = $('#nickname').value.trim();
  const code = $('#room-code').value.trim().toUpperCase();
  try {
    setBusy($('#join-btn'), true, 'Đang vào…');
    const data = await api(`/api/rooms/${code}/join`, { method: 'POST', body: { name } });
    saveSession(data);
    state = data.state;
    render();
    startPolling();
  } catch (error) { showHomeError(error.message); }
  finally { setBusy($('#join-btn'), false, 'Vào phòng'); }
}

async function reconnect() {
  try {
    const data = await api(`/api/rooms/${session.code}/join`, { method: 'POST', body: { token: session.token, name: 'Khách' } });
    saveSession(data);
    state = data.state;
    render();
    startPolling();
  } catch {
    clearSession();
    showScreen('home');
  }
}

async function refresh() {
  if (!session || sending) return;
  try {
    const next = await api(`/api/rooms/${session.code}/state`);
    const presenceChanged = !state || next.ownerId !== state.ownerId || next.players.some((player, index) => {
      const previous = state.players[index];
      return !previous || player.id !== previous.id || player.connected !== previous.connected ||
        player.canBeKicked !== previous.canBeKicked;
    });
    if (!state || next.revision !== state.revision || next.status !== state.status || presenceChanged) {
      state = next;
      render();
    } else {
      state.serverTime = next.serverTime;
      state.turnDeadlineAt = next.turnDeadlineAt;
      stateReceivedAt = Date.now();
    }
  } catch (error) {
    if (error.status === 401 || error.status === 404) {
      stopPolling();
      clearSession();
      showScreen('home');
      toast('Phòng đã hết hạn hoặc phiên chơi không còn hợp lệ.');
    }
  }
}

async function action(name, body = {}) {
  if (sending || !session) return;
  sending = true;
  renderControls();
  try {
    state = await api(`/api/rooms/${session.code}/${name}`, {
      method: 'POST', body: { ...body, actionId: crypto.randomUUID() },
    });
    render();
  } catch (error) { toast(error.message); }
  finally { sending = false; renderControls(); }
}

function render() {
  if (!state) return;
  stateReceivedAt = Date.now();
  if (state.status === 'lobby') renderLobby();
  else if (state.status === 'playing') renderGame();
  else renderResult();
}

function renderLobby() {
  showScreen('lobby');
  $('#lobby-code').textContent = state.code;
  $('#player-count').textContent = `${state.players.length}/6`;
  $('#lobby-players').innerHTML = state.players.map((player, index) => `
    <div class="lobby-player ${player.connected ? '' : 'offline'}">
      <span class="avatar" style="--avatar:${avatars[index % avatars.length]}">${initials(player.name)}</span>
      <strong>${escapeHtml(player.name)}${player.id === state.viewerId ? ' (Bạn)' : ''}</strong>
      <span class="connection-state">${player.connected ? 'Đang online' : 'Mất kết nối'}</span>
      ${player.isOwner ? '<span class="host-pill">CHỦ PHÒNG</span>' : ''}
      ${player.canBeKicked ? `<button class="kick-player" data-player-id="${player.id}">Loại</button>` : ''}
    </div>`).join('');
  const isOwner = state.ownerId === state.viewerId;
  const connectedCount = state.players.filter((player) => player.connected).length;
  $('#start-btn').classList.toggle('hidden', !isOwner);
  $('#start-btn').disabled = sending || connectedCount < 2;
  $('#start-note').textContent = isOwner
    ? (connectedCount < 2 ? 'Cần ít nhất 2 người đang kết nối để bắt đầu' : 'Mọi người đã sẵn sàng?')
    : 'Đang chờ chủ phòng bắt đầu';
  $('#lobby-message').textContent = state.message;
  bindKickButtons();
}

function renderGame() {
  showScreen('game');
  $('#game-code').textContent = state.code;
  $('#direction-badge').textContent = state.direction === 1 ? '↻ Xuôi chiều' : '↺ Ngược chiều';
  const me = state.players.find((p) => p.id === state.viewerId);
  const current = state.players.find((p) => p.id === state.currentPlayerId);
  const others = state.players.filter((p) => p.id !== state.viewerId);
  $('#opponents').innerHTML = others.map((player) => {
    const index = state.players.findIndex((p) => p.id === player.id);
    return `<div class="opponent ${player.id === state.currentPlayerId ? 'active' : ''} ${player.connected ? '' : 'offline'}">
      ${player.id === state.currentPlayerId ? '<i class="turn-dot"></i>' : ''}
      <span class="avatar" style="--avatar:${avatars[index % avatars.length]}">${initials(player.name)}</span>
      <span class="name">${escapeHtml(player.name)}</span>
      <span class="cards-left">${player.connected ? (player.unoDeclared ? 'UNO!' : 'Bài đang giữ kín') : 'Mất kết nối'}</span>
      ${player.canBeKicked ? `<button class="kick-player" data-player-id="${player.id}">Loại</button>` : ''}
    </div>`;
  }).join('');
  const mine = state.currentPlayerId === state.viewerId;
  $('#turn-banner').classList.toggle('mine', mine);
  updateTurnCountdown();
  $('#discard-slot').innerHTML = state.topCard ? cardHtml(state.topCard) : '';
  $('#draw-count').textContent = state.drawCount;
  $('#color-status').style.setProperty('--effective', colorValue(state.effectiveColor));
  $('#color-status strong').textContent = colors[state.effectiveColor] || '—';
  $('#game-message').textContent = state.pending
    ? (state.pending.drawing
      ? (state.pending.remaining > 0
        ? `Đang rút phạt từng lá · còn ${state.pending.remaining}/${state.pending.amount}`
        : `Đã đủ số phạt · rút tiếp đến màu ${colors[state.pending.color]}`)
      : (state.pending.kind === 'draw2' ? `Phạt đang cộng dồn: +${state.pending.amount}` : `Phạt +4 đang cộng dồn: +${state.pending.amount} · Màu ${colors[state.pending.color]}`))
    : state.message;
  $('#my-card-count').textContent = me?.cardCount || 0;
  $('#my-hand').innerHTML = state.hand.map((card) => {
    const playable = mine && canPlayLocal(card);
    return cardHtml(card, `hand-card ${playable ? 'playable' : 'unplayable'} ${card.id === state.drawnCardId ? 'drawn' : ''}`, playable);
  }).join('');
  updateHandLayout();
  $$('.hand-card').forEach((element) => element.addEventListener('click', () => chooseCard(element.dataset.cardId)));
  $$('.hand-card').forEach((element) => element.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); chooseCard(element.dataset.cardId); }
  }));
  bindKickButtons();
  renderControls();
}

function updateTurnCountdown() {
  if (!state || state.status !== 'playing') return;
  const current = state.players.find((player) => player.id === state.currentPlayerId);
  const mine = state.currentPlayerId === state.viewerId;
  const serverNow = (state.serverTime || Date.now()) + (Date.now() - stateReceivedAt);
  const remaining = Math.max(0, Math.ceil(((state.turnDeadlineAt || serverNow) - serverNow) / 1000));
  const connection = current?.connected ? '' : ' · đang chờ kết nối lại';
  $('#turn-banner').textContent = `${mine ? 'Tới lượt bạn' : `Lượt của ${current?.name || '…'}`} · ${remaining}s${connection}`;
}

function bindKickButtons() {
  $$('.kick-player').forEach((button) => button.addEventListener('click', () => {
    action('kick', { playerId: button.dataset.playerId });
  }));
}

function updateHandLayout() {
  const hand = $('#my-hand');
  if (!hand || !state || state.status !== 'playing') return;
  const count = state.hand.length;
  const desktop = window.matchMedia('(min-width: 600px)').matches;
  const cardsPerRow = desktop ? 12 : 7;
  const rows = Math.max(1, Math.min(3, Math.ceil(count / cardsPerRow)));
  const columns = Math.max(1, Math.ceil(count / rows));
  const padding = desktop ? 32 : 20;
  const availableWidth = Math.max(160, (hand.clientWidth || window.innerWidth) - padding);
  const maxWidth = desktop ? 80 : 72;
  const initialGap = columns > 12 ? 2 : columns > 8 ? 4 : 6;
  const cardWidth = Math.max(10, Math.min(maxWidth, (availableWidth - initialGap * (columns - 1)) / columns));
  const gap = cardWidth < 24 ? 1 : cardWidth < 42 ? 3 : initialGap;
  hand.style.setProperty('--hand-columns', columns);
  hand.style.setProperty('--hand-card-width', `${Math.floor(cardWidth)}px`);
  hand.style.setProperty('--hand-gap', `${gap}px`);
  hand.classList.toggle('dense', cardWidth < 50);
  hand.classList.toggle('very-dense', cardWidth < 30);
}

function renderControls() {
  if (!state || state.status !== 'playing') return;
  const me = state.players.find((p) => p.id === state.viewerId);
  const mine = state.currentPlayerId === state.viewerId;
  const waitingAfterDraw = Boolean(state.drawnCardId || state.canPlayAfterPenalty);
  $('#draw-btn').classList.toggle('hidden', !mine || waitingAfterDraw);
  $('#draw-btn').textContent = state.pending
    ? (state.pending.drawing
      ? (state.pending.remaining > 0 ? `Rút 1 lá phạt · còn ${state.pending.remaining}` : `Rút 1 lá · tìm màu ${colors[state.pending.color]}`)
      : `Nhận phạt +${state.pending.amount} · rút 1 lá`)
    : 'Rút 1 lá';
  $('#draw-btn').disabled = sending;
  $('#pass-btn').classList.toggle('hidden', !mine || !waitingAfterDraw);
  $('#pass-btn').disabled = sending;
  $('#challenge-btn').classList.toggle('hidden', !(mine && state.pending?.canChallenge));
  $('#challenge-btn').disabled = sending;
  $('#catch-btn').classList.toggle('hidden', !state.unoTargetId || state.unoTargetId === state.viewerId);
  $('#catch-btn').disabled = sending;
  $('#uno-btn').disabled = sending || !(me?.cardCount === 1 || (mine && me?.cardCount === 2));
}

function renderResult() {
  showScreen('result');
  const winner = state.players.find((p) => p.id === state.winnerId);
  const won = state.winnerId === state.viewerId;
  $('#result-title').textContent = won ? 'Bạn thắng!' : `${winner?.name || 'Ai đó'} thắng!`;
  $('#result-copy').textContent = won ? 'Một cú đổi chiều ngoạn mục.' : 'Ván sau lật ngược tình thế nhé.';
  const ordered = [...state.players].sort((a, b) => Number(b.id === state.winnerId) - Number(a.id === state.winnerId));
  $('#result-players').innerHTML = ordered.map((player) => `
    <div class="result-player">
      <span class="avatar" style="--avatar:${avatars[state.players.indexOf(player) % avatars.length]}">${initials(player.name)}</span>
      <strong>${escapeHtml(player.name)}${player.id === state.viewerId ? ' (Bạn)' : ''}</strong>
      <span>${player.id === state.winnerId ? '🏆' : 'Đã hoàn thành'}</span>
    </div>`).join('');
  const isOwner = state.ownerId === state.viewerId;
  $('#rematch-btn').classList.toggle('hidden', !isOwner);
  $('#result-copy').textContent += isOwner ? '' : ' Đang chờ chủ phòng chơi lại.';
}

function chooseCard(cardId) {
  if (sending || state.currentPlayerId !== state.viewerId) return;
  const card = state.hand.find((item) => item.id === cardId);
  if (!canPlayLocal(card)) return toast('Lá này chưa thể đánh lúc này.');
  if (card.type === 'wild' || card.type === 'wild4') {
    $('#color-dialog').dataset.cardId = cardId;
    $('#color-dialog').showModal();
  } else action('play', { cardId });
}

function canPlayLocal(card) {
  if (!card) return false;
  if (state.drawnCardId && !state.canPlayAfterPenalty && card.id !== state.drawnCardId) return false;
  if (state.pending?.drawing) return false;
  if (state.pending?.kind === 'draw2') return card.type === 'draw2' || (card.type === 'reverse' && card.color === state.pending.color);
  if (state.pending?.kind === 'wild4') return card.type === 'wild4' || (card.type === 'reverse' && card.color === state.pending.color);
  if (!state.topCard) return true;
  if (state.topCard.type === 'wild') return card.color === state.effectiveColor;
  if (card.type === 'wild') return true;
  if (card.type === 'wild4') return true;
  if (state.topCard.type === 'wild4') return card.color === state.effectiveColor;
  return card.color === state.effectiveColor ||
    (card.type === 'number' && state.topCard?.type === 'number' && card.value === state.topCard.value);
}

function cardHtml(card, extraClass = '', interactive = false) {
  const label = cardLabel(card);
  const colorClass = card.color || 'wild-card';
  return `<div class="card ${colorClass} ${extraClass}" ${interactive ? `role="button" tabindex="0" data-card-id="${card.id}"` : ''} aria-label="${label}">
    <span class="corner">${cardSymbol(card)}</span><span class="face">${cardSymbol(card)}</span><span class="corner bottom">${cardSymbol(card)}</span>
  </div>`;
}

function cardSymbol(card) {
  if (card.type === 'number') return card.value;
  if (card.type === 'skip') return '⊘';
  if (card.type === 'draw2') return '+2';
  if (card.type === 'reverse') return '↻<small>+2</small>';
  if (card.type === 'wild4') return '+4';
  return '✦';
}

function cardLabel(card) {
  const types = { number: card.value, skip: 'Bỏ lượt', draw2: 'Cộng 2', reverse: 'Đảo chiều', wild: 'Đổi màu', wild4: 'Đổi màu cộng 4' };
  return `${colors[card.color] || 'Đa màu'} ${types[card.type]}`;
}

function showScreen(name) {
  screens.forEach((screen) => $(`#${screen}-screen`).classList.toggle('hidden', screen !== name));
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(refresh, 900);
  clockTimer = setInterval(updateTurnCountdown, 250);
}
function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  if (clockTimer) clearInterval(clockTimer);
  pollTimer = null;
  clockTimer = null;
}

function saveSession(data) {
  session = { code: data.code, token: data.token, playerId: data.playerId };
  localStorage.setItem('khong-cuoi-som-mo-session', JSON.stringify(session));
}
function loadSession() {
  try { return JSON.parse(localStorage.getItem('khong-cuoi-som-mo-session')); } catch { return null; }
}
function clearSession() { localStorage.removeItem('khong-cuoi-som-mo-session'); session = null; state = null; }
async function leave() {
  if (!session || sending) return;
  if (!window.confirm('Bạn muốn rời phòng này?')) return;
  sending = true;
  try {
    await api(`/api/rooms/${session.code}/leave`, {
      method: 'POST', body: { actionId: crypto.randomUUID() },
    });
  } catch (error) {
    if (error.status !== 401 && error.status !== 404) return toast(error.message);
  } finally {
    sending = false;
  }
  stopPolling();
  clearSession();
  history.replaceState({}, '', '/');
  showScreen('home');
  toast('Bạn đã rời phòng.');
}

async function copyRoomCode() {
  try {
    await copyText(state.code);
    toast(`Đã sao chép mã phòng ${state.code}!`);
  } catch {
    toast('Không thể sao chép mã phòng. Hãy thử lại.');
  }
}
async function shareInvite() {
  const data = { title: 'Game bài UNO', text: `Vào Game bài UNO với mã phòng ${state.code} nhé!`, url: inviteLink() };
  if (navigator.share) {
    try { await navigator.share(data); }
    catch (error) { if (error.name !== 'AbortError') toast('Không thể mở bảng chia sẻ.'); }
    return;
  }
  try {
    await copyText(inviteLink());
    toast('Đã sao chép link phòng để gửi cho bạn bè!');
  } catch {
    toast('Không thể sao chép link phòng. Hãy thử lại.');
  }
}
function inviteLink() {
  const url = new URL(location.pathname || '/', location.origin);
  url.searchParams.set('room', state.code);
  return url.toString();
}

function applyInviteCode() {
  const code = new URLSearchParams(location.search).get('room')?.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  if (!code) return;
  $('#room-code').value = code;
  if (session && session.code !== code) clearSession();
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {}
  }
  const input = document.createElement('textarea');
  input.value = value;
  input.setAttribute('readonly', '');
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.appendChild(input);
  input.select();
  const copied = document.execCommand('copy');
  input.remove();
  if (!copied) throw new Error('Clipboard is unavailable');
}

async function api(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (session?.token) headers['X-Player-Token'] = session.token;
  const response = await fetch(url, { ...options, headers, body: options.body ? JSON.stringify(options.body) : undefined });
  const data = await response.json();
  if (!response.ok) { const error = new Error(data.error || 'Có lỗi xảy ra.'); error.status = response.status; throw error; }
  return data;
}

function colorValue(color) { return ({ red: '#f04452', yellow: '#f4c542', green: '#36ba73', blue: '#3e78e8' })[color] || '#777'; }
function initials(name) { return name.trim().split(/\s+/).slice(-2).map((part) => part[0]).join('').toUpperCase(); }
function escapeHtml(value) { return String(value).replace(/[&<>'"]/g, (char) => ({ '&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;' })[char]); }
function showHomeError(message) { $('#home-error').textContent = message; }
function setBusy(button, busy, text) { button.disabled = busy; button.textContent = text; }
let toastTimer;
function toast(message) { clearTimeout(toastTimer); $('#toast').textContent = message; $('#toast').classList.add('show'); toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 2600); }
