// live-core.js — "Share live view" engine, no UI.
// The shooter (LiveShare) sends the camera picture straight to up to three teammates (LiveView) over WebRTC,
// and the mic sound too while the shooter leaves Voice on. Teammates send nothing but notes. A chat channel rides along on the same connection. The two browsers find each
// other through the small meeting point on the server (server/live-server.mjs); picture and chat don't pass through it.
// No login: the link holds a random room name, nothing else.
//
// LiveShare  events: 'state' (off | connecting | on | error), 'viewers', 'chat' {from, name, text, mine}
// LiveView   events: 'state' (connecting | waiting | linking | live | camoff | ended | full | failed), 'stream', 'chat', 'info'

const API = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? `http://${location.hostname}:8791/live-api` : '/live-api';
// STUN only tells each browser its own public address so the two can link up directly. No picture goes through it.
const ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
const MAX_TEXT = 500, MAX_HEIGHT = 720, MAX_BITRATE = 1_500_000;

const rnd = n => { const a = crypto.getRandomValues(new Uint8Array(n)); let s = ''; for (const b of a) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
async function roomOf(key) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
  let s = ''; for (const b of d) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '').slice(0, 22);
}
const clean = t => String(t ?? '').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim().slice(0, MAX_TEXT);
const cleanName = t => String(t ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 24);
const post = (room, id, body) => fetch(`${API}/send?room=${room}&id=${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});

export class LiveShare extends EventTarget {
  state = 'off'; link = ''; key = ''; room = '';
  #id = rnd(18); #es = null; #peers = new Map(); #track = null; #audio = null; #ms = new MediaStream(); #info = { cam: false, rec: false, mic: false }; #tries = 0; #retryT = 0;

  get viewers() { return [...this.#peers.values()].map(p => ({ id: p.pub, name: p.name, live: p.pc.connectionState === 'connected' })); }

  // key: reuse a stored key so a reload keeps the same link
  async start(key) {
    if (this.state !== 'off' && this.state !== 'error') return;
    this.key = key || rnd(24); this.room = await roomOf(this.key);
    this.link = new URL(`live/#${this.room}`, location.href).href;
    this.#set('connecting'); this.#open();
  }
  stop() {
    clearTimeout(this.#retryT);
    for (const p of this.#peers.values()) { try { p.dc?.readyState === 'open' && p.dc.send(JSON.stringify({ t: 'ended' })); } catch {} }
    setTimeout(() => { for (const p of this.#peers.values()) this.#drop(p.pub, true); }, 150); // let the goodbye leave first
    this.#es?.close(); this.#es = null; this.key = this.room = this.link = '';
    this.#set('off');
  }
  // the camera picture to send (a MediaStreamTrack), or null when the camera is off
  setTrack(track) {
    if (track === this.#track) return;
    this.#track = track || null;
    for (const p of this.#peers.values()) { p.sender.replaceTrack(this.#track).catch(() => {}); this.#tune(p); }
    this.setInfo({ cam: !!track });
  }
  // the mic sound to send (a MediaStreamTrack), or null when Voice is off or no mic is open
  setAudio(track) {
    if (track === this.#audio) return;
    this.#audio = track || null;
    for (const p of this.#peers.values()) p.asender.replaceTrack(this.#audio).catch(() => {});
    this.setInfo({ mic: !!track });
  }
  setInfo(info) {
    const next = { ...this.#info, ...info };
    if (JSON.stringify(next) === JSON.stringify(this.#info)) return;
    this.#info = next; this.#cast({ t: 'info', ...next });
  }
  say(text) {
    text = clean(text); if (!text) return false;
    this.#cast({ t: 'chat', from: 'host', name: 'Shooter', text });
    this.dispatchEvent(new CustomEvent('chat', { detail: { from: 'host', name: 'You', text, mine: true } }));
    return true;
  }

  #set(s, message) { this.state = s; this.dispatchEvent(new CustomEvent('state', { detail: { state: s, message } })); }
  #cast(m, except) { const s = JSON.stringify(m); for (const p of this.#peers.values()) if (p.pub !== except && p.dc?.readyState === 'open') { try { p.dc.send(s); } catch {} } }
  #viewersChanged() { this.dispatchEvent(new CustomEvent('viewers', { detail: this.viewers })); }

  #open() {
    const es = this.#es = new EventSource(`${API}/events?room=${this.room}&id=${this.#id}&key=${this.key}`);
    es.addEventListener('ready', () => { this.#tries = 0; this.#set('on'); });
    es.addEventListener('join', e => this.#join(JSON.parse(e.data).viewer));
    es.addEventListener('leave', e => this.#drop(JSON.parse(e.data).viewer));
    es.addEventListener('msg', e => { const m = JSON.parse(e.data); this.#signal(m.from, m.data); });
    es.addEventListener('replaced', () => { es.close(); this.#es = null; for (const k of [...this.#peers.keys()]) this.#drop(k, true); this.key = this.room = this.link = ''; this.#set('off', 'Sharing moved to another Space Cam window.'); });
    es.onerror = () => {
      if (this.#es !== es) return;
      // EventSource retries by itself while the link is only interrupted; a refused connection closes it
      if (es.readyState === EventSource.CLOSED) {
        es.close();
        if (++this.#tries > 5) { this.#es = null; return this.#set('error', 'Couldn’t reach the sharing service.'); }
        this.#set('connecting'); this.#retryT = setTimeout(() => this.#es === es && this.#open(), 1500 * this.#tries);
      } else if (this.state === 'on') this.#set('connecting');
    };
  }

  async #join(pub) {
    this.#drop(pub, true);
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const p = { pub, pc, name: 'Viewer ' + pub.slice(1), dc: null, sender: null, asender: null };
    this.#peers.set(pub, p);
    // one stream name for both, so the teammate's browser keeps picture and sound in step
    p.sender = pc.addTransceiver(this.#track || 'video', { direction: 'sendonly', streams: [this.#ms] }).sender;
    p.asender = pc.addTransceiver(this.#audio || 'audio', { direction: 'sendonly', streams: [this.#ms] }).sender;
    const dc = p.dc = pc.createDataChannel('chat', { ordered: true });
    dc.onopen = () => { try { dc.send(JSON.stringify({ t: 'info', ...this.#info })); } catch {} };
    dc.onmessage = e => this.#fromViewer(p, e.data);
    pc.onicecandidate = e => e.candidate && post(this.room, this.#id, { to: pub, data: { ice: e.candidate } });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') this.#tune(p);
      if (pc.connectionState === 'failed' && !p.retried) { p.retried = true; this.#offer(p, true); } // one fresh try
      this.#viewersChanged();
    };
    this.#viewersChanged();
    await this.#offer(p);
  }
  async #offer(p, restart) {
    try {
      await p.pc.setLocalDescription(await p.pc.createOffer(restart ? { iceRestart: true } : undefined));
      post(this.room, this.#id, { to: p.pub, data: { sdp: p.pc.localDescription } });
    } catch {}
  }
  async #signal(pub, d) {
    const p = this.#peers.get(pub); if (!p || !d) return;
    try {
      if (d.sdp?.type === 'answer') await p.pc.setRemoteDescription(d.sdp);
      else if (d.ice) await p.pc.addIceCandidate(d.ice);
    } catch {}
  }
  // keep the load on the shooter's Mac small: at most 720p and 1.5 Mbit/s per viewer, frame rate before sharpness
  #tune(p) {
    try {
      const h = this.#track?.getSettings?.().height || 0;
      const par = p.sender.getParameters(); if (!par.encodings?.length) par.encodings = [{}];
      par.encodings[0].maxBitrate = MAX_BITRATE; par.encodings[0].scaleResolutionDownBy = Math.max(1, h / MAX_HEIGHT);
      par.degradationPreference = 'maintain-framerate';
      p.sender.setParameters(par).catch(() => {});
    } catch {}
  }
  #fromViewer(p, raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'hello') { const n = cleanName(m.name); if (n) p.name = n; this.#viewersChanged(); }
    else if (m.t === 'chat') {
      const text = clean(m.text); if (!text) return;
      const now = Date.now(); p.times = (p.times || []).filter(t => now - t < 10000); if (p.times.length >= 15) return; p.times.push(now); // no flooding
      this.#cast({ t: 'chat', from: p.pub, name: p.name, text }, p.pub); // the other teammates see it too
      this.dispatchEvent(new CustomEvent('chat', { detail: { from: p.pub, name: p.name, text, mine: false } }));
    }
  }
  #drop(pub, quiet) {
    const p = this.#peers.get(pub); if (!p) return;
    this.#peers.delete(pub);
    try { p.pc.onconnectionstatechange = null; p.dc?.close(); p.pc.close(); } catch {}
    if (!quiet) this.#viewersChanged();
  }
}

export class LiveView extends EventTarget {
  state = 'connecting'; stream = null; info = { cam: false, rec: false, mic: false }; you = '';
  #room; #name; #id; #es = null; #pc = null; #dc = null; #failT = 0; #got = false;

  constructor(room, name) {
    super(); this.#room = room; this.#name = cleanName(name);
    // one id per browser tab, so a reload keeps the same seat
    try { this.#id = sessionStorage.getItem('spaceCam.liveId') || rnd(18); sessionStorage.setItem('spaceCam.liveId', this.#id); } catch { this.#id = rnd(18); }
  }
  static roomOk(room) { return /^[A-Za-z0-9_-]{22}$/.test(room || ''); }

  start() {
    const es = this.#es = new EventSource(`${API}/events?room=${this.#room}&id=${this.#id}`);
    es.addEventListener('ready', e => { const m = JSON.parse(e.data); this.you = m.you; this.#set(m.host ? 'linking' : 'waiting'); });
    es.addEventListener('host', e => { if (!JSON.parse(e.data).on) { this.#close(); this.#set('waiting'); } else if (this.state === 'waiting') this.#set('linking'); });
    es.addEventListener('msg', e => this.#signal(JSON.parse(e.data).data));
    es.addEventListener('full', () => { es.close(); this.#set('full'); });
    es.addEventListener('ended', () => { es.close(); this.#close(); this.#set('ended'); });
    es.onerror = () => { if (es.readyState === EventSource.CLOSED && !['full', 'ended'].includes(this.state)) this.#set('failed', 'Couldn’t reach the sharing service.'); else if (this.state === 'live') { /* the picture keeps running without the meeting point */ } };
  }
  setName(name) { this.#name = cleanName(name); this.#hello(); }
  say(text) {
    text = clean(text); if (!text || this.#dc?.readyState !== 'open') return false;
    this.#dc.send(JSON.stringify({ t: 'chat', text }));
    this.dispatchEvent(new CustomEvent('chat', { detail: { from: this.you, name: 'You', text, mine: true } }));
    return true;
  }
  get canChat() { return this.#dc?.readyState === 'open'; }
  stop() { this.#es?.close(); this.#close(); }

  #set(s, message) { if (this.state === s && !message) return; this.state = s; this.dispatchEvent(new CustomEvent('state', { detail: { state: s, message } })); }
  #hello() { if (this.#dc?.readyState === 'open') this.#dc.send(JSON.stringify({ t: 'hello', name: this.#name })); }
  #close() { clearTimeout(this.#failT); try { this.#dc?.close(); this.#pc?.close(); } catch {} this.#pc = this.#dc = null; this.stream = null; this.dispatchEvent(new CustomEvent('stream', { detail: null })); }

  async #signal(d) {
    if (!d) return;
    try {
      if (d.sdp?.type === 'offer') {
        if (!this.#pc || this.#pc.signalingState === 'closed' || this.#fresh(d.sdp)) this.#make();
        await this.#pc.setRemoteDescription(d.sdp);
        await this.#pc.setLocalDescription(await this.#pc.createAnswer());
        post(this.#room, this.#id, { data: { sdp: this.#pc.localDescription } });
      } else if (d.ice && this.#pc) await this.#pc.addIceCandidate(d.ice);
    } catch {}
  }
  // a brand-new offer (the shooter reloaded) has a different session id than the one in use
  #fresh(sdp) { const sid = s => (/^o=\S+ (\S+)/m.exec(s || '') || [])[1]; const cur = this.#pc?.remoteDescription?.sdp; return !!cur && sid(cur) !== sid(sdp.sdp); }
  #make() {
    this.#close(); this.#got = false;
    const pc = this.#pc = new RTCPeerConnection({ iceServers: ICE });
    this.#set('linking');
    this.#failT = setTimeout(() => { if (this.#pc === pc && pc.connectionState !== 'connected') this.#set('failed', 'Couldn’t link to the shooter’s computer. One of the two networks blocks direct links.'); }, 20000);
    pc.ontrack = e => { this.stream = e.streams[0] || new MediaStream([e.track]); this.dispatchEvent(new CustomEvent('stream', { detail: this.stream })); };
    pc.onicecandidate = e => e.candidate && post(this.#room, this.#id, { data: { ice: e.candidate } });
    pc.ondatachannel = e => {
      const dc = this.#dc = e.channel;
      dc.onopen = () => { this.#hello(); this.dispatchEvent(new CustomEvent('info', { detail: this.info })); };
      dc.onmessage = ev => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.t === 'info') { this.#got = true; this.info = { cam: !!m.cam, rec: !!m.rec, mic: !!m.mic }; this.dispatchEvent(new CustomEvent('info', { detail: this.info })); if (pc.connectionState === 'connected') this.#set(this.info.cam ? 'live' : 'camoff'); }
        else if (m.t === 'chat') { const text = clean(m.text); if (text) this.dispatchEvent(new CustomEvent('chat', { detail: { from: m.from, name: cleanName(m.name) || 'Teammate', text, mine: false } })); }
        else if (m.t === 'ended') { this.#es?.close(); this.#close(); this.#set('ended'); }
      };
    };
    pc.onconnectionstatechange = () => {
      if (this.#pc !== pc) return;
      if (pc.connectionState === 'connected') { clearTimeout(this.#failT); if (this.#got) this.#set(this.info.cam ? 'live' : 'camoff'); }
      else if (pc.connectionState === 'failed') this.#set('failed', 'The link to the shooter dropped.');
      else if (pc.connectionState === 'disconnected') this.#set('linking');
    };
  }
}
