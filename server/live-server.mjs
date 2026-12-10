// live-server.mjs — the meeting point for "Share live view" (see live-core.js).
// The picture and the chat never pass through here: they go straight from the shooter's browser to each
// teammate's browser (WebRTC). This service only passes the short connection notes the two browsers need
// to find each other, and forgets them at once. Nothing is stored, nothing is logged except start-up and errors.
//
// Node only, no packages:  PORT=8791 node server/live-server.mjs
// On the VPS it runs as a systemd service behind nginx (/live-api/ → 127.0.0.1:8791); see server/README.md.
//
//   GET  /live-api/events?room=R&id=S[&key=K]   Server-Sent Events. With the room's key: the shooter. Without: a viewer.
//   POST /live-api/send?room=R&id=S             { to?: 'v3', data: {...} }  shooter → one viewer, viewer → shooter.
//   GET  /live-api/health                       { ok, rooms, peers }
//
// A room's name is the SHA-256 of its key (first 22 base64url characters). Only the browser that made the key
// can be the shooter of that room; a teammate's link holds the room name only.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

const PORT = +(process.env.PORT || 8791);
const HOST = process.env.HOST || '127.0.0.1';
const DEV_ORIGINS = (process.env.LIVE_DEV_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean); // e.g. http://localhost:8000 (local testing only)
const MAX_VIEWERS = 3, MAX_ROOMS = 300, MAX_PER_IP = 12, MAX_BODY = 64 * 1024, MAX_SENDS_10S = 400;
const IDLE_ROOM_MS = 10 * 60 * 1000;

const rooms = new Map(); // room → { host: peer|null, viewers: Map(publicId → peer), n, emptySince }
const perIp = new Map();
const B64 = /^[A-Za-z0-9_-]+$/;
const roomOf = key => createHash('sha256').update(key).digest('base64url').slice(0, 22);
const ipOf = req => (req.socket.remoteAddress === '127.0.0.1' || req.socket.remoteAddress === '::1' || req.socket.remoteAddress === '::ffff:127.0.0.1')
  ? String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || 'local').split(',')[0].trim() : req.socket.remoteAddress;

