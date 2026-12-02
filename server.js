// 워드 봄 아레나 (WORD BOMB ARENA) - 실시간 서버
// 별명 입장 → 3~5명 랜덤 모둠(같은 친구 겹침 최소) → 3분 폭탄 경기 → 누적 점수 랭킹·아이템 해금
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const TEACHER_PW = process.env.TEACHER_PASSWORD || crypto.randomBytes(24).toString('hex'); // 환경 변수 없으면 교사 로그인 불가
const TOKENS = new Map();
const TOKEN_MS = 12 * 60 * 60 * 1000;
const CLASSES = ['8', '9', '10'];

const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req, res) => res.send('ok'));
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

// ---------------- 기본 상수 ----------------
const W = 15, H = 13;
const TICK = 50;                 // 서버 계산 간격(ms)
const SEND_EVERY = 3;            // 3틱(150ms)마다 화면 상태 전송 → 클라이언트가 부드럽게 보간
const BASE_SPEED = 4.3;          // 칸/초
const FUSE = 2400, FLAME_MS = 550;
const SPAWNS = [[1, 1], [13, 11], [13, 1], [1, 11], [7, 1]];
const DIRS = [null, [0, -1], [1, 0], [0, 1], [-1, 0]]; // 1위 2오른쪽 3아래 4왼쪽
const OPP = [0, 3, 4, 1, 2];
const MAPS = [
  { id: 0, name: '숲속 스펠 미로', box: 0.74 },
  { id: 1, name: '얼음 워드 링크', box: 0.6 },
  { id: 2, name: '화산 문장 광산', box: 0.62 },
  { id: 3, name: '네온 기계 공장', box: 0.6 },
  { id: 4, name: '우주 사전 기지', box: 0.62 },
  { id: 5, name: '왕관 결승 아레나', box: 0.6 }
];
// 누적 점수에 따른 레벨: 레벨이 오를수록 고를 수 있는 아이템 종류·카드 수가 늘어남
const LEVELS = [0, 150, 400, 800, 1300];          // Lv1~Lv5 시작 점수
const CARD_COUNT = [0, 2, 3, 3, 4, 4];            // 레벨별 아이템 카드 수
const ITEMS = {
  speed:  { lv: 1, name: '스피드 부스터', desc: '6초 동안 빨라져요' },
  shield: { lv: 1, name: '방어막', desc: '폭발을 1번 막아요' },
  bomb:   { lv: 1, name: '폭탄 +1', desc: '동시에 놓는 폭탄 +1' },
  fire:   { lv: 2, name: '화력 +1', desc: '폭발이 1칸 더 길어져요' },
  magnet: { lv: 2, name: '별 자석', desc: '10초 동안 주변 별·아이템을 끌어와요' },
  double: { lv: 3, name: '점수 2배', desc: '10초 동안 얻는 점수 2배' },
  ghost:  { lv: 3, name: '유령 모드', desc: '6초 동안 나무 상자를 통과해요' },
  star:   { lv: 3, name: '무적 별', desc: '5초 동안 폭발에 끄떡없어요' },
  ice:    { lv: 4, name: '얼음 폭탄', desc: '다음 폭탄 2개가 친구를 얼려요' },
  portal: { lv: 4, name: '순간 이동', desc: '별·상자가 많은 곳으로 슝!' },
  rain:   { lv: 5, name: '폭탄비', desc: '친구들 근처에 폭탄비를 내려요' },
  gold:   { lv: 5, name: '황금 폭탄', desc: '다음 폭탄이 최대 화력 + 상자 점수 2배' }
};
const ITEM_KEYS = Object.keys(ITEMS);
const MISSIONS = [
  { t: 'box', n: 12, text: '나무 상자 12개 부수기' },
  { t: 'star', n: 4, text: '별 4개 모으기' },
  { t: 'quiz', n: 3, text: '영어 문제 3개 맞히기' },
  { t: 'ko', n: 2, text: '친구 2번 맞히기' },
  { t: 'item', n: 3, text: '아이템 3개 고르기' },
  { t: 'nohit', n: 60, text: '60초 동안 한 번도 안 맞기' }
];
const { checkNick } = require('./nickfilter');

const DEF_SET = {
  units: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  matchSec: 180,          // 한 판 3분
  map: 'random',          // random / rotate / 0~5
  events: 'normal',       // none / low / normal
  bots: true,             // 친구가 부족하고 기다릴 경기가 없으면 로봇 친구로 채움
  showRank: true,         // 학생 화면에 반 랭킹 공개
  quizCap: 8,             // 한 판에 풀 수 있는 영어 문제 수
  gatherSec: 12,          // 배정 전에 다른 경기가 끝나길 기다리는 시간(초)
  maxWaitSec: 60,         // 새 친구를 기다리는 최대 시간(초) - 넘으면 겹쳐도 배정
  banWords: []            // 교사가 반마다 더 넣는 금지어
};

if (process.env.TEST_MATCH_SEC) DEF_SET.matchSec = +process.env.TEST_MATCH_SEC;
// ---------------- 반 상태 ----------------
const C = {};
for (const c of CLASSES) C[c] = { open: false, set: JSON.parse(JSON.stringify(DEF_SET)), st: new Map(), rooms: new Map(), rot: 0 };
let roomSeq = 1, botSeq = 1;
const now = () => Date.now();
const rnd = n => Math.floor(Math.random() * n);
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const levelOf = total => { let l = 1; for (let i = 0; i < LEVELS.length; i++) if (total >= LEVELS[i]) l = i + 1; return l; };
const nextLevelAt = total => { const l = levelOf(total); return l >= LEVELS.length ? null : LEVELS[l]; };
const unlockedAt = lv => ITEM_KEYS.filter(k => ITEMS[k].lv <= lv);

function newStudent(nick, key, ch) {
  return { nick, key, ch, sid: null, connected: false, status: 'lobby', waitSince: 0, room: null,
    lastRoom: null, met: new Map(), total: 0, games: 0, wins: 0, qok: 0, qn: 0, boxes: 0, kos: 0, best: 0, joinedAt: now() };
}

// ---------------- 랭킹 ----------------
function rankings(c) {
  const arr = [...C[c].st.values()].map(s => ({ nick: s.nick, ch: s.ch, total: s.total, games: s.games, wins: s.wins, best: s.best,
    acc: s.qn ? Math.round(s.qok / s.qn * 100) : 0, qok: s.qok, qn: s.qn, lv: levelOf(s.total), connected: s.connected, status: s.status }))
    .sort((a, b) => b.total - a.total || b.wins - a.wins || b.acc - a.acc || a.nick.localeCompare(b.nick));
  let prev = null;
  arr.forEach((x, i) => { x.rank = (prev && prev.total === x.total && prev.wins === x.wins) ? prev.rank : i + 1; prev = x; });
  return arr;
}
function studentPublic(s) {
  return { nick: s.nick, ch: s.ch, status: s.status, connected: s.connected, waitSince: s.waitSince, room: s.room,
    total: s.total, games: s.games, wins: s.wins, best: s.best, qok: s.qok, qn: s.qn, boxes: s.boxes, kos: s.kos,
    lv: levelOf(s.total), next: nextLevelAt(s.total), lvFloor: LEVELS[levelOf(s.total) - 1], unlocked: unlockedAt(levelOf(s.total)),
    met: [...s.met.entries()] };
}

const pushTimers = {};
function pushClass(c) {
  if (pushTimers[c]) return;
  pushTimers[c] = setTimeout(() => {
    pushTimers[c] = null;
    const K = C[c]; const rk = rankings(c);
    const studs = [...K.st.values()];
    io.to('tv:' + c).emit('cls', { cls: c, open: K.open, set: K.set, serverNow: now(),
      students: studs.sort((a, b) => a.joinedAt - b.joinedAt).map(s => Object.assign(studentPublic(s), { bad: !checkNick(s.nick, K.set.banWords).ok })),
      rooms: [...K.rooms.values()].map(r => ({ id: r.id, map: r.map, phase: r.phase, endsAt: r.endsAt, names: r.players.map(p => p.name), bots: r.players.filter(p => p.bot).length })),
      rankings: rk });
    const waiting = studs.filter(s => s.status === 'waiting' && s.connected);
    io.to('cls:' + c).emit('lobby', { open: K.open, showRank: K.set.showRank, units: K.set.units, matchSec: K.set.matchSec, serverNow: now(),
      rankings: K.set.showRank ? rk.slice(0, 10).map(x => ({ rank: x.rank, nick: x.nick, ch: x.ch, total: x.total, lv: x.lv, wins: x.wins })) : [],
      ranksAll: rk.map(x => ({ nick: x.nick, rank: x.rank })),
      waiting: waiting.map(s => ({ nick: s.nick, ch: s.ch, since: s.waitSince })),
      playing: [...K.rooms.values()].filter(r => r.phase === 'play' || r.phase === 'count').length,
      matchHint: K.matchHint || '' });
  }, 200);
}
function emitMe(c, s) { if (s.sid) io.to(s.sid).emit('me', studentPublic(s)); }

