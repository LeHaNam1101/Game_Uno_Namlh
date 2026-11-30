import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  catchUno, challengeWild4, createRoom, declareUno, drawAction, joinRoom,
  kickPlayer, leaveRoom, markPlayerSeen, passAfterDraw, playCard, processRoomTimers,
  publicState, startGame, validateAction,
} from './src/game-engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');
const rooms = new Map();
const PORT = Number(process.env.PORT || 3000);

const mimeTypes = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  try {
    if (req.url.startsWith('/api/')) return await handleApi(req, res);
    return await serveStatic(req, res);
  } catch (error) {
    const status = error.statusCode || 500;
    if (status === 500) console.error(error);
    sendJson(res, status, { error: status === 500 ? 'Máy chủ gặp lỗi. Vui lòng thử lại.' : error.message });
  }
});

async function handleApi(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'GET' && url.pathname === '/api/health') return sendJson(res, 200, { ok: true });
  if (req.method === 'POST' && url.pathname === '/api/rooms') {
    const body = await bodyJson(req);
    let room;
    do room = createRoom(body.name); while (rooms.has(room.code));
    rooms.set(room.code, room);
    const owner = room.players[0];
    return sendJson(res, 201, sessionPayload(room, owner));
  }

  const match = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{5})(?:\/(.*))?$/);
  if (!match) return sendJson(res, 404, { error: 'Không tìm thấy đường dẫn.' });
  const code = match[1];
  const action = match[2] || '';
  const room = rooms.get(code);
  if (!room) return sendJson(res, 404, { error: 'Không tìm thấy phòng. Kiểm tra lại mã phòng.' });

  if (req.method === 'POST' && action === 'join') {
    const body = await bodyJson(req);
    const existing = body.token && room.players.find((p) => p.token === body.token);
    const player = existing || joinRoom(room, body.name);
    markPlayerSeen(room, player);
    return sendJson(res, 200, sessionPayload(room, player));
  }

  const token = req.headers['x-player-token'] || url.searchParams.get('token');
  const player = room.players.find((p) => p.token === token);
  if (!player) return sendJson(res, 401, { error: 'Phiên chơi không hợp lệ. Hãy vào lại phòng.' });
  markPlayerSeen(room, player);
  const timerResult = processRoomTimers(room);
  if (timerResult.empty) {
    rooms.delete(code);
    return sendJson(res, 404, { error: 'Phòng đã kết thúc.' });
  }
  if (!room.players.some((candidate) => candidate.id === player.id)) {
    return sendJson(res, 401, { error: 'Bạn đã bị loại khỏi phòng do không hoạt động.' });
  }

  if (req.method === 'GET' && action === 'state') return sendJson(res, 200, publicState(room, player.id));
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Phương thức không được hỗ trợ.' });
  const body = await bodyJson(req);
  if (!validateAction(room, player.id, body.actionId)) return sendJson(res, 200, publicState(room, player.id));

  if (action === 'start' || action === 'rematch') startGame(room, player.id);
  else if (action === 'play') playCard(room, player.id, body.cardId, body.color);
  else if (action === 'draw') drawAction(room, player.id);
  else if (action === 'pass') passAfterDraw(room, player.id);
  else if (action === 'challenge') challengeWild4(room, player.id);
  else if (action === 'uno') declareUno(room, player.id);
  else if (action === 'catch-uno') catchUno(room, player.id);
  else if (action === 'kick') {
    const result = kickPlayer(room, player.id, body.playerId);
    if (result.empty) rooms.delete(code);
  }
  else if (action === 'leave') {
    const result = leaveRoom(room, player.id);
    if (result.empty) rooms.delete(code);
    return sendJson(res, 200, { left: true });
  }
  else return sendJson(res, 404, { error: 'Hành động không tồn tại.' });
  return sendJson(res, 200, publicState(room, player.id));
}

function sessionPayload(room, player) {
  return { code: room.code, token: player.token, playerId: player.id, state: publicState(room, player.id) };
}

async function bodyJson(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 20_000) throw Object.assign(new Error('Dữ liệu gửi lên quá lớn.'), { statusCode: 413 });
  }
  if (!data) return {};
  try { return JSON.parse(data); } catch { throw Object.assign(new Error('Dữ liệu JSON không hợp lệ.'), { statusCode: 400 }); }
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const relative = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  const resolved = path.resolve(publicDir, relative);
  const relativeResolved = path.relative(publicDir, resolved);
  if (relativeResolved.startsWith('..') || path.isAbsolute(relativeResolved)) {
    return sendJson(res, 403, { error: 'Bị từ chối.' });
  }
  try {
    const content = await fs.readFile(resolved);
    res.writeHead(200, { 'Content-Type': mimeTypes[path.extname(resolved)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(content);
  } catch {
    const content = await fs.readFile(path.join(publicDir, 'index.html'));
    res.writeHead(200, { 'Content-Type': mimeTypes['.html'], 'Cache-Control': 'no-cache' });
    res.end(content);
  }
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

setInterval(() => {
  for (const [code, room] of rooms) {
    const result = processRoomTimers(room);
    if (result.empty) rooms.delete(code);
  }
}, 2_000).unref();

setInterval(() => {
  const cutoff = Date.now() - 12 * 60 * 60 * 1000;
  for (const [code, room] of rooms) if (room.createdAt < cutoff) rooms.delete(code);
}, 60 * 60 * 1000).unref();

server.listen(PORT, '0.0.0.0', () => console.log(`Game bài UNO đang chạy tại http://localhost:${PORT}`));