function cors(req, res) {
  const o = req.headers.origin;
  if (o && DEV_ORIGINS.includes(o)) { res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type'); }
}
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
const push = (peer, ev, data) => { try { peer.res.write(`event: ${ev}\ndata: ${JSON.stringify(data ?? {})}\n\n`); } catch {} };

function events(req, res, q) {
  const room = q.get('room') || '', id = q.get('id') || '', key = q.get('key');
  if (!B64.test(room) || room.length !== 22 || !B64.test(id) || id.length < 16 || id.length > 64) return json(res, 400, { error: 'bad request' });
  const isHost = key != null;
  if (isHost && (!B64.test(key) || key.length > 64 || roomOf(key) !== room)) return json(res, 403, { error: 'wrong key' });
  const ip = ipOf(req);
  if ((perIp.get(ip) || 0) >= MAX_PER_IP) return json(res, 429, { error: 'too many connections' });
  let r = rooms.get(room);
  if (!r) { if (rooms.size >= MAX_ROOMS) return json(res, 503, { error: 'busy' }); r = { host: null, viewers: new Map(), n: 0, emptySince: 0 }; rooms.set(room, r); }

  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 2000\n\n');
  const peer = { res, id, ip, sends: 0, sendT: Date.now(), pub: null };
  perIp.set(ip, (perIp.get(ip) || 0) + 1);

  if (isHost) {
    if (r.host) { push(r.host, 'replaced'); try { r.host.res.end(); } catch {} } // the same shooter came back (reload): the newer page wins
    r.host = peer; r.emptySince = 0;
    push(peer, 'ready', { role: 'host', max: MAX_VIEWERS });
    for (const [pub, v] of r.viewers) { push(peer, 'join', { viewer: pub }); push(v, 'host', { on: true }); }
  } else {
    // the same viewer reconnecting keeps its seat
    for (const [pub, v] of r.viewers) if (v.id === id) { peer.pub = pub; try { v.res.end(); } catch {} v.gone = true; }
    if (!peer.pub) {
      if (r.viewers.size >= MAX_VIEWERS) { push(peer, 'full', { max: MAX_VIEWERS }); perIp.set(ip, perIp.get(ip) - 1); return res.end(); }
      peer.pub = 'v' + (++r.n);
    }
    r.viewers.set(peer.pub, peer);
    push(peer, 'ready', { role: 'viewer', you: peer.pub, host: !!r.host });
    if (r.host) { push(r.host, 'leave', { viewer: peer.pub }); push(r.host, 'join', { viewer: peer.pub }); } // a fresh start for this seat
  }

  req.on('close', () => {
    perIp.set(ip, Math.max(0, (perIp.get(ip) || 1) - 1)); if (!perIp.get(ip)) perIp.delete(ip);
    if (peer.gone) return;
    if (isHost) { if (r.host === peer) { r.host = null; for (const v of r.viewers.values()) push(v, 'host', { on: false }); } }
    else if (r.viewers.get(peer.pub) === peer) { r.viewers.delete(peer.pub); if (r.host) push(r.host, 'leave', { viewer: peer.pub }); }
    if (!r.host && !r.viewers.size) rooms.delete(room); else if (!r.host) r.emptySince = Date.now();
  });
}

function send(req, res, q) {
  const room = q.get('room') || '', id = q.get('id') || '';
  const r = rooms.get(room);
  if (!r) return json(res, 404, { error: 'no room' });
  const fromHost = r.host && r.host.id === id;
  const me = fromHost ? r.host : [...r.viewers.values()].find(v => v.id === id);
  if (!me) return json(res, 403, { error: 'not in this room' });
  const now = Date.now(); if (now - me.sendT > 10000) { me.sendT = now; me.sends = 0; }
  if (++me.sends > MAX_SENDS_10S) return json(res, 429, { error: 'slow down' });
  let size = 0; const parts = [];
  req.on('data', c => { size += c.length; if (size > MAX_BODY) { json(res, 413, { error: 'too big' }); req.destroy(); } else parts.push(c); });
  req.on('end', () => {
    if (res.writableEnded) return;
    let m; try { m = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return json(res, 400, { error: 'bad json' }); }
    if (!m || typeof m.data !== 'object') return json(res, 400, { error: 'bad message' });
    if (fromHost) { const v = r.viewers.get(String(m.to)); if (!v) return json(res, 404, { error: 'viewer gone' }); push(v, 'msg', { data: m.data }); }
    else { if (!r.host) return json(res, 404, { error: 'no shooter' }); push(r.host, 'msg', { from: me.pub, data: m.data }); }
    json(res, 200, { ok: true });
  });
}

createServer((req, res) => {
  cors(req, res);
  const u = new URL(req.url, 'http://x'), p = u.pathname.replace(/^\/live-api/, '');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.method === 'GET' && p === '/events') return events(req, res, u.searchParams);
  if (req.method === 'POST' && p === '/send') return send(req, res, u.searchParams);
  if (req.method === 'GET' && p === '/health') { let peers = 0; for (const r of rooms.values()) peers += r.viewers.size + (r.host ? 1 : 0); return json(res, 200, { ok: true, rooms: rooms.size, peers }); }
  json(res, 404, { error: 'not found' });
}).listen(PORT, HOST, () => console.log(`Space Cam live meeting point on ${HOST}:${PORT}`));

// keep connections open through proxies, and drop rooms whose shooter left long ago
setInterval(() => {
  const now = Date.now();
  for (const [name, r] of rooms) {
    for (const p of [r.host, ...r.viewers.values()]) if (p) { try { p.res.write(': hb\n\n'); } catch {} }
    if (!r.host && r.emptySince && now - r.emptySince > IDLE_ROOM_MS) { for (const v of r.viewers.values()) { push(v, 'ended'); try { v.res.end(); } catch {} } rooms.delete(name); }
  }
}, 20000).unref();