// ---------------- 모둠 배정 ----------------
// 비용: 예전에 같이 했던 횟수가 많을수록 크게, 바로 앞 경기 친구가 3명 이상 모이면 매우 크게
function groupCost(g) {
  let cost = 0; const last = new Map();
  for (let i = 0; i < g.length; i++) {
    const a = g[i];
    if (a.lastRoom) last.set(a.lastRoom, (last.get(a.lastRoom) || 0) + 1);
    for (let j = i + 1; j < g.length; j++) { const m = a.met.get(g[j].nick) || 0; cost += m * m * 10 + m * 5; }
  }
  let hard = 0;
  for (const v of last.values()) if (v > 2) hard += (v - 2);
  return { cost: cost + hard * 1000, hard };
}
function groupSizes(n, min, max) {
  // 4명 모둠을 기본으로, 3~5명 범위에서 나눔
  let best = null;
  for (let k = Math.ceil(n / max); k <= Math.floor(n / min); k++) {
    const base = Math.floor(n / k), extra = n % k;
    const sizes = []; for (let i = 0; i < k; i++) sizes.push(base + (i < extra ? 1 : 0));
    const score = sizes.reduce((s, x) => s + Math.abs(x - 4), 0);
    if (!best || score < best.score) best = { sizes, score };
  }
  return best ? best.sizes : null;
}
function bestPartition(pool) {
  const sizes = groupSizes(pool.length, 3, 5); if (!sizes) return null;
  let best = null;
  for (let t = 0; t < 600; t++) {
    const arr = shuffle(pool.slice()); const groups = []; let i = 0;
    for (const sz of sizes) { groups.push(arr.slice(i, i + sz)); i += sz; }
    let cost = 0, hard = 0;
    for (const g of groups) { const r = groupCost(g); cost += r.cost; hard += r.hard; }
    if (!best || cost < best.cost) best = { groups, cost, hard };
    if (best.cost === 0) break;
  }
  return best;
}
function matchmake(c) {
  const K = C[c]; if (!K.open) { K.matchHint = ''; return; }
  const t = now();
  const pool = [...K.st.values()].filter(s => s.status === 'waiting' && s.connected);
  const ready = pool.filter(s => t - s.waitSince >= 3000);   // 막 나온 친구도 3초는 기다려 같이 섞이게
  // 결과 화면을 보는 중인 경기도 곧 친구들이 돌아오므로 '기다릴 경기'로 셈
  const live = [...K.rooms.values()].filter(r => r.phase === 'count' || r.phase === 'play' || r.phase === 'result').length;
  if (!ready.length) { K.matchHint = ''; return; }
  const oldest = Math.max(...ready.map(s => t - s.waitSince));
  if (ready.length < 3) {
    // 친구가 부족함: 다른 경기가 진행 중이면 끝날 때까지 기다림, 아무 경기도 없으면 로봇 친구로 채움
    if (live > 0) {
      let back = Infinity;
      for (const r of K.rooms.values()) back = Math.min(back, r.phase === 'result' ? r.resultAt : r.endsAt + 11000);
      K.matchHint = `다른 경기가 끝나면 새 팀을 만들어요 (약 ${Math.max(1, Math.ceil((back - t) / 1000))}초)`; return;
    }
    if (pool.length >= 3) { K.matchHint = '친구들을 모으는 중'; return; }
    if (K.set.bots && oldest >= 15000) { createRoom(c, ready, 3 - ready.length); K.matchHint = ''; return; }
    K.matchHint = ready.length === 1 ? '함께할 친구를 기다리는 중' : '한 명만 더 오면 시작해요';
    return;
  }
  // 다른 경기가 곧 끝날 수 있으면 잠깐 모아서 섞기
  if (live > 0 && oldest < K.set.gatherSec * 1000) { K.matchHint = '새 친구들과 섞는 중'; return; }
  // 방금 경기를 마치고 돌아온 친구가 있으면(3초 안) 그 친구들까지 함께 섞음
  if (pool.length > ready.length) { K.matchHint = '친구들을 모으는 중'; return; }
  const part = bestPartition(ready);
  if (!part) return;
  // 바로 앞 경기 친구가 3명 이상 겹치면, 다른 경기가 끝날 때까지 기다림 (최대 maxWaitSec)
  // 바로 앞 경기 친구가 3명 이상 모이면, 진행 중인 다른 경기가 끝나 새 친구들이 나올 때까지 기다림
  // (안전장치: 한 판 시간 + 40초를 넘게 기다리면 그냥 배정)
  if (part.hard > 0 && live > 0 && oldest < (K.set.matchSec + 40) * 1000) {
    let back = Infinity;
    for (const r of K.rooms.values()) back = Math.min(back, r.phase === 'result' ? r.resultAt : r.endsAt + 11000);
    const sec = Math.max(1, Math.ceil((back - t) / 1000));
    K.matchHint = `새 친구들이 경기를 마치면 섞어서 팀을 만들어요 (약 ${sec}초)`; return;
  }
  for (const g of part.groups) createRoom(c, g, 0);
  K.matchHint = '';
}

// ---------------- 맵 만들기 ----------------
function buildMap(mapId, nPlayers) {
  const tiles = new Array(W * H).fill(0);   // 0 바닥, 1 벽, 2 나무 상자
  const terr = new Array(W * H).fill('');   // ice / vent / cvR / cvL / pA / pB / crown
  const idx = (x, y) => y * W + x;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x === 0 || y === 0 || x === W - 1 || y === H - 1 || (x % 2 === 0 && y % 2 === 0)) tiles[idx(x, y)] = 1;
  }
  const safe = new Set();
  SPAWNS.slice(0, Math.max(nPlayers, 4)).forEach(([sx, sy]) => {
    [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [0, 2], [0, -2]].forEach(([dx, dy]) => safe.add(idx(sx + dx, sy + dy)));
  });
  // 지형
  if (mapId === 1) { // 얼음: 가운데 띠 모양 얼음 바닥
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      if (tiles[idx(x, y)] === 1) continue;
      if ((y >= 4 && y <= 8 && x >= 3 && x <= 11) || ((x === 3 || x === 11) && y >= 2 && y <= 10)) terr[idx(x, y)] = 'ice';
    }
  }
  if (mapId === 2) { [[5, 3], [9, 3], [3, 6], [11, 6], [5, 9], [9, 9], [7, 6]].forEach(([x, y]) => { if (tiles[idx(x, y)] !== 1) terr[idx(x, y)] = 'vent'; }); }
  if (mapId === 3) {
    for (let x = 2; x <= 12; x++) { if (tiles[idx(x, 3)] !== 1) terr[idx(x, 3)] = 'cvR'; if (tiles[idx(x, 9)] !== 1) terr[idx(x, 9)] = 'cvL'; }
    for (let y = 4; y <= 8; y++) { if (tiles[idx(7, y)] !== 1) terr[idx(7, y)] = y < 6 ? 'cvD' : (y > 6 ? 'cvU' : ''); }
  }
  if (mapId === 4) { terr[idx(3, 5)] = 'pA'; terr[idx(11, 7)] = 'pA'; terr[idx(11, 5)] = 'pB'; terr[idx(3, 7)] = 'pB'; }
  if (mapId === 5) { for (let y = 5; y <= 7; y++) for (let x = 6; x <= 8; x++) if (tiles[idx(x, y)] !== 1) terr[idx(x, y)] = 'crown'; }
  const density = MAPS[mapId].box;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = idx(x, y);
    if (tiles[i] !== 0 || safe.has(i)) continue;
    if (terr[i] === 'vent' || terr[i] === 'pA' || terr[i] === 'pB' || terr[i] === 'crown') continue;
    if (terr[i].startsWith('cv') && Math.random() < 0.7) continue;
    if (Math.random() < density) tiles[i] = 2;
  }
  // 왕관 맵: 가운데로 가는 길을 조금 열어 둠
  if (mapId === 5) { for (let x = 1; x < W - 1; x++) if (tiles[idx(x, 6)] === 2 && Math.random() < 0.5) tiles[idx(x, 6)] = 0; }
  return { tiles, terr };
}

// ---------------- 경기 만들기 ----------------
function pickMap(K) {
  const m = K.set.map;
  if (m === 'rotate') { const v = K.rot % MAPS.length; K.rot++; return v; }
  if (m === 'random' || m === undefined) return rnd(MAPS.length);
  const n = parseInt(m, 10); return (n >= 0 && n < MAPS.length) ? n : rnd(MAPS.length);
}
function makePlayer(i, base) {
  const [sx, sy] = SPAWNS[i];
  const ms = MISSIONS[rnd(MISSIONS.length)];
  return Object.assign({ idx: i, x: sx, y: sy, fx: sx, fy: sy, tx: sx, ty: sy, moving: false, dir: 3, input: 0, slide: 0,
    spawn: [sx, sy], bombsMax: 1, range: 2, score: 0, st: { box: 0, star: 0, ko: 0, hit: 0, qok: 0, qn: 0, items: 0 },
    invUntil: now() + 2000, stunUntil: 0, shield: 0, shieldUntil: 0, speedUntil: 0, ghostUntil: 0, magnetUntil: 0, doubleUntil: 0,
    starUntil: 0, iceBombs: 0, gold: false, quiz: null, quizCd: 0, emote: null, lastHit: now(), mission: { t: ms.t, n: ms.n, text: ms.text, v: 0, done: false },
    cvAt: 0, portalCd: 0, freezeUntil: 0, lastEmote: 0 }, base);
}
function createRoom(c, group, botCount) {
  const K = C[c];
  const mapId = pickMap(K);
  const n = group.length + botCount;
  const { tiles, terr } = buildMap(mapId, n);
  const order = shuffle(group.slice());
  const r = { id: 'R' + (roomSeq++), cls: c, map: mapId, tiles, terr, tv: 1, bombs: [], flames: [], items: [], warns: [], falling: [],
    players: [], phase: 'count', startAt: now() + 4000, endsAt: now() + 4000 + K.set.matchSec * 1000, set: JSON.parse(JSON.stringify(K.set)),
    feed: [], events: [], banner: null, tick: 0, nextQ: 0, nextEvent: 0, ventAt: 0, ventState: 0, crownHolder: null, fever: false,
    evPlan: [], resultAt: 0, result: null };
  order.forEach((s, i) => {
    r.players.push(makePlayer(i, { id: s.nick, name: s.nick, ch: s.ch, bot: false, lvBase: s.total }));
  });
  for (let b = 0; b < botCount; b++) {
    const i = r.players.length;
    r.players.push(makePlayer(i, { id: 'bot' + (botSeq++), name: '로봇 친구 ' + (b + 1), ch: rnd(6), bot: true, lvBase: 300, brain: { next: 0, path: null } }));
  }
  // 이벤트 계획
  const dur = r.set.matchSec * 1000;
  if (r.set.events === 'low') r.evPlan = [r.startAt + dur * 0.5];
  else if (r.set.events === 'normal') { const k = Math.max(2, Math.round(dur / 50000)); for (let i = 1; i <= k; i++) r.evPlan.push(r.startAt + dur * i / (k + 1)); }
  r.nextQ = r.startAt + 2000;
  r.ventAt = r.startAt + 9000;
  K.rooms.set(r.id, r);
  order.forEach(s => {
    s.status = 'playing'; s.room = r.id;
    const sock = s.sid && io.sockets.sockets.get(s.sid);
    if (sock) sock.join('room:' + r.id);
    emitMe(c, s);
  });
  io.to('room:' + r.id).emit('match', matchStatic(r));
  pushClass(c);
}
function matchStatic(r) {
  return { id: r.id, map: r.map, mapName: MAPS[r.map].name, W, H, terr: r.terr, startAt: r.startAt, endsAt: r.endsAt, units: r.set.units, quizCap: r.set.quizCap,
    players: r.players.map(p => ({ id: p.id, name: p.name, ch: p.ch, bot: p.bot, idx: p.idx, mission: p.mission.text })), serverNow: now() };
}

// ---------------- 경기 판정 도우미 ----------------
const I = (x, y) => y * W + x;
const inb = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
function bombAt(r, x, y) { return r.bombs.find(b => b.x === x && b.y === y); }
function cellsOf(p) { const a = [[p.fx, p.fy]]; if (p.moving && (p.tx !== p.fx || p.ty !== p.fy)) a.push([p.tx, p.ty]); return a; }
function curCell(p) { return [Math.round(p.x), Math.round(p.y)]; }
function passable(r, x, y, p) {
  if (!inb(x, y)) return false;
  const t = r.tiles[I(x, y)];
  if (t === 1) return false;
  if (t === 2 && !(p && p.ghostUntil > now())) return false;
  const b = bombAt(r, x, y);
  if (b && !(p && b.passers.has(p.id))) return false;
  return true;
}
function addScore(r, p, v, why) {
  if (v > 0) { if (p.doubleUntil > now()) v *= 2; if (r.fever) v = Math.round(v * 1.5); }
  p.score = Math.max(0, p.score + v);
  if (why) r.events.push({ k: 'pt', id: p.id, v, x: p.x, y: p.y });
  return v;
}
function bumpMission(r, p, t, inc) {
  const m = p.mission; if (m.done || m.t !== t) return;
  m.v = (t === 'nohit') ? inc : m.v + (inc || 1);
  if (m.v >= m.n) { m.done = true; addScore(r, p, 50, true); r.events.push({ k: 'mission', id: p.id }); feed(r, `🎯 ${p.name} 미션 성공! +50`); }
}
function feed(r, text) { r.feed.push({ t: now(), text }); if (r.feed.length > 6) r.feed.shift(); }
function freeTiles(r, cond) {
  const out = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    if (r.tiles[I(x, y)] !== 0) continue;
    if (bombAt(r, x, y) || r.items.some(it => it.x === x && it.y === y)) continue;
    if (cond && !cond(x, y)) continue;
    out.push([x, y]);
  }
  return out;
}
function nearPlayer(r, x, y, d) { return r.players.some(p => Math.abs(Math.round(p.x) - x) + Math.abs(Math.round(p.y) - y) < d); }

// ---------------- 움직임 ----------------
function speedOf(p) { return BASE_SPEED * (p.speedUntil > now() ? 1.5 : 1); }
function tryStart(r, p, dir, forced) {
  if (!dir) return false;
  const [dx, dy] = DIRS[dir];
  p.dir = dir;
  const nx = p.fx + dx, ny = p.fy + dy;
  if (!passable(r, nx, ny, p)) return false;
  p.tx = nx; p.ty = ny; p.moving = true; p.slide = forced ? dir : 0;
  return true;
}
function arrive(r, p) {
  p.fx = p.tx; p.fy = p.ty; p.x = p.fx; p.y = p.fy; p.moving = false;
  // 폭탄을 떠나면 통과 권한 해제
  for (const b of r.bombs) if (b.passers.has(p.id) && !(b.x === p.fx && b.y === p.fy)) b.passers.delete(p.id);
  onTile(r, p);
}
function movePlayer(r, p, dt) {
  const t = now();
  if (p.stunUntil > t || p.quiz || p.freezeUntil > t) { return; }
  let budget = speedOf(p) * dt / 1000;
  let guard = 0;
  while (budget > 1e-6 && guard++ < 4) {
    if (!p.moving) {
      // 얼음 위에서는 미끄러져 같은 방향으로 계속 감
      const onIce = r.terr[I(p.fx, p.fy)] === 'ice';
      let started = false;
      if (onIce && p.slide) started = tryStart(r, p, p.slide, true);
      if (!started) { p.slide = 0; started = tryStart(r, p, p.input, false); }
      if (!started) break;
    } else if (p.input && p.input === OPP[p.dir] && !p.slide) {
      // 반대 방향으로 즉시 돌아서기
      const ox = p.fx, oy = p.fy; p.fx = p.tx; p.fy = p.ty; p.tx = ox; p.ty = oy; p.dir = p.input;
    }
    const dx = p.tx - p.x, dy = p.ty - p.y; const dist = Math.abs(dx) + Math.abs(dy);
    if (dist <= budget) {
      budget -= dist; arrive(r, p);
      if (p.quiz) break;
      p.slide = r.terr[I(p.fx, p.fy)] === 'ice' ? p.dir : 0;
      if (!p.input && !p.slide) break;
    } else { p.x += Math.sign(dx) * budget; p.y += Math.sign(dy) * budget; budget = 0; }
  }
}
function onTile(r, p) {
  const t = now();
  const ix = I(p.fx, p.fy);
  // 아이템 줍기
  const k = r.items.findIndex(it => it.x === p.fx && it.y === p.fy);
  if (k >= 0) {
    const it = r.items[k];
    if (it.t === 'q') {
      if (p.st.qn >= r.set.quizCap) { r.items.splice(k, 1); addScore(r, p, 30, true); p.st.star++; bumpMission(r, p, 'star'); }
      else if (!p.quiz && p.quizCd <= t) { r.items.splice(k, 1); startQuiz(r, p, it.gold); }
    } else { r.items.splice(k, 1); pickup(r, p, it.t); }
  }
  // 순간이동문
  const tr = r.terr[ix];
  if ((tr === 'pA' || tr === 'pB') && p.portalCd <= t) {
    for (let i = 0; i < r.terr.length; i++) if (r.terr[i] === tr && i !== ix) {
      const nx = i % W, ny = Math.floor(i / W);
      p.x = p.fx = p.tx = nx; p.y = p.fy = p.ty = ny; p.moving = false; p.portalCd = t + 1200; p.slide = 0;
      r.events.push({ k: 'portal', x: nx, y: ny }); break;
    }
  }
}
function pickup(r, p, type) {
  if (type === 'star') { addScore(r, p, 30, true); p.st.star++; bumpMission(r, p, 'star'); r.events.push({ k: 'star', id: p.id }); }
  else if (type === 'bomb') { p.bombsMax = Math.min(5, p.bombsMax + 1); r.events.push({ k: 'up', id: p.id, t: 'bomb' }); }
  else if (type === 'fire') { p.range = Math.min(6, p.range + 1); r.events.push({ k: 'up', id: p.id, t: 'fire' }); }
}

// ---------------- 폭탄 ----------------
function placeBomb(r, p, opt) {
  const t = now();
  if (r.phase !== 'play') return;
  if (p.stunUntil > t || p.quiz || p.freezeUntil > t) return;
  const [cx, cy] = curCell(p);
  if (r.tiles[I(cx, cy)] !== 0 || bombAt(r, cx, cy)) return;
  if (r.bombs.filter(b => b.owner === p.id).length >= p.bombsMax) return;
  const b = { x: cx, y: cy, at: t + FUSE, owner: p.id, range: p.range, ice: false, gold: false, passers: new Set() };
  if (p.gold) { b.gold = true; b.range = 6; p.gold = false; }
  else if (p.iceBombs > 0) { b.ice = true; p.iceBombs--; }
  for (const q of r.players) if (cellsOf(q).some(([x, y]) => x === cx && y === cy)) b.passers.add(q.id);
  r.bombs.push(b);
}
function explode(r, b) {
  const t = now();
  r.bombs = r.bombs.filter(x => x !== b);
  const cells = [[b.x, b.y]];
  for (let d = 1; d <= 4; d++) {
    const [dx, dy] = DIRS[d];
    for (let k = 1; k <= b.range; k++) {
      const x = b.x + dx * k, y = b.y + dy * k;
      if (!inb(x, y)) break;
      const tt = r.tiles[I(x, y)];
      if (tt === 1) break;
      cells.push([x, y]);
      if (tt === 2) { breakBox(r, x, y, b.owner, b.gold); break; }
      const ob = bombAt(r, x, y); if (ob) { ob.at = Math.min(ob.at, t + 60); break; }
    }
  }
  for (const [x, y] of cells) r.flames.push({ x, y, until: t + FLAME_MS, owner: b.owner, ice: b.ice });
  r.events.push({ k: 'boom', x: b.x, y: b.y, ice: b.ice, gold: b.gold });
}
function breakBox(r, x, y, ownerId, gold) {
  r.tiles[I(x, y)] = 0; r.tv++;
  const owner = r.players.find(p => p.id === ownerId);
  if (owner) { addScore(r, owner, gold ? 20 : 10, true); owner.st.box++; bumpMission(r, owner, 'box'); }
  const dropQ = r.map === 0 ? 0.2 : 0.17, dropS = r.map === 0 ? 0.18 : 0.13;
  const v = Math.random();
  let type = null;
  if (v < dropQ) type = 'q'; else if (v < dropQ + dropS) type = 'star'; else if (v < dropQ + dropS + 0.07) type = 'bomb'; else if (v < dropQ + dropS + 0.13) type = 'fire';
  if (type) r.items.push({ x, y, t: type, at: now() + 200 });
  r.events.push({ k: 'box', x, y });
}
function hitPlayer(r, p, flame) {
  const t = now();
  if (p.invUntil > t || p.starUntil > t || p.quiz) return;
  const owner = r.players.find(q => q.id === flame.owner);
  if (p.shield > 0 && p.shieldUntil > t) { p.shield = 0; p.invUntil = t + 1000; r.events.push({ k: 'block', id: p.id }); return; }
  if (flame.ice && owner && owner !== p) {
    p.freezeUntil = t + 2000; p.invUntil = t + 3200; r.events.push({ k: 'freeze', id: p.id });
    addScore(r, owner, 10, true); owner.st.ko++; bumpMission(r, owner, 'ko'); feed(r, `❄ ${owner.name} → ${p.name} 꽁꽁!`);
    return;
  }
  addScore(r, p, -10, true); p.st.hit++; p.lastHit = t;
  if (p.mission.t === 'nohit' && !p.mission.done) p.mission.v = 0;
  p.stunUntil = t + 1100; p.invUntil = t + 3300;
  r.events.push({ k: 'hit', id: p.id, x: p.x, y: p.y });
  if (owner && owner !== p) { addScore(r, owner, 20, true); owner.st.ko++; bumpMission(r, owner, 'ko'); feed(r, `💥 ${owner.name} → ${p.name}`); }
  else feed(r, `😵 ${p.name} 앗, 내 폭탄!`);
  p.respawnAt = t + 1100;
}
function respawn(r, p) {
  // 안전한 출발 지점 찾기 (자기 자리 → 다른 출발 지점)
  const danger = dangerSet(r);
  const cands = [p.spawn, ...SPAWNS].filter(([x, y]) => r.tiles[I(x, y)] === 0 && !bombAt(r, x, y) && !danger.has(I(x, y)));
  let [x, y] = cands[0] || p.spawn;
  if (r.tiles[I(x, y)] !== 0) { const f = freeTiles(r); if (f.length) [x, y] = f[rnd(f.length)]; }
  p.x = p.fx = p.tx = x; p.y = p.fy = p.ty = y; p.moving = false; p.slide = 0; p.respawnAt = 0;
  r.events.push({ k: 'respawn', id: p.id, x, y });
}
function dangerSet(r) {
  const s = new Set();
  for (const f of r.flames) s.add(I(f.x, f.y));
  for (const w of r.warns) s.add(I(w.x, w.y));
  for (const b of r.bombs) {
    s.add(I(b.x, b.y));
    for (let d = 1; d <= 4; d++) { const [dx, dy] = DIRS[d]; for (let k = 1; k <= b.range; k++) { const x = b.x + dx * k, y = b.y + dy * k; if (!inb(x, y) || r.tiles[I(x, y)] === 1) break; s.add(I(x, y)); if (r.tiles[I(x, y)] === 2) break; } }
  }
  return s;
}

// ---------------- 영어 문제 · 아이템 ----------------
function startQuiz(r, p, gold) {
  const t = now();
  p.quiz = { stage: 'q', until: t + 15000, gold: !!gold }; p.moving = false; p.x = p.fx; p.y = p.fy; p.input = 0;
  if (p.bot) { p.quiz.botAt = t + 2500 + rnd(3000); return; }
  const s = C[r.cls].st.get(p.id);
  if (s && s.sid) io.to(s.sid).emit('quiz', { sec: 15, units: r.set.units, gold: !!gold, n: p.st.qn + 1, cap: r.set.quizCap });
}
function quizAnswer(r, p, ok) {
  if (!p.quiz || p.quiz.stage !== 'q') return;
  const t = now();
  p.st.qn++;
  if (ok) {
    p.st.qok++; addScore(r, p, p.quiz.gold ? 40 : 20, true); bumpMission(r, p, 'quiz');
    const lv = levelOf((p.lvBase || 0) + p.score);
    const pool = shuffle(unlockedAt(lv).slice());
    // 새로 열린 아이템이 카드에 잘 나오도록 앞쪽에 섞기
    pool.sort((a, b) => (ITEMS[b].lv === lv ? 1 : 0) - (ITEMS[a].lv === lv ? 1 : 0) || Math.random() - 0.5);
    const n = Math.min(CARD_COUNT[lv] + (p.quiz.gold ? 1 : 0), pool.length);
    const choices = shuffle(pool.slice(0, n));
    p.quiz = { stage: 'pick', until: t + 9000, choices, gold: p.quiz.gold };
    if (p.bot) { p.quiz.botAt = t + 1200; return; }
    const s = C[r.cls].st.get(p.id);
    if (s && s.sid) io.to(s.sid).emit('choices', { lv, choices: choices.map(k => ({ k, name: ITEMS[k].name, desc: ITEMS[k].desc, lv: ITEMS[k].lv })), sec: 9 });
  } else {
    p.quiz = null; p.quizCd = t + 2500; p.invUntil = Math.max(p.invUntil, t + 1500);
    r.events.push({ k: 'wrong', id: p.id });
  }
}
function pickItem(r, p, i) {
  if (!p.quiz || p.quiz.stage !== 'pick') return;
  const k = p.quiz.choices[i] || p.quiz.choices[0];
  p.quiz = null; p.quizCd = now() + 2500; p.invUntil = Math.max(p.invUntil, now() + 1500);
  applyItem(r, p, k);
  p.st.items++; bumpMission(r, p, 'item');
}
function applyItem(r, p, k) {
  const t = now();
  r.events.push({ k: 'item', id: p.id, item: k });
  switch (k) {
    case 'speed': p.speedUntil = t + 6000; break;
    case 'shield': p.shield = 1; p.shieldUntil = t + 12000; break;
    case 'bomb': p.bombsMax = Math.min(5, p.bombsMax + 1); break;
    case 'fire': p.range = Math.min(6, p.range + 1); break;
    case 'magnet': p.magnetUntil = t + 10000; break;
    case 'double': p.doubleUntil = t + 10000; break;
    case 'ghost': p.ghostUntil = t + 6000; break;
    case 'star': p.starUntil = t + 5000; break;
    case 'ice': p.iceBombs = 2; break;
    case 'gold': p.gold = true; break;
    case 'portal': {
      const cands = freeTiles(r, (x, y) => !nearPlayer(r, x, y, 3));
      let best = null, bs = -1;
      for (const [x, y] of cands) {
        let s = 0;
        for (const it of r.items) { const d = Math.abs(it.x - x) + Math.abs(it.y - y); if (d <= 3) s += it.t === 'q' ? 4 : 3; }
        for (let d = 1; d <= 4; d++) { const [dx, dy] = DIRS[d]; if (inb(x + dx, y + dy) && r.tiles[I(x + dx, y + dy)] === 2) s += 1; }
        s += Math.random();
        if (s > bs) { bs = s; best = [x, y]; }
      }
      if (best) { p.x = p.fx = p.tx = best[0]; p.y = p.fy = p.ty = best[1]; p.moving = false; p.invUntil = Math.max(p.invUntil, t + 1500); r.events.push({ k: 'portal', x: best[0], y: best[1] }); }
      break;
    }
    case 'rain': {
      const foes = r.players.filter(q => q !== p);
      let cnt = 0;
      for (const q of shuffle(foes.slice())) {
        for (let k2 = 0; k2 < 2; k2++) {
          const [cx, cy] = curCell(q);
          const cands = freeTiles(r, (x, y) => Math.abs(x - cx) + Math.abs(y - cy) <= 2);
          if (cands.length) { const [x, y] = cands[rnd(cands.length)]; r.warns.push({ x, y, at: t + 2000, owner: p.id, range: 1 }); cnt++; }
        }
      }
      feed(r, `☄ ${p.name}의 폭탄비!`);
      break;
    }
  }
}

// ---------------- 이벤트 ----------------
const EVENT_TYPES = ['rain', 'stars', 'quiz', 'ice'];
const EVENT_NAMES = { rain: '랜덤 폭탄비', stars: '별 소나기', quiz: '퀴즈 타임', ice: '얼음 바닥' };
function startEvent(r, type) {
  const t = now();
  type = type || EVENT_TYPES[rnd(EVENT_TYPES.length)];
  r.banner = { type, name: EVENT_NAMES[type], at: t, until: t + 2600, warn: true };
  r.pendingEvent = { type, at: t + 2000 };
}
function fireEvent(r, type) {
  const t = now();
  if (type === 'rain') {
    const cands = shuffle(freeTiles(r));
    // 안전 구간 확보: 한 번에 8칸만, 서로 붙지 않게
    const picked = [];
    for (const c of cands) { if (picked.length >= 8) break; if (picked.some(([x, y]) => Math.abs(x - c[0]) + Math.abs(y - c[1]) < 3)) continue; picked.push(c); }
    for (const [x, y] of picked) r.warns.push({ x, y, at: t + 2000, owner: null, range: 1 });
  } else if (type === 'stars') {
    const cands = shuffle(freeTiles(r)).slice(0, 7);
    for (const [x, y] of cands) r.items.push({ x, y, t: 'star', at: t });
  } else if (type === 'quiz') {
    const cands = shuffle(freeTiles(r, (x, y) => !nearPlayer(r, x, y, 2))).slice(0, r.players.length);
    for (const [x, y] of cands) r.items.push({ x, y, t: 'q', gold: true, at: t });
  } else if (type === 'ice') {
    r.iceBackup = r.terr.slice();
    const cands = shuffle(freeTiles(r, (x, y) => r.terr[I(x, y)] === '')).slice(0, 22);
    for (const [x, y] of cands) r.terr[I(x, y)] = 'ice';
    r.iceUntil = t + 15000; r.terrChanged = true;
  }
  r.banner = { type, name: EVENT_NAMES[type], at: t, until: t + 1800, warn: false };
}

// ---------------- 로봇 친구 ----------------
function bfs(r, sx, sy, p, goal, avoid) {
  const prev = new Map(); const q = [[sx, sy]]; prev.set(I(sx, sy), null);
  while (q.length) {
    const [x, y] = q.shift();
    if (goal(x, y) && !(x === sx && y === sy && !goal.allowStart)) {
      const path = []; let k = I(x, y);
      while (k !== null && k !== I(sx, sy)) { path.unshift(k); k = prev.get(k); }
      return path;
    }
    for (let d = 1; d <= 4; d++) {
      const [dx, dy] = DIRS[d]; const nx = x + dx, ny = y + dy; const k = I(nx, ny);
      if (prev.has(k) || !passable(r, nx, ny, p)) continue;
      if (avoid && avoid.has(k)) continue;
      prev.set(k, I(x, y)); q.push([nx, ny]);
    }
  }
  return null;
}
function dirTo(fx, fy, k) { const x = k % W, y = Math.floor(k / W); if (x > fx) return 2; if (x < fx) return 4; if (y > fy) return 3; if (y < fy) return 1; return 0; }
function botThink(r, p) {
  const t = now();
  if (p.quiz) {
    if (p.quiz.botAt && t >= p.quiz.botAt) {
      if (p.quiz.stage === 'q') quizAnswer(r, p, Math.random() < 0.7);
      else if (p.quiz.stage === 'pick') pickItem(r, p, rnd(p.quiz.choices.length));
    }
    return;
  }
  if (p.moving || p.stunUntil > t || p.freezeUntil > t) return;
  const danger = dangerSet(r);
  const here = I(p.fx, p.fy);
  if (danger.has(here)) {
    const path = bfs(r, p.fx, p.fy, p, (x, y) => !danger.has(I(x, y)));
    p.input = path && path.length ? dirTo(p.fx, p.fy, path[0]) : 0; return;
  }
  if (t < p.brain.next) { p.input = 0; return; }
  // 폭탄 놓을 만한 자리인지 (옆에 상자나 친구) → 도망갈 길이 있으면 설치
  const myBombs = r.bombs.filter(b => b.owner === p.id).length;
  let worth = false;
  for (let d = 1; d <= 4; d++) {
    const [dx, dy] = DIRS[d];
    for (let k = 1; k <= p.range; k++) {
      const x = p.fx + dx * k, y = p.fy + dy * k; if (!inb(x, y)) break; const tt = r.tiles[I(x, y)];
      if (tt === 1) break; if (tt === 2) { if (k === 1) worth = true; break; }
      if (r.players.some(q => q !== p && Math.round(q.x) === x && Math.round(q.y) === y) && Math.random() < 0.35) worth = true;
    }
  }
  if (worth && myBombs < p.bombsMax && r.phase === 'play') {
    // 가상으로 폭탄을 놓았을 때 피할 곳이 있는지 확인
    const fake = new Set(danger); fake.add(here);
    for (let d = 1; d <= 4; d++) { const [dx, dy] = DIRS[d]; for (let k = 1; k <= p.range; k++) { const x = p.fx + dx * k, y = p.fy + dy * k; if (!inb(x, y) || r.tiles[I(x, y)] === 1) break; fake.add(I(x, y)); if (r.tiles[I(x, y)] === 2) break; } }
    const esc = bfs(r, p.fx, p.fy, p, (x, y) => !fake.has(I(x, y)));
    if (esc && esc.length <= 4) { placeBomb(r, p); p.input = dirTo(p.fx, p.fy, esc[0]); p.brain.next = t + 300; return; }
  }
  // 아이템 → 상자 옆 순서로 찾아가기
  const goalItem = (x, y) => r.items.some(it => it.x === x && it.y === y && (it.t !== 'q' || (!p.quiz && p.quizCd <= t && p.st.qn < r.set.quizCap)));
  let path = bfs(r, p.fx, p.fy, p, goalItem, danger);
  if (!path || path.length > 8) {
    const nearBox = (x, y) => { for (let d = 1; d <= 4; d++) { const [dx, dy] = DIRS[d]; if (inb(x + dx, y + dy) && r.tiles[I(x + dx, y + dy)] === 2) return true; } return false; };
    nearBox.allowStart = false;
    path = bfs(r, p.fx, p.fy, p, nearBox, danger) || path;
  }
  if (path && path.length) p.input = dirTo(p.fx, p.fy, path[0]);
  else { const d = 1 + rnd(4); const [dx, dy] = DIRS[d]; p.input = (passable(r, p.fx + dx, p.fy + dy, p) && !danger.has(I(p.fx + dx, p.fy + dy))) ? d : 0; p.brain.next = t + 400; }
}

// ---------------- 경기 진행(틱) ----------------
function stepRoom(r, dt) {
  const t = now();
  if (r.phase === 'count') { if (t >= r.startAt) { r.phase = 'play'; } else return sendRoom(r); }
  if (r.phase === 'result') { if (t >= r.resultAt) closeRoom(r); return; }
  if (r.phase !== 'play') return;
  r.fever = (r.endsAt - t) <= 30000;
  // 폭탄
  for (const b of r.bombs.slice()) if (t >= b.at && r.bombs.includes(b)) explode(r, b);
  // 경고 → 떨어지는 폭탄
  for (const w of r.warns.slice()) if (t >= w.at) {
    r.warns = r.warns.filter(x => x !== w);
    if (r.tiles[I(w.x, w.y)] === 0) explode(r, { x: w.x, y: w.y, range: w.range, owner: w.owner, ice: false, gold: false, passers: new Set() });
  }
  r.flames = r.flames.filter(f => f.until > t);
  // 화산 분출
  if (r.map === 2) {
    if (r.ventState === 0 && t >= r.ventAt - 2000) { r.ventState = 1; for (let i = 0; i < r.terr.length; i++) if (r.terr[i] === 'vent') r.warns.push({ x: i % W, y: Math.floor(i / W), at: r.ventAt, owner: null, range: 1, vent: true }); }
    if (r.ventState === 1 && t >= r.ventAt) { r.ventState = 0; r.ventAt = t + 12000; }
  }
  // 얼음 이벤트 끝
  if (r.iceUntil && t >= r.iceUntil) { r.terr = r.iceBackup; r.iceUntil = 0; r.terrChanged = true; }
  // 이벤트
  if (r.evPlan.length && t >= r.evPlan[0]) { r.evPlan.shift(); startEvent(r); }
  if (r.pendingEvent && t >= r.pendingEvent.at) { const ty = r.pendingEvent.type; r.pendingEvent = null; fireEvent(r, ty); }
  if (r.banner && t >= r.banner.until) r.banner = null;
  // 문제 상자 보충
  if (t >= r.nextQ) {
    r.nextQ = t + 5000;
    const qCount = r.items.filter(it => it.t === 'q').length;
    const want = 2 + Math.floor(r.players.length / 2);
    if (qCount < want) { const c = freeTiles(r, (x, y) => !nearPlayer(r, x, y, 3)); if (c.length) { const [x, y] = c[rnd(c.length)]; r.items.push({ x, y, t: 'q', at: t }); } }
  }
  // 플레이어
  const crownIn = [];
  for (const p of r.players) {
    if (p.respawnAt && t >= p.respawnAt) respawn(r, p);
    if (p.bot) botThink(r, p);
    if (p.quiz && t >= p.quiz.until) { if (p.quiz.stage === 'q') quizAnswer(r, p, false); else pickItem(r, p, 0); }
    movePlayer(r, p, dt);
    // 컨베이어
    const tr = r.terr[I(p.fx, p.fy)];
    if (!p.moving && tr && tr.startsWith('cv') && !p.quiz && p.stunUntil <= t) {
      if (!p.cvAt) p.cvAt = t + 450;
      else if (t >= p.cvAt) { p.cvAt = 0; const d = { cvR: 2, cvL: 4, cvU: 1, cvD: 3 }[tr]; const keep = p.input; tryStart(r, p, d, false); p.input = keep; }
    } else if (!tr || !tr.startsWith('cv')) p.cvAt = 0;
    // 자석
    if (p.magnetUntil > t) {
      const [cx, cy] = curCell(p);
      for (const it of r.items.slice()) if (it.t !== 'q' && Math.abs(it.x - cx) + Math.abs(it.y - cy) <= 3) { r.items = r.items.filter(x => x !== it); pickup(r, p, it.t); r.events.push({ k: 'pull', id: p.id, x: it.x, y: it.y }); }
    }
    // 유령 모드가 끝났는데 상자 안이면 밖으로
    if (p.ghostUntil && p.ghostUntil <= t) {
      p.ghostUntil = 0;
      if (!p.moving && r.tiles[I(p.fx, p.fy)] === 2) { const path = bfs(r, p.fx, p.fy, null, (x, y) => r.tiles[I(x, y)] === 0); if (path && path.length) { const k = path[path.length - 1]; p.x = p.fx = p.tx = k % W; p.y = p.fy = p.ty = Math.floor(k / W); } else { r.tiles[I(p.fx, p.fy)] = 0; r.tv++; } }
    }
    // 폭발 맞음
    if (!p.respawnAt) for (const [x, y] of [curCell(p)]) { const f = r.flames.find(f => f.x === x && f.y === y); if (f) hitPlayer(r, p, f); }
    // 안 맞기 미션
    if (p.mission.t === 'nohit' && !p.mission.done) bumpMission(r, p, 'nohit', Math.floor((t - Math.max(p.lastHit, r.startAt)) / 1000));
    if (r.terr[I(Math.round(p.x), Math.round(p.y))] === 'crown' && p.stunUntil <= t && !p.respawnAt) crownIn.push(p);
    if (p.emote && t > p.emote.until) p.emote = null;
  }
  // 왕관: 혼자 차지하면 1초마다 +4
  r.crownHolder = crownIn.length === 1 ? crownIn[0].id : null;
  if (r.map === 5 && r.tick % 20 === 0 && crownIn.length === 1) addScore(r, crownIn[0], 4, false);
  if (process.env.TEST_CHECK) for (const p of r.players) {
    const bad = [];
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) bad.push('NaN 위치');
    if (p.x < 1 || p.y < 1 || p.x > W - 2 || p.y > H - 2) bad.push('맵 밖');
    if (!(p.ghostUntil > t) && r.tiles[I(p.fx, p.fy)] !== 0) bad.push('벽/상자 안 tile=' + r.tiles[I(p.fx, p.fy)]);
    if (p.moving && Math.abs(p.tx - p.fx) + Math.abs(p.ty - p.fy) !== 1) bad.push('이동 목표 이상');
    if (p.score < 0) bad.push('음수 점수');
    if (bad.length) console.error('CHECK', r.id, r.map, p.name, bad.join(','), p.fx, p.fy, p.x.toFixed(2), p.y.toFixed(2));
  }
  r.tick++;
  if (t >= r.endsAt) return finishRoom(r);
  if (r.tick % SEND_EVERY === 0) sendRoom(r);
}
function roomState(r, full) {
  const t = now();
  const o = { id: r.id, ph: r.phase, now: t, endsAt: r.endsAt, startAt: r.startAt, fever: r.fever,
    p: r.players.map(p => ({ id: p.id, x: +p.x.toFixed(3), y: +p.y.toFixed(3), d: p.dir, mv: p.moving ? 1 : 0, sc: p.score,
      f: (p.invUntil > t ? 1 : 0) | (p.stunUntil > t ? 2 : 0) | (p.quiz ? 4 : 0) | (p.shield && p.shieldUntil > t ? 8 : 0) | (p.speedUntil > t ? 16 : 0)
        | (p.ghostUntil > t ? 32 : 0) | (p.magnetUntil > t ? 64 : 0) | (p.doubleUntil > t ? 128 : 0) | (p.starUntil > t ? 256 : 0) | (p.freezeUntil > t ? 512 : 0)
        | (p.iceBombs > 0 ? 1024 : 0) | (p.gold ? 2048 : 0),
      bm: p.bombsMax, rg: p.range, e: p.emote ? p.emote.i : -1, m: p.mission.done ? -1 : p.mission.v, qn: p.st.qn, qok: p.st.qok })),
    b: r.bombs.map(b => [b.x, b.y, b.at - t, b.ice ? 1 : (b.gold ? 2 : 0)]),
    fl: r.flames.map(f => [f.x, f.y, f.ice ? 1 : 0]),
    it: r.items.map(i => [i.x, i.y, i.t === 'q' && i.gold ? 'g' : i.t]),
    w: r.warns.map(w => [w.x, w.y, w.at - t, w.vent ? 1 : 0]),
    ev: r.events, fd: r.feed.slice(-4).map(f => f.text), bn: r.banner, ch: r.crownHolder, tv: r.tv };
  if (full || r.lastTv !== r.tv) o.tiles = r.tiles.join('');
  if (full || r.terrChanged) o.terr = r.terr;
  return o;
}
function sendRoom(r) {
  const st = roomState(r, false);
  r.lastTv = r.tv; r.terrChanged = false; r.events = [];
  io.to('room:' + r.id).emit('s', st);
  r.lastState = st;
}
function finishRoom(r) {
  const K = C[r.cls]; const t = now();
  r.phase = 'result'; r.resultAt = t + 11000;
  // 순위 보너스
  const sorted = r.players.slice().sort((a, b) => b.score - a.score);
  let prev = null;
  sorted.forEach((p, i) => { p.rank = (prev && prev.score === p.score) ? prev.rank : i + 1; prev = p; });
  for (const p of r.players) p.bonus = p.rank === 1 ? 100 : p.rank === 2 ? 50 : p.rank === 3 ? 20 : 0;
  for (const p of r.players) p.final = p.score + p.bonus;
  // MVP
  const awards = [];
  const top = (key, label, min) => { const best = r.players.slice().sort((a, b) => b.st[key] - a.st[key])[0]; if (best && best.st[key] >= min) awards.push({ label, id: best.id, v: best.st[key] }); };
  top('qok', '📖 영어왕', 1); top('box', '📦 상자 파괴왕', 3); top('star', '⭐ 별 수집왕', 2); top('ko', '💥 폭탄 명사수', 2);
  const results = [];
  const humans = r.players.filter(p => !p.bot).map(p => p.id);
  for (const p of r.players) {
    const res = { id: p.id, name: p.name, ch: p.ch, bot: p.bot, rank: p.rank, score: p.score, bonus: p.bonus, final: p.final, st: p.st, mission: p.mission };
    if (!p.bot) {
      const s = K.st.get(p.id);
      if (s) {
        const lvBefore = levelOf(s.total);
        s.total += p.final; s.games++; if (p.rank === 1) s.wins++; s.qok += p.st.qok; s.qn += p.st.qn; s.boxes += p.st.box; s.kos += p.st.ko; s.best = Math.max(s.best, p.final);
        const lvAfter = levelOf(s.total);
        res.lvBefore = lvBefore; res.lvAfter = lvAfter; res.total = s.total; res.next = nextLevelAt(s.total);
        res.newItems = ITEM_KEYS.filter(k => ITEMS[k].lv > lvBefore && ITEMS[k].lv <= lvAfter).map(k => ITEMS[k].name);
        for (const o of humans) if (o !== s.nick) s.met.set(o, (s.met.get(o) || 0) + 1);
        s.lastRoom = r.id;
        if (!K.log) K.log = [];
      }
    }
    results.push(res);
  }
  (K.log = K.log || []).push({ at: t, room: r.id, map: MAPS[r.map].name, results: results.map(x => ({ name: x.name, bot: x.bot, rank: x.rank, final: x.final, qok: x.st.qok, qn: x.st.qn, box: x.st.box, star: x.st.star, ko: x.st.ko })) });
  r.result = { results: results.sort((a, b) => a.rank - b.rank), awards, resultAt: r.resultAt };
  const st = roomState(r, true); st.result = r.result;
  io.to('room:' + r.id).emit('s', st);
  r.lastState = st;
  for (const p of r.players) if (!p.bot) { const s = K.st.get(p.id); if (s) emitMe(r.cls, s); }
  pushClass(r.cls);
}
function closeRoom(r) {
  const K = C[r.cls];
  for (const p of r.players) {
    if (p.bot) continue;
    const s = K.st.get(p.id); if (!s) continue;
    const sock = s.sid && io.sockets.sockets.get(s.sid); if (sock) sock.leave('room:' + r.id);
    if (s.room === r.id) {
      s.room = null;
      // 경기 끝 → 대기실에서 자동으로 다음 팀 기다리기
      s.status = s.connected ? (s.paused ? 'paused' : 'waiting') : 'lobby'; s.waitSince = now();
      emitMe(r.cls, s);
    }
  }
  io.to('room:' + r.id).emit('roomClosed', { id: r.id });
  K.rooms.delete(r.id);
  pushClass(r.cls);
}
function abortRoom(r) {
  // 교사가 경기 종료: 지금까지 점수로 결과 처리
  if (r.phase === 'play' || r.phase === 'count') { r.endsAt = now(); finishRoom(r); r.resultAt = now() + 6000; }
}

// ---------------- 교사 관전용 상태 ----------------
setInterval(() => {
  for (const c of CLASSES) {
    const K = C[c];
    const room = io.sockets.adapter.rooms.get('watch:' + c);
    if (!room || !room.size) continue;
    const rooms = [...K.rooms.values()].map(r => {
      const st = r.lastState || roomState(r, true);
      return Object.assign({}, st, { tiles: r.tiles.join(''), terr: r.terr, map: r.map, mapName: MAPS[r.map].name,
        players: r.players.map(p => ({ id: p.id, name: p.name, ch: p.ch, bot: p.bot })), result: r.result, ev: [] });
    });
    io.to('watch:' + c).emit('watch', { rooms, serverNow: now() });
  }
}, 400);

// ---------------- 메인 루프 ----------------
let lastTick = now();
setInterval(() => {
  const t = now(); const dt = Math.min(120, t - lastTick); lastTick = t;
  for (const c of CLASSES) for (const r of [...C[c].rooms.values()]) { try { stepRoom(r, dt); } catch (e) { console.error('room error', r.id, e); } }
}, TICK);
setInterval(() => { for (const c of CLASSES) { try { matchmake(c); pushClass(c); } catch (e) { console.error('match error', e); } } }, 1000);

// ---------------- 소켓 ----------------
function cleanNick(s) {
  if (typeof s !== 'string') return '';
  s = s.replace(/[<>&"'`\\]/g, '').replace(/\s+/g, ' ').trim();
  return [...s].slice(0, 8).join('');
}
io.on('connection', sock => {
  let me = null; let myCls = null; let isTeacher = false; let tvCls = null;
  const room = () => (me && me.room) ? C[myCls].rooms.get(me.room) : null;
  const myPlayer = () => { const r = room(); return r ? r.players.find(p => p.id === me.nick) : null; };

  sock.on('join', (d, ack) => {
    ack = typeof ack === 'function' ? ack : () => {};
    if (!d || !CLASSES.includes(String(d.cls))) return ack({ ok: false, msg: '반을 골라 주세요.' });
    const c0 = String(d.cls);
    const chk = checkNick(String(d.nick || ''), C[c0].set.banWords);
    if (!chk.ok) return ack({ ok: false, msg: chk.msg });
    const nick = chk.nick;
    const c = String(d.cls); const K = C[c];
    const key = typeof d.key === 'string' ? d.key.slice(0, 64) : '';
    const ch = Math.max(0, Math.min(5, parseInt(d.ch, 10) || 0));
    let s = K.st.get(nick);
    if (s && s.kicked && s.kicked > now()) return ack({ ok: false, msg: '선생님이 잠시 입장을 막았어요.' });
    if (s && s.connected && s.key !== key) return ack({ ok: false, msg: '이미 다른 친구가 쓰는 별명이에요. 다른 별명을 써 주세요.' });
    if (s && !s.connected && s.key !== key && d.resume) return ack({ ok: false, msg: '' });
    if (!s) { s = newStudent(nick, key, ch); K.st.set(nick, s); }
    else if (!s.room) s.ch = ch;
    // 다른 기기에서 접속 중이던 같은 학생 정리
    if (s.sid && s.sid !== sock.id) { const old = io.sockets.sockets.get(s.sid); if (old) { old.emit('kicked', { msg: '다른 기기에서 같은 별명으로 들어왔어요.' }); old.disconnect(true); } }
    s.key = key; s.sid = sock.id; s.connected = true; s.dcAt = 0;
    me = s; myCls = c;
    sock.join('cls:' + c);
    if (s.room && K.rooms.has(s.room)) {
      sock.join('room:' + s.room); s.status = 'playing';
      const r = K.rooms.get(s.room);
      ack({ ok: true, me: studentPublic(s) });
      sock.emit('match', matchStatic(r));
      const st = roomState(r, true); if (r.result) st.result = r.result; sock.emit('s', st);
      const p = r.players.find(q => q.id === s.nick);
      if (p && p.quiz) { if (p.quiz.stage === 'q') sock.emit('quiz', { sec: Math.max(3, Math.round((p.quiz.until - now()) / 1000)), units: r.set.units, gold: p.quiz.gold, n: p.st.qn + 1, cap: r.set.quizCap }); else pickItem(r, p, 0); }
    } else {
      s.room = null; s.paused = false; s.status = 'waiting'; s.waitSince = now();
      ack({ ok: true, me: studentPublic(s) });
    }
    pushClass(c);
  });
  sock.on('setCh', d => { if (!me || me.room) return; me.ch = Math.max(0, Math.min(5, parseInt(d && d.ch, 10) || 0)); emitMe(myCls, me); pushClass(myCls); });
  sock.on('queue', d => {
    if (!me || me.room) return;
    const on = !!(d && d.on);
    me.paused = !on; me.status = on ? 'waiting' : 'paused'; if (on) me.waitSince = now();
    emitMe(myCls, me); pushClass(myCls);
  });
  sock.on('in', d => { const p = myPlayer(); if (!p) return; const v = parseInt(d, 10); p.input = (v >= 0 && v <= 4) ? v : 0; });
  sock.on('bomb', () => { const r = room(); const p = myPlayer(); if (r && p) placeBomb(r, p); });
  sock.on('quizAns', d => { const r = room(); const p = myPlayer(); if (r && p && r.phase === 'play') quizAnswer(r, p, !!(d && d.ok)); });
  sock.on('pick', d => { const r = room(); const p = myPlayer(); if (r && p) pickItem(r, p, parseInt(d && d.i, 10) || 0); });
  sock.on('emote', d => { const p = myPlayer(); if (!p) return; const t = now(); if (t - p.lastEmote < 1500) return; p.lastEmote = t; const i = parseInt(d && d.i, 10); if (i >= 0 && i < 8) p.emote = { i, until: t + 2200 }; });
  sock.on('leaveGame', () => { /* 경기 중 나가기 없음: 연결이 끊겨도 경기 끝까지 자리 유지 */ });

  // ----- 교사 -----
  sock.on('tAuth', (d, ack) => {
    ack = typeof ack === 'function' ? ack : () => {};
    let token = null;
    if (d && typeof d.pw === 'string' && d.pw === TEACHER_PW) { token = crypto.randomBytes(18).toString('hex'); TOKENS.set(token, now()); isTeacher = true; }
    else if (d && typeof d.token === 'string' && TOKENS.has(d.token) && now() - TOKENS.get(d.token) < TOKEN_MS) { token = d.token; TOKENS.set(token, now()); isTeacher = true; }
    ack(isTeacher ? { ok: true, token } : { ok: false });
  });
  sock.on('tLogout', d => { if (d && d.token) TOKENS.delete(d.token); isTeacher = false; });
  const T = fn => (...a) => { if (!isTeacher || !tvCls) return; try { fn(...a); } catch (e) { console.error(e); } pushClass(tvCls); };
  sock.on('tClass', d => {
    const c = String(d && d.cls);
    if (!CLASSES.includes(c)) return;
    if (tvCls) { sock.leave('tv:' + tvCls); sock.leave('watch:' + tvCls); }
    tvCls = c; sock.join('tv:' + c);
    if (isTeacher || (d && d.tv)) sock.join('watch:' + c);
    pushClass(c);
  });
  sock.on('tOpen', T(d => { C[tvCls].open = !!(d && d.open); }));
  sock.on('tSet', T(d => {
    const S = C[tvCls].set; if (!d) return;
    if (Array.isArray(d.units)) { const u = d.units.map(Number).filter(n => n >= 1 && n <= 12); if (u.length) S.units = [...new Set(u)].sort((a, b) => a - b); }
    if ([120, 180, 300].includes(+d.matchSec)) S.matchSec = +d.matchSec;
    if (d.map !== undefined && (['random', 'rotate'].includes(d.map) || (+d.map >= 0 && +d.map < 6))) S.map = String(d.map);
    if (['none', 'low', 'normal'].includes(d.events)) S.events = d.events;
    if (typeof d.bots === 'boolean') S.bots = d.bots;
    if (typeof d.showRank === 'boolean') S.showRank = d.showRank;
    if (+d.quizCap >= 3 && +d.quizCap <= 15) S.quizCap = +d.quizCap;
    if (typeof d.banWords === 'string') S.banWords = [...new Set(d.banWords.split(/[,\n]/).map(w => w.trim()).filter(w => w && w.length <= 20))].slice(0, 100);
  }));
  sock.on('tEnd', T(d => { const r = C[tvCls].rooms.get(d && d.id); if (r) abortRoom(r); }));
  sock.on('tEndAll', T(() => { for (const r of C[tvCls].rooms.values()) abortRoom(r); }));
  sock.on('tEvent', T(d => { const r = C[tvCls].rooms.get(d && d.id); if (r && r.phase === 'play' && EVENT_TYPES.includes(d.type)) startEvent(r, d.type); }));
  sock.on('tKick', T(d => {
    const K = C[tvCls]; const s = K.st.get(d && d.nick); if (!s) return;
    if (s.sid) { const so = io.sockets.sockets.get(s.sid); if (so) { so.emit('kicked', { msg: '선생님이 별명을 정리했어요. 다시 들어와 주세요.' }); so.disconnect(true); } }
    if (s.room) { const r = K.rooms.get(s.room); if (r) { const p = r.players.find(q => q.id === s.nick); if (p) { p.bot = true; p.brain = { next: 0 }; p.name += '(로봇)'; } } }
    K.st.delete(s.nick);
  }));
  sock.on('tReset', T(() => {
    const K = C[tvCls];
    for (const s of K.st.values()) { s.total = 0; s.games = 0; s.wins = 0; s.qok = 0; s.qn = 0; s.boxes = 0; s.kos = 0; s.best = 0; s.met = new Map(); s.lastRoom = null; emitMe(tvCls, s); }
    K.log = [];
  }));
  sock.on('tRemoveAll', T(() => {
    const K = C[tvCls];
    for (const r of K.rooms.values()) abortRoom(r);
    for (const s of K.st.values()) if (s.sid) { const so = io.sockets.sockets.get(s.sid); if (so) { so.emit('kicked', { msg: '선생님이 학생 목록을 새로 시작했어요. 다시 들어와 주세요.' }); so.disconnect(true); } }
    K.st.clear(); K.log = [];
  }));
  sock.on('tLog', (d, ack) => { if (!isTeacher || !tvCls || typeof ack !== 'function') return; ack({ log: C[tvCls].log || [], rankings: rankings(tvCls) }); });

  sock.on('disconnect', () => {
    if (me && me.sid === sock.id) {
      me.connected = false; me.sid = null; me.dcAt = now();
      if (!me.room) me.status = 'lobby';
      pushClass(myCls);
    }
  });
});

server.listen(PORT, () => console.log('WORD BOMB ARENA server on', PORT));
module.exports = { C, matchmake, groupSizes, bestPartition, createRoom, levelOf };
