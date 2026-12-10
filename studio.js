// studio.js — adds camera control, audio recording and takes to the Space Cam prompter page.
// The prompter itself (scripts, stage window, controls) is the page's own code; this file only
// adds panels and talks to the camera / audio engines.
// Cache-busting: index.html loads this file as studio.js?v=…; pass the same ?v= on to every file we load,
// so one bump in index.html refreshes everything after a deploy.
const V = new URL(import.meta.url).search;
const { CamCore } = await import('./cam-core.js' + V);
const { AudioCore } = await import('./audio-core.js' + V);
const { WebcamCore } = await import('./webcam-core.js' + V);
const { AssistCore, FACE_MB } = await import('./assist-core.js' + V);
const { VoiceClean, cleanDefaults } = await import('./voice-clean-core.js' + V);
const { LiveShare } = await import('./live-core.js' + V);
const CLEAN_DEFAULTS = await cleanDefaults();
try { if (localStorage.getItem('spaceCam.triedVoice')) document.body.classList.add('sc-tried-voice'); if (JSON.parse(localStorage.getItem('spaceCam.triedLight'))) document.body.classList.add('sc-tried-light'); if (JSON.parse(localStorage.getItem('spaceCam.triedFrame'))) document.body.classList.add('sc-tried-frame'); } catch {}

// The stage window (#stage) and its mini preview (#stage-preview) are plain prompter views; the only thing
// studio.js adds there is the optional camera layer behind the text ("Camera on Stage").
if (/^#stage/.test(location.hash)) initStageCam(); else init();

// ---- Stage: a box you can drag anywhere and resize from its corner. It snaps to left / centre / right and
// top / middle / bottom (guide line shows), otherwise to a 20 px grid; size in steps. Spot, alignment and size
// are remembered under KEY. Used by the camera + mic signal and the Shooting assistant card. ----
function floatOnStage(stage, ind, KEY, def) {
  {
    ind.classList.add('sc-sr-drag'); ind.title = 'Drag to move · corner to resize';
    const M = 22, SNAP = 26, GRID = 20, STEPS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];
    const handle = document.createElement('span'); handle.className = 'sc-sr-size'; ind.append(handle);
    const gx = document.createElement('i'), gy = document.createElement('i');
    gx.className = 'sc-sr-guide v'; gy.className = 'sc-sr-guide h'; stage.append(gx, gy);
    let st = Object.assign({ ax: 'right', ay: 'top', x: 0, y: 0, s: 1 }, def || {});
    try { st = Object.assign(st, JSON.parse(localStorage.getItem(KEY) || 'null') || {}); } catch {}
    if (st.s && !STEPS.includes(st.s)) st.s = 1;
    const size = () => ({ w: ind.offsetWidth * st.s, h: ind.offsetHeight * st.s });
    const W = () => stage.clientWidth, H = () => stage.clientHeight;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    // anchor → pixel position
    const toPx = () => {
      const { w, h } = size();
      const x = st.ax === 'left' ? M : st.ax === 'center' ? (W() - w) / 2 : st.ax === 'right' ? W() - w - M : st.x * W();
      const y = st.ay === 'top' ? M : st.ay === 'middle' ? (H() - h) / 2 : st.ay === 'bottom' ? H() - h - M : st.y * H();
      return { x: clamp(x, 6, W() - w - 6), y: clamp(y, 6, H() - h - 6) };
    };
    const apply = () => { const p = toPx(); ind.style.transform = `scale(${st.s})`; ind.style.left = p.x + 'px'; ind.style.top = p.y + 'px'; ind.style.right = 'auto'; };
    // raw pixel position → snapped anchor
    const snapTo = (x, y) => {
      const { w, h } = size(), cx = [['left', M], ['center', (W() - w) / 2], ['right', W() - w - M]], cy = [['top', M], ['middle', (H() - h) / 2], ['bottom', H() - h - M]];
      // near an edge, or pushed past it, counts as that edge
      const bx = x < M + SNAP ? cx[0] : x > W() - w - M - SNAP ? cx[2] : cx.find(([, v]) => Math.abs(x - v) < SNAP);
      const by = y < M + SNAP ? cy[0] : y > H() - h - M - SNAP ? cy[2] : cy.find(([, v]) => Math.abs(y - v) < SNAP);
      st.ax = bx ? bx[0] : null; st.ay = by ? by[0] : null;
      if (!bx) st.x = Math.round(x / GRID) * GRID / W();
      if (!by) st.y = Math.round(y / GRID) * GRID / H();
      gx.classList.toggle('on', st.ax === 'center'); gy.classList.toggle('on', st.ay === 'middle');
    };
    const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
    requestAnimationFrame(apply); setTimeout(apply, 300);
    addEventListener('resize', apply);
    const track = (e, onMove) => {
      e.preventDefault(); e.stopPropagation(); const tgt = e.currentTarget; tgt.setPointerCapture(e.pointerId); ind.classList.add('dragging');
      const move = ev => { onMove(ev); apply(); };
      const up = () => { ind.classList.remove('dragging'); gx.classList.remove('on'); gy.classList.remove('on'); tgt.removeEventListener('pointermove', move); save(); };
      tgt.addEventListener('pointermove', move); tgt.addEventListener('pointerup', up, { once: true }); tgt.addEventListener('pointercancel', up, { once: true });
    };
    ind.addEventListener('pointerdown', e => {
      if (e.target === handle) return;
      const r0 = ind.getBoundingClientRect(), sr = stage.getBoundingClientRect(), dx = e.clientX - r0.left, dy = e.clientY - r0.top;
      track(e, ev => snapTo(ev.clientX - dx - sr.left, ev.clientY - dy - sr.top));
    });
    handle.addEventListener('pointerdown', e => {
      const r0 = ind.getBoundingClientRect(), d0 = Math.hypot(e.clientX - r0.left, e.clientY - r0.top), s0 = st.s;
      const p0 = toPx(); // keep the top-left corner still while resizing, then re-snap
      track(e, ev => {
        const raw = s0 * Math.hypot(ev.clientX - r0.left, ev.clientY - r0.top) / d0;
        st.s = STEPS.reduce((a, b) => Math.abs(b - raw) < Math.abs(a - raw) ? b : a);
        const keepX = st.ax === 'left' || !st.ax, keepY = st.ay === 'top' || !st.ay;
        if (!keepX || !keepY) snapTo(keepX ? p0.x : toPx().x, keepY ? p0.y : toPx().y); // right/centre/bottom anchors stay anchored
        else snapTo(p0.x, p0.y);
      });
    });
    ind.addEventListener('click', e => e.stopPropagation()); // a click on it doesn't count as a click on the Stage (full screen)
    return { apply };
  }
}

// ---- Recording signal (Stage window top right + control window corner): camera with a blinking red dot,
// mic with a green dot that jumps with the voice. Grey with a slash when that part isn't recording.
function recIndicator() {
  const el = document.createElement('div');
  el.className = 'sc-stage-rec'; el.setAttribute('aria-hidden', 'true'); // always shown: grey when nothing records
  el.innerHTML = '<span class="sc-sr-cam"><svg viewBox="0 0 24 24"><rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 10.5 21 8v8l-5-2.5"/></svg><i></i></span>'
    + '<span class="sc-sr-mic"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg><i></i></span>';
  const dot = el.querySelector('.sc-sr-mic i');
  let talkUntil = 0;
  setInterval(() => el.classList.toggle('blk', !el.classList.contains('blk')), 500); // one shared blink for both dots, so they stay in sync
  const set = m => {
    el.classList.toggle('rec', !!m.rec);
    el.classList.toggle('cam-on', !!m.cam); el.classList.toggle('mic-on', !!m.mic);
    el.classList.toggle('cam-conn', !!m.camConn); el.classList.toggle('mic-conn', !!m.micConn); // connected green · off grey · recording red
    const talking = (m.db ?? -120) > -40; // speech is about -35…-15 dB RMS; a quiet room sits near -55
    // recording: the camera dot blinks; the mic dot blinks in sync while you talk, and stays steady red when you're silent
    dot.style.transform = ''; dot.style.opacity = '';
    if (m.mic && talking) talkUntil = performance.now() + 450; // a short hold so it doesn't flicker between words
    el.classList.toggle('mic-talk', !!m.mic && performance.now() < talkUntil);
  };
  return { el, set };
}

// ---- Stage window: camera behind the script, mirrored/flipped/rotated exactly like the text ----
// The control window sends {type:'cfg'} (on/off, which camera, brightness) and, for a USB camera, preview frames
// on the 'spaceCamCam' channel. The Mac camera is opened here directly (Chrome lets windows share a camera).
function initStageCam() {
  // your own app icon (set in the control window) as this tab's icon too; follows changes live
  { const fav = document.querySelector('link[rel="icon"]'), def = fav?.getAttribute('href');
    const applyFav = () => { let c = null; try { c = JSON.parse(localStorage.getItem('spaceCam.customLogo') || 'null'); } catch {} if (fav) fav.href = c || def; };
    applyFav(); addEventListener('storage', e => { if (e.key === 'spaceCam.customLogo') applyFav(); }); }
  const stage = document.getElementById('stage'), scroller = document.getElementById('scroller');
  if (!stage || !scroller) return;
  const layer = document.createElement('div');
  layer.className = 'sc-stage-cam'; layer.hidden = true; layer.setAttribute('aria-hidden', 'true');
  layer.innerHTML = '<img alt=""><video muted playsinline autoplay></video>';
  stage.prepend(layer); // first child: the script, guide line and hint draw on top
  const img = layer.querySelector('img'), vid = layer.querySelector('video');
  // the prompter transforms #scroller for the glass (mirror, flip, rotation); copy the same geometry
  const copy = () => { for (const p of ['inset', 'left', 'top', 'width', 'height', 'transform']) layer.style[p] = scroller.style[p]; };
  new MutationObserver(copy).observe(scroller, { attributes: true, attributeFilter: ['style'] });
  copy();
  let stream = null, devId = null, lastUrl = null, shared = false;
  // the small Stage preview in the control window: it's tiny, so 10 camera frames a second are plenty (heat)
  const isMini = location.hash === '#stage-preview'; let miniT = 0;
  const stopStream = () => { if (!shared) stream?.getTracks().forEach(t => t.stop()); stream = null; devId = null; shared = false; vid.srcObject = null; }; // never stop the page's own camera stream
  let ch; try { ch = new BroadcastChannel('spaceCamCam'); } catch { return; }
  // the control window this Stage belongs to: the one that opened it (Stage window) or holds it (mini preview)
  const myWin = () => { try { return (window.opener && window.opener.spaceCamWinId) || (window.parent !== window && window.parent.spaceCamWinId) || ''; } catch { return ''; } };
  const fromOther = m => { const w = myWin(); return !!(w && m?.win && m.win !== w); };
  ch.onmessage = async ({ data: m }) => {
    if (!m) return;
    if (m.type === 'cfg') {
      layer.style.setProperty('--sc-cam-op', String(m.opacity ?? 0.2));
      layer.classList.toggle('sc-bw', m.bw !== false);
      layer.hidden = !m.on;
      layer.dataset.src = m.on ? m.src : 'off';
      if (!m.on || m.src !== 'mac') stopStream();
      if (!m.on || m.src !== 'usb') img.removeAttribute('src');
      // This page already has the camera open (phone: control window = Stage): show that same stream.
      // Phones allow only one camera stream; opening a second one turns the first black.
      // the mini preview (an iframe in the control window) borrows the control window's stream instead of opening a second one
      // the Stage window and the mini preview borrow the control window's camera stream: no second camera, no hidden
      // permission prompt on the Stage (it showed in the preview but not on the Stage), and the full 30 fps
      const own = window.spaceCamWebStream?.() || (() => { try { return (window.opener && window.opener.spaceCamWebStream?.()) || (isMini ? window.parent.spaceCamWebStream?.() : null); } catch { return null; } })();
      if (m.on && m.src === 'mac' && own?.active) {
        if (stream !== own) { stopStream(); stream = own; shared = true; devId = m.deviceId || ''; vid.srcObject = own; vid.play().catch(() => {}); }
      } else if (m.on && m.src === 'mac' && (!stream || !stream.active || devId !== (m.deviceId || ''))) {
        stopStream();
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { deviceId: m.deviceId ? { exact: m.deviceId } : undefined, width: { ideal: 1280 }, height: { ideal: 720 } } });
          devId = m.deviceId || ''; vid.srcObject = stream; vid.play().catch(() => {});
        } catch { layer.hidden = true; }
      }
    } else if (m.type === 'frame' && m.blob && layer.dataset.src === 'usb') {
      if (isMini) { const t = performance.now(); if (t - miniT < 100) return; miniT = t; } // small preview: 10 fps
      const u = URL.createObjectURL(m.blob); img.src = u;
      if (lastUrl) URL.revokeObjectURL(lastUrl);
      lastUrl = u;
    }
  };
  // REC + audio signal, top centre of the Stage (not mirrored: it sits outside the script)
  const { el: ind, set: setInd } = recIndicator(); stage.append(ind);
  floatOnStage(stage, ind, 'spaceCam.stageRecPos', { ax: 'center', ay: 'top' }); // starts top centre (drag to move; the spot is remembered)
  // Shooting assistant tips on the Stage too: a floating card, bottom centre by default, drag / resize like the signal
  const tipCard = document.createElement('div'); tipCard.className = 'sc-stage-tip'; tipCard.hidden = true; tipCard.setAttribute('aria-live', 'polite');
  tipCard.innerHTML = '<span class="sc-st-ic"></span><span class="sc-st-txt"></span>';
  stage.append(tipCard);
  const tipFloat = floatOnStage(stage, tipCard, 'spaceCam.stageTipPos', { ax: 'center', ay: 'bottom' });
  const TIP_IC = { warn: '!', light: '☀', sound: '♪', frame: '⌖', info: 'i' };
  const tipMsg = t => {
    if (!t){ tipCard.hidden = true; return; }
    tipCard.dataset.kind = t.kind; tipCard.querySelector('.sc-st-ic').textContent = TIP_IC[t.kind] || 'i'; tipCard.querySelector('.sc-st-txt').textContent = t.text;
    tipCard.hidden = false; requestAnimationFrame(() => tipFloat.apply());
  };
  let recSeen = 0;
  const recMsg = m => { recSeen = performance.now(); setInd(m); };
  setInterval(() => { if (performance.now() - recSeen > 1500){ setInd({ rec: false }); tipCard.hidden = true; } }, 500); // control window gone or stopped: grey, no tip
  const prev = ch.onmessage; ch.onmessage = e => { if (fromOther(e.data)) return; if (e.data?.type === 'rec') return recMsg(e.data); if (e.data?.type === 'tip') return tipMsg(e.data.tip); prev(e); };
  ch.postMessage({ type: 'hello', win: myWin() });
  addEventListener('pagehide', stopStream);
}

function init() {
  const $ = id => document.getElementById(id);
  const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  const store = {
    get(k, d) { try { const v = localStorage.getItem('spaceCam.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('spaceCam.' + k, JSON.stringify(v)); } catch {} },
  };
  const pad = n => String(n).padStart(2, '0');
  const fmt = s => `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
  const LIMIT = CamCore.RECORD_LIMIT_S, WARN_AT = 29 * 60;

  // Hard reload (Cmd+Shift+R) = start fully disconnected. A normal reload reconnects camera and mic.
  const hardReload = sessionStorage.getItem('spaceCamHardReload') === '1';
  sessionStorage.removeItem('spaceCamHardReload');
  if (hardReload) { store.set('camAuto', false); store.set('micAuto', false); store.set('webOn', false); }
  // Keep this site's data for good: settings, scripts and takes still in browser storage. Without this, Chrome may
  // clear it when the disk gets full (then a tester has to set everything up again). Chrome decides; no popup.
  try { navigator.storage?.persisted?.().then(p => { if (!p) navigator.storage.persist?.().catch(() => {}); }).catch(() => {}); } catch {}
  const cam = new CamCore();
  const audio = new AudioCore();
  const web = new WebcamCore(); // the Mac's own camera, used instead of the Sony when chosen
  // Which camera you picked in the Camera dropdown: 'usb' (a camera over USB in PC Remote mode, controlled with gphoto2:
  // Sony tested, other brands may work) or 'mac:<deviceId>' (FaceTime, iPhone, webcam, OBS…).
  // Internally src 'sony' = the USB camera path, 'mac' = the browser camera path.
  const isPhone = matchMedia('(max-width: 760px), (pointer: coarse) and (max-width: 1366px)').matches || /iPhone|iPad|Android/.test(navigator.userAgent);
  const MACCAM = isPhone ? 'Phone camera' : 'Mac camera'; // the browser camera: the phone's own camera on a phone
  // First visit: the device's own camera (Mac or phone), so the camera switch never opens Chrome's USB picker by itself.
  // A USB camera becomes the pick only after it's added once (Add USB camera… in the list); then it stays the pick.
  let camPick = String(store.get('camPick', isPhone || !store.get('camEverConnected', false) ? 'mac:' : 'usb')).replace(/^sony$/, 'usb');
  let src = camPick.startsWith('mac') ? 'mac' : 'sony';
  document.body.dataset.src = src;
  const webOn = () => web.state === 'connected';
  // "Camera on Stage": tells the Stage window (and the mini preview) what to show behind the script.
  let stageCamCh = null; try { stageCamCh = new BroadcastChannel('spaceCamCam'); } catch {}
  // Every Space Cam window (installed app, browser tabs) shares this channel. Tag what this window sends, so its own
  // Stage and mini preview ignore the others: before, a camera on in another window made the signal flip and its tips show here.
  // The id lives in sessionStorage: the Stage window (window.open) gets a copy, the mini preview (iframe) shares it.
  // A new id every load (not kept in sessionStorage: Chrome copies that into duplicated / reopened tabs, so two
  // windows could share one id and their Stage flickered red / green). The Stage reads it live from its opener.
  const winId = (crypto.randomUUID?.() || String(Math.random()).slice(2)); window.spaceCamWinId = winId;
  if (stageCamCh && winId) { const rawPost = stageCamCh.postMessage.bind(stageCamCh); stageCamCh.postMessage = m => rawPost({ ...m, win: winId }); }
  let stageCamLast = '', stageFrameT = 0;
  function sendStageCam(force = false) {
    if (!stageCamCh) return;
    const live = src === 'mac' ? web.state === 'connected' : cam.state === 'connected';
    const on = !!store.get('stageCam', false) && live;
    const op = Number(store.get('stageOpacity', store.get('centerOpacity', 20))) / 100; // Stage has its own visibility (Prompter tab)
    const msg = { type: 'cfg', on, src: src === 'mac' ? 'mac' : 'usb', deviceId: web.deviceId || '', opacity: op, bw: store.get('camBW', true) };
    const key = JSON.stringify(msg);
    if (!force && key === stageCamLast) return; // renderCam runs often; only send changes
    stageCamLast = key; stageCamCh.postMessage(msg);
  }
  if (stageCamCh) stageCamCh.onmessage = ({ data }) => { if (data?.type === 'hello' && (!data.win || data.win === winId)) { sendStageCam(true); try { sendTip(); } catch {} } };
  // Stage window: REC + audio signal in its top right corner. Sent 4×/s; the Stage turns it off if this stops coming.
  let recLevelDb = -120;
  function sendStageRec() {
    const t = take;
    const camRec = !!t && (t.camera ? !!cam.recording : t.video === 'recording' && !!web.recording);
    const micRec = !!t && t.audio === 'recording' && audio.state === 'recording';
    const camConn = src === 'mac' ? web.state === 'connected' : cam.state === 'connected', micConn = audio.state !== 'off';
    const msg = { type: 'rec', rec: !!t, cam: camRec, mic: micRec, camConn, micConn, db: micRec || micConn ? recLevelDb : -120 };
    try { setRecInd?.(msg); } catch {} // same signal in this window's corner
    try { stageCamCh.postMessage(msg); } catch {}
  }
  setInterval(sendStageRec, 120); // fast enough for the mic dot to follow the voice
  const liveOn = () => (src === 'mac' ? webOn() : cam.state === 'connected');

  // ------------------------------------------------------------------ markup
  const camSec = h(`
  <div class="sec sc-sec" id="scCamSec">
    <div class="sec-title"><span>Camera</span><span class="sc-state" id="scCamState">Off</span></div>
    <select class="sc-select" id="scCamPick" aria-label="Camera"></select>
    <div class="sc-preview" id="scPreview">
      <img id="scImg" alt="Live camera preview" hidden>
      <video id="scVid" muted playsinline autoplay hidden></video>
      <div class="sc-grid" id="scGrid" hidden><i></i><i></i><i></i><i></i></div>
      <span class="sc-badge" id="scBadge" hidden><i></i><span id="scBadgeTime">00:00</span></span>
      <span class="sc-fps" id="scFps"></span>
      <div class="sc-empty" id="scCamEmpty">
        <button type="button" class="btn primary" id="scConnect">Connect camera</button>
        <small id="scConnectSub">USB · PC Remote · Chrome on Mac</small>
      </div>
    </div>
    <div class="sc-info sc-sony-only" id="scInfo" hidden></div>
    <div class="tpair three sc-focus sc-sony-only">
      <button type="button" class="tbtn" id="scAF" disabled title="Hold to autofocus"><span>Focus</span><kbd>A</kbd></button>
      <button type="button" class="tbtn" id="scNear" disabled title="Manual focus nearer (camera on MF)"><span>Near</span><kbd>←</kbd></button>
      <button type="button" class="tbtn" id="scFar" disabled title="Manual focus farther (camera on MF)"><span>Far</span><kbd>→</kbd></button>
    </div>
    <div class="slider-group sc-sony-only">
      <div class="slider-label"><span>Focus step</span><span id="scStepVal">1</span></div>
      <input type="range" id="scStep" min="1" max="7" step="1" value="1" disabled>
    </div>
    <div class="slider-group sc-sony-only" title="The camera starts filming a moment after Space Cam's audio. Space Cam measures how long the camera takes to answer the record command and cuts that off the start of the MP3; this fine-tunes it. The A7 III starts filming a little before it answers, so the default is −110 ms. Change it only if a clap test shows a gap.">
      <div class="slider-label"><span>Camera start delay</span><span id="scSyncVal">-110 ms</span></div>
      <input type="range" id="scSync" min="-1000" max="2000" step="10" value="-110">
    </div>
    <div class="tpair">
      <button type="button" class="tbtn" id="scGridBtn" aria-pressed="false" disabled><span>Grid</span><kbd>G</kbd></button>
      <button type="button" class="tbtn" id="scBig" disabled title="Large floating preview window"><span>Big preview</span></button>
    </div>
    <div class="slider-label sc-cv-label"><span>Camera in the center</span></div>
    <div class="tpair three sc-cv" role="group" aria-label="How the camera shows in the center panel">
      <button type="button" class="tbtn" data-cv="bg" aria-pressed="false"><span>Behind script</span></button>
      <button type="button" class="tbtn" data-cv="corner" aria-pressed="false"><span>Corner</span></button>
      <button type="button" class="tbtn" data-cv="off" aria-pressed="false"><span>Off</span></button>
    </div>
    <div class="slider-group sc-cv-bgonly">
      <div class="slider-label"><span>Camera visibility through the script</span><span id="scCvOpVal">20%</span></div>
      <input type="range" id="scCvOp" min="10" max="100" step="5" value="20" aria-label="How much of the camera shows through the script">
      <div class="caption">Text contrast is kept readable automatically as the picture changes.</div>
    </div>
    <div class="tpair sc-bwrow">
      <button type="button" class="tbtn" id="scCamBW" aria-pressed="true" title="Show the camera in black and white behind the script and on the Stage, so the text stands out. Recordings stay in colour."><span>Black and white</span></button>
    </div>
    <div class="caption sc-bw-note">Only how the camera looks behind the script and on the Stage. Recordings stay in colour.</div>
    <div class="tpair sc-stagecam">
      <button type="button" class="tbtn" id="scStageCam" aria-pressed="false" title="Show the camera behind the script on the Stage window (prompter glass)"><span>Camera on Stage</span></button>
    </div>
    <div class="caption sc-stagecam-note">Also shows it behind the script on the prompter glass, mirrored like the text.</div>
    <button type="button" class="sc-link" id="scDisconnect" hidden>Disconnect camera</button>
    <div class="sc-problem sc-sony-only" id="scProblem" hidden></div>
    <details class="sc-help sc-sony-only" id="scHelp"></details>
    <div class="caption sc-mac-only">Mac camera video records with the take: <b>Take_N.mp4</b> next to the audio, kept safe in the browser while recording.</div>
  </div>`);

  // Live camera feed fills the center panel behind the script (control window only).
  const centerCam = h(`
  <div class="sc-center-cam" id="scCenterCam" hidden aria-hidden="true">
    <img id="scCenterImg" alt="Live camera preview">
    <video id="scCenterVid" muted playsinline autoplay></video>
    <i class="sc-center-mark"></i>
    <div class="sc-grid" id="scCenterGrid" hidden><i></i><i></i><i></i><i></i></div>
    <span class="sc-badge" id="scCenterBadge" hidden><i></i><span id="scCenterTime">00:00</span></span>
  </div>`);

  const audioSec = h(`
  <div class="sec sc-sec" id="scAudioSec">
    <div class="sec-title"><span>Audio</span><span class="sc-state" id="scMicState">Off</span></div>
    <button type="button" class="tbtn sc-wide" id="scMicOn"><span>Connect mic</span></button>
    <select class="sc-select" id="scMic" hidden aria-label="Microphone"></select>
    <div class="sc-meter" id="scMeterWrap" hidden>
      <div class="sc-meter-bar"><i id="scMeterFill"></i><b id="scMeterPeak"></b></div>
      <div class="sc-meter-label"><span id="scDb">−∞ dB</span><span class="sc-clip" id="scClip">CLIP</span></div>
    </div>
    <div class="sc-wave" id="scWaveRail" hidden><canvas></canvas><span class="sc-wave-tag"><i></i><b>Not recording</b></span></div>
    <button type="button" class="sc-link" id="scMicOff" hidden>Disconnect mic</button>
    <div class="caption">Records 24-bit WAV at the mic's rate (usually 48 kHz), kept safe in the browser while recording. When you stop it's saved as MP3 (320 kbps) to the save location on the left.</div>
  </div>`);

  const soundSec = h(`
  <div class="sec sc-sec" id="scSoundSec">
    <div class="sec-title"><span>Sounds</span></div>
    <div class="tpair"><button type="button" class="tbtn" id="scSndStart" data-snd="start" aria-pressed="true"><span>Record start sound</span></button></div>
    <div class="tpair"><button type="button" class="tbtn" id="scSndStop" data-snd="stop" aria-pressed="true"><span>Record stop sound</span></button></div>
    <div class="tpair"><button type="button" class="tbtn" id="scSndError" data-snd="error" aria-pressed="true"><span>Error sound</span></button></div>
    <div class="caption">A beep when recording starts and stops, and an alarm when something goes wrong: camera or mic disconnected, recording stopped on its own, a capture failed. Use headphones if you don't want the beeps in the recording.</div>
  </div>`);

  const recBtn = h(`<button type="button" class="cap-side sc-rec" id="scRec" aria-label="Record camera and audio — key R"><i></i><span id="scRecLabel">Record</span></button>`);
  const takesSec = h(`
  <div class="sec sc-sec sc-takes" id="scTakesSec">
    <div class="scripts-head"><div class="sec-title sc-takes-title">Recordings</div><button type="button" class="sc-mini-btn" id="scSaveAll" hidden>Save all</button></div>
    <div id="scTakeList"><div class="sc-none">No takes yet. Press <kbd>R</kbd> to record.</div></div>
  </div>`);
  const strip = h(`
  <div class="sc-strip-wrap">
    <div class="sec-title"><span>Get ready</span><button type="button" class="sc-mini-btn" id="scSample">Load sample data</button></div>
    <div class="sc-strip sc-strip-cs">
      <div class="sc-card sc-card-big" id="scCardCam">
        <div class="sc-card-top"><span class="sc-card-title">Camera</span><span class="sc-status" id="scCardCamState">Off</span></div>
        <div class="sc-card-sub" id="scCardCamSub">USB · PC Remote · camera on</div>
        <div class="sc-media" id="scCardPreviewBox"><span id="scCardPreviewMsg">Camera off</span><img id="scCardPreview" alt=""></div>
        <button type="button" class="sc-cbtn primary" id="scCardCamBtn"><span>Connect camera</span></button>
      </div>
      <div class="sc-card sc-card-big sc-card-script" id="scCardScript">
        <div class="sc-card-top"><span class="sc-card-title">Script</span><span class="sc-card-tools" id="scScriptTools"></span></div>
        <div class="sc-card-sub">Paste a script, then save it to the left</div>
        <div class="sc-script-slot" id="scScriptSlot"></div>
        <button type="button" class="sc-cbtn primary" id="scScriptSave"><span>Save script</span></button>
      </div>
      <div class="sc-note"><div class="sc-problem" id="scProblem2" hidden></div><details class="sc-help" id="scHelp2"></details></div>
      <div class="sc-note" id="scScriptNote"><p>Saved scripts appear on the left. Click one to use it; ✎ edits it. <kbd>⌘S</kbd> saves.</p></div>
    </div>
  </div>`);
  const setupRail = h(`
  <aside class="rail sc-setup-rail" id="scSetupRail" aria-label="Setup options">
    <div class="sec sc-sec" id="scCardMic">
      <div class="sec-title"><span>Microphone</span><span class="sc-status" id="scCardMicState">Off</span></div>
      <div class="sc-rail-row"><span class="sc-rail-ico"><svg viewBox="0 0 24 24"><path d="M12 14a3 3 0 003-3V5a3 3 0 00-6 0v6a3 3 0 003 3zm5-3a5 5 0 01-10 0H5a7 7 0 006 6.92V21h2v-3.08A7 7 0 0019 11h-2z"/></svg></span><span id="scCardMicSub">Any mic your Mac sees</span></div>
      <div class="sc-media sc-media-meter sc-rail-meter" id="scCardWaveBox"><div class="sc-bigmeter"><div class="sc-bigmeter-bar"><i id="scCardFill"></i><b id="scCardPeak"></b></div><div class="sc-bigmeter-scale"><span>−50</span><span>−24</span><span>−12</span><span>−6</span><span>0</span></div><div class="sc-bigmeter-read" id="scCardDb">Mic off</div></div><span id="scCardWaveMsg" hidden></span></div>
      <button type="button" class="tbtn sc-wide" id="scCardMicBtn"><span>Connect mic</span></button>
      <div class="caption" id="scMicNote">No mic here? That's fine if your camera or an external recorder records the sound. Make sure one of them is recording.</div>
      <div class="caption" id="scMicTip" hidden>WAV 24-bit, no browser processing. Set the level on your interface; aim for peaks around −12 dB.</div>
    </div>
    <div class="sec sc-sec">
      <div class="sec-title"><span data-help="Takes save here automatically: the MP3 audio, and the video when you record with a Mac camera. A USB camera keeps its video on its own memory card.">Save location</span></div>
      <div class="sc-folder-line">
        <button type="button" class="sc-folder-pill" id="scFolderRow" title="Where takes are saved">${'<svg viewBox="0 0 24 24"><path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/></svg>'}<b id="scFolderName">Downloads</b></button>
      </div>
    </div>
    <div class="sec sc-sec">
      <div class="sec-title"><span>Bluetooth device</span><span class="sc-status" id="scCardPedalState">Off</span></div>
      <div class="sc-rail-row"><span class="sc-rail-ico">${'<svg viewBox="0 0 24 24"><path d="M17.71 7.71L12 2h-1v7.59L6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 11 14.41V22h1l5.71-5.71-4.3-4.29 4.3-4.29zM13 5.83l1.88 1.88L13 9.59V5.83zm1.88 10.46L13 18.17v-3.76l1.88 1.88z"/></svg>'}</span><span id="scCardPedalSub">Pedal or clicker for the prompter</span></div>
      <button type="button" class="tbtn sc-wide pedal-trigger" id="scCardPedalBtn"><span>Set up</span></button>
      <div class="caption">Pair it in macOS Bluetooth settings first, then press Set up and tap the pedal.</div>
    </div>
  </aside>`);
  const goSec = h(`
  <div class="sc-go">
    <div class="sc-go-text"><b>Ready to shoot?</b><span>Spotlight shows the prompter, the camera and Record. The selected script is used; no script is fine too.</span></div>
  </div>`);
  const toastEl = h(`<div class="sc-toast" id="scToast" hidden></div>`);

  const rightRail = $('right-rail'), utility = $('utility');
  utility.after(camSec); camSec.after(audioSec); audioSec.after(soundSec);
  // ---- Right rail, one page (no tabs): connect row → one preview (Camera | Stage) → Camera → Audio → Prompter,
  // speed + mic level (and the small utility icons) pinned at the bottom. Notes sit behind ⓘ, choices are icons,
  // on/off settings are switches. index.html keeps its ids, so the prompter code doesn't notice the moves.
  const IC = {
    bg: '<svg viewBox="0 0 24 24"><path d="M3 5h18v14H3zM5 7v10h14V7z"/><path d="M7 10h10v2H7zm0 3h7v2H7z"/></svg>',
    corner: '<svg viewBox="0 0 24 24"><path d="M3 5h18v14H3zM5 7v10h14V7z"/><path d="M12 12h6v4h-6z"/></svg>',
    off: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2a7 7 0 0 1 5.6 11.2L7.8 6.4A7 7 0 0 1 12 5zm-5.6 2.8 9.8 9.8A7 7 0 0 1 6.4 7.8z"/></svg>',
    grid: '<svg viewBox="0 0 24 24"><path d="M3 3h18v18H3zm2 2v4h4V5zm6 0v4h2V5zm4 0v4h4V5zM5 11v2h4v-2zm6 0v2h2v-2zm4 0v2h4v-2zM5 15v4h4v-4zm6 0v4h2v-4zm4 0v4h4v-4z"/></svg>',
    big: '<svg viewBox="0 0 24 24"><path d="M3 5h18v14H3zm2 2v10h14V7zm7 4h6v5h-6z"/></svg>',
    near: '<svg viewBox="0 0 24 24"><path d="M15 5 8 12l7 7 1.4-1.4L10.8 12l5.6-5.6z"/></svg>',
    far: '<svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7-1.4-1.4 5.6-5.6-5.6-5.6z"/></svg>',
    power: '<svg viewBox="0 0 24 24"><path d="M11 2h2v10h-2z"/><path d="M6.3 5.7 7.7 7.1A7 7 0 1 0 16.3 7.1l1.4-1.4A9 9 0 1 1 6.3 5.7z"/></svg>'
  };
  // ---- Right rail: tabs Camera · Mic · Prompter at the top (icon + name + status dot, underline on the open one).
  // Each tab starts with its own connection switch and holds its own view: the camera view in Camera, the Stage
  // preview in Prompter (or floating over the script). Notes sit behind ⓘ, choices are icons, on/off are switches.
  // index.html keeps its ids, so the prompter code doesn't notice the moves.
  const TI = {
    cam: '<svg viewBox="0 0 24 24" class="sc-ti"><rect x="3" y="7" width="13" height="10" rx="2"/><path d="M16 10.5 21 8v8l-5-2.5"/></svg>',
    mic: '<svg viewBox="0 0 24 24" class="sc-ti"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
    pr: '<svg viewBox="0 0 24 24" class="sc-ti"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M7 8.5h10M7 12h7M9 21h6M12 17v4"/></svg>'
  };
  const connRow = h(`<div class="sc-tabs" role="tablist" aria-label="Right panel">
    <button type="button" role="tab" class="sc-tab" data-c="cam" data-rt="camera"><span class="sc-tic">${TI.cam}<i></i></span><b>Camera</b></button>
    <button type="button" role="tab" class="sc-tab" data-c="mic" data-rt="audio"><span class="sc-tic">${TI.mic}<i></i></span><b>Mic</b></button>
    <button type="button" role="tab" class="sc-tab only-dual" data-c="stage" data-rt="prompter"><span class="sc-tic">${TI.pr}<i></i></span><b>Prompter</b></button>
  </div>`);
  utility.before(connRow);
  utility.classList.add('sc-gone'); // its buttons move: full screen next to Clear markers, pedal + sync into the Prompter tab
  // full screen: top right of the script, right of Clear markers
  const stageTools = h(`<div class="sc-stage-tools"></div>`);
  $('stage').append(stageTools);
  if ($('fullscreen-btn')) stageTools.append($('fullscreen-btn'));
  const { el: recDot, set: setRecInd } = recIndicator(); recDot.title = 'Recording: camera · mic'; stageTools.prepend(recDot); // the only recording sign up here: the Record button already shows the time
  const railTabs = connRow;
  const appSec = $('size-group')?.closest('.sec');
  const stageBox = $('stage-preview-box');
  if (stageBox) { const oldSec = stageBox.parentElement; if (oldSec && oldSec !== appSec) { oldSec.after(stageBox); if (!oldSec.children.length) oldSec.remove(); } }
  // connection switches
  const connSw = (k, label) => h(`<button type="button" class="tbtn sc-swb sc-connsw" data-k="${k}" aria-pressed="false"><span><b>${label}</b><small></small></span></button>`);
  const swCam = connSw('cam', 'Camera'), swMic = connSw('mic', 'Mic'), swPr = connSw('pr', 'Connect stage');
  camSec.prepend(swCam); audioSec.prepend(swMic);
  swCam.onclick = () => { const on = src === 'mac' ? web.state === 'connected' : cam.state === 'connected'; on ? ui.disconnect.onclick() : ui.connect.onclick(); };
  swMic.onclick = () => (audio.state === 'off' ? ui.micOn.click() : ui.micOff.click());
  swPr.onclick = () => $('display-btn')?.click(); // same as the bottom bar's Connect stage, so both always agree
  function setRailTab(t) {
    if (!['camera', 'audio', 'prompter'].includes(t)) t = 'camera';
    rightRail.dataset.tab = t; store.set('railTab', t);
    railTabs.querySelectorAll('[data-rt]').forEach(b => { const on = b.dataset.rt === t; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    rightRail.scrollTop = 0;
    dispatchEvent(new Event('resize')); // previews inside the tab measure themselves
  }
  railTabs.addEventListener('click', e => { const b = e.target.closest('[data-rt]'); if (b) setRailTab(b.dataset.rt); });
  // status: a dot on each tab (green connected, red recording / dropped) and the line under each switch
  let railMicBad = false, railDbT = 0;
  function renderRailTabs(db) {
    const dot = (c, cls, tip) => { const b = connRow.querySelector(`[data-c="${c}"]`); if (!b) return; b.querySelector('i').className = cls || ''; b.title = tip; };
    const camOn = src === 'mac' ? web.state === 'connected' : cam.state === 'connected';
    const camRec = (src === 'mac' && web.recording) || (src !== 'mac' && cam.recording);
    const camBad = !camOn && src !== 'mac' && (cam.state === 'disconnected' || !ui.problem.hidden);
    const camName = src === 'mac' ? MACCAM : cameraName(cam.model).replace(/ ·.*/, '');
    dot('cam', camRec ? 'rec' : camOn ? 'ok' : camBad ? 'bad' : '', 'Camera: ' + (camRec ? 'recording' : camOn ? camName : camBad ? 'disconnected' : 'off'));
    const aOn = audio.state !== 'off';
    if (aOn) railMicBad = false;
    dot('mic', audio.state === 'recording' ? 'rec' : aOn ? 'ok' : railMicBad ? 'bad' : '', 'Mic: ' + (audio.state === 'recording' ? 'recording' : aOn ? (db != null && db > -119 ? Math.round(db) + ' dB' : 'on') : railMicBad ? 'dropped' : 'off'));
    const st = $('display-btn')?.classList.contains('connected');
    dot('stage', st ? 'ok' : '', 'Stage: ' + (st ? 'connected' : 'off'));
    const swSet = (el, on, txt) => { el.setAttribute('aria-pressed', String(!!on)); el.querySelector('small').textContent = txt; el.title = (on ? 'Turn off: ' : 'Turn on: ') + el.querySelector('b').textContent.toLowerCase(); };
    swSet(swCam, camOn, camOn ? camName + ' connected' : cam.state === 'connecting' ? 'Connecting…' : camBad ? 'Disconnected — switch on to retry' : 'Off');
    swSet(swMic, aOn, aOn ? (audio.deviceLabel || 'On') : railMicBad ? 'Dropped — switch on to retry' : 'Off');
    swSet(swPr, st, st ? 'On' : 'Off'); swPr.dataset.base = st ? 'On' : 'Off'; showSyncMsg();
  }
  function showSyncMsg() {
    const ss = $('sync-status'), sm = swPr.querySelector('small'), msg = (ss?.textContent || '').trim();
    sm.textContent = (swPr.dataset.base || 'Off') + (msg ? ' · ' + msg : '');
  }
  setTimeout(() => { const ss = $('sync-status'); if (ss) new MutationObserver(showSyncMsg).observe(ss, { childList: true, characterData: true, subtree: true }); }, 0);
  audio.addEventListener('error', () => { railMicBad = true; renderRailTabs(); });
  if ($('display-btn')) new MutationObserver(() => renderRailTabs()).observe($('display-btn'), { attributes: true, attributeFilter: ['class'] });
  // ---- tab contents
  {
    // switches (one per row)
    const swList = (...els) => { const g = h(`<div class="sc-swgrid"></div>`); els.filter(Boolean).forEach(el => { const par = el.parentElement; el.classList.add('sc-swb'); g.append(el); if (par && par.classList.contains('tpair') && !par.children.length) par.remove(); }); return g; };
    const row = (label, ...kids) => { const r = h(`<div class="sc-row"><span class="sc-lab">${label}</span></div>`); kids.forEach(k => r.append(k)); return r; };
    // CAMERA: switch · picker (+ grid, big preview) · view · focus · position · visibility · B&W · on Stage · keys
    const pickRow = h(`<div class="sc-row sc-pickrow"></div>`);
    const camPickEl = $('scCamPick'); camPickEl.before(pickRow); pickRow.append(camPickEl);
    const vseg = h(`<div class="sc-iseg"></div>`); pickRow.append(vseg);
    const gb = $('scGridBtn'), bb = $('scBig');
    const oldVPair = gb.parentElement;
    gb.innerHTML = IC.grid; gb.title = 'Grid (G)'; gb.setAttribute('aria-label', 'Grid'); bb.innerHTML = IC.big; bb.title = 'Big preview'; bb.setAttribute('aria-label', 'Big preview');
    oldVPair.remove(); vseg.remove(); bb.hidden = true; camSec.append(bb); // the big preview opens from the button on the feed now
    { const pv = $('scPreview'); const sb = h(`<button type="button" class="btn sc-prev-set" id="scPrevSet" disabled title="Turn the camera on first"><svg viewBox="0 0 24 24"><path d="M19.14 12.94a7 7 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7 7 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54c-.58.24-1.12.55-1.62.94l-2.39-.96a.5.5 0 0 0-.6.22L2.71 8.84a.5.5 0 0 0 .12.64l2.03 1.58a7 7 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.22.39.3.6.22l2.39-.96c.5.39 1.04.7 1.62.94l.36 2.54c.05.24.26.42.5.42h3.84c.25 0 .45-.18.5-.42l.36-2.54c.58-.24 1.12-.55 1.62-.94l2.39.96c.22.08.47 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z"/></svg><span>Camera settings</span></button>`); pv.after(sb); sb.onclick = () => openBig(); }
    // Grid lines: its own switch row under the preview (G toggles it too)
    gb.innerHTML = '<span>Grid lines</span>'; gb.title = 'Rule-of-thirds lines on the camera preview (G)';
    $('scPrevSet').after(swList(gb)); // preview → Camera settings → Grid lines
    const af = $('scAF'), near = $('scNear'), far = $('scFar');
    const fpair = af.parentElement;
    near.innerHTML = IC.near; far.innerHTML = IC.far; af.innerHTML = '<span>AF</span>';
    near.title = 'Focus nearer (← · lens on MF)'; far.title = 'Focus farther (→ · lens on MF)'; af.title = 'Hold to autofocus (A)';
    const frow = h(`<div class="sc-row sc-sony-only"><span class="sc-lab">Focus</span><div class="sc-iseg"></div></div>`);
    fpair.before(frow); frow.querySelector('.sc-iseg').append(near, af, far); fpair.remove();
    { const vl = camSec.querySelector('.sc-cv-bgonly .slider-label span'); if (vl) vl.textContent = 'Camera visibility'; }
    const cv = camSec.querySelector('.sc-cv'), cvLabel = camSec.querySelector('.sc-cv-label');
    // one switch instead of the old position icons: camera behind the script on / off
    const cvSw = h(`<button type="button" class="tbtn" id="scCvSw" aria-pressed="true" title="Show the live camera behind the script"><span><svg viewBox="0 0 28 18" class="sc-mini"><rect x="1" y="1" width="26" height="16" rx="2" class="o"/><circle cx="14" cy="7.5" r="2.6" class="f"/><path d="M8.5 17c.8-3.4 3-5 5.5-5s4.7 1.6 5.5 5" class="f"/></svg>Camera behind text</span></button>`);
    const cvrow = swList(cvSw); cv.before(cvrow); cv.hidden = true; cv.classList.add('sc-iseg'); cvLabel?.remove();
    cv.querySelector('[data-cv="corner"]')?.remove(); // no floating box: behind the script or off
    const cvNames = { bg: 'Behind the script', off: 'Off' };
    cv.querySelectorAll('[data-cv]').forEach(b => { b.innerHTML = IC[b.dataset.cv]; b.title = cvNames[b.dataset.cv]; b.setAttribute('aria-label', cvNames[b.dataset.cv]); });
    const bw = $('scCamBW'), onStage = $('scStageCam');
    bw.querySelector('span').textContent = 'Black and white'; onStage.querySelector('span').textContent = 'Camera on Stage';
    camSec.querySelector('.sc-cv-bgonly')?.after(swList(bw));
    const onStageList = swList(onStage);
    // MIC: switch · mic picker · meter · alert sounds
    { const wr = $('scWaveRail'), mw = $('scMeterWrap'); if (wr && mw) mw.after(wr); } // live wave + room noise, like the center
    { const mw = $('scMeterWrap'); if (mw) { const lv = row('Level'); lv.classList.add('sc-lvrow'); mw.before(lv); lv.append(mw); } } // level bar on its own labelled row, like the camera rows
    const sndBtns = ['scSndStart', 'scSndStop', 'scSndError'].map(id => $(id));
    soundSec.querySelector('.sec-title')?.remove(); soundSec.prepend(h(`<div class="sc-grp">Sounds</div>`), swList(...sndBtns));
    // One "Notification sounds" switch turns the start beep, stop beep and error alarm on or off together (27 Nov 2026).
    // The three separate switches stay in the page (hidden) and keep their own stored settings.
    { const g = sndBtns[0]?.closest('.sc-swgrid'); g?.classList.add('sc-gone');
      g?.before(swList(h(`<button type="button" class="tbtn" id="scSndAll" aria-pressed="true"><span data-help="A beep when recording starts and stops, and an alarm when something goes wrong (camera or mic disconnected, recording stopped on its own). Use headphones if you don't want the beeps in the recording.">Notification sounds</span></button>`))); }
    // Mic settings button under the mic list (opens the Mic settings window, like Camera settings)
    { const GEAR = $('scPrevSet')?.querySelector('svg')?.outerHTML || '';
      const b = h(`<button type="button" class="btn sc-prev-set sc-mic-set" id="scMicSet" title="Big live wave, level and Polish for the voice">${GEAR}<span>Microphone settings</span></button>`);
      const pick = $('scMic'); (pick.closest('.sc-pickrow') || pick).after(b); }
    // Clean up voice: switch · Noise removal · Background · Listen / Hear original · Polish (like Audition's
    // Essential Sound → Dialogue) · one-time download. Wired up next to the live wave (data-k = setting name).
    const cSl = (k, name, help, min = 0, max = 100) => `<div class="slider-group"><div class="slider-label"><span data-help="${help}">${name}</span><span class="sc-cv-val" data-v="${k}"></span></div><input type="range" data-k="${k}" min="${min}" max="${max}" step="5" aria-label="${name}"></div>`;
    const cSel = (k, opts) => { const s = h(`<select class="sc-select sc-clean-sel" data-k="${k}">${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>`); return s; };
    audioSec.append(h(`<div class="sc-grp sc-grp-new sc-new-clean">Clean up voice <span class="sc-new">New</span></div>`),
      swList(h(`<button type="button" class="tbtn" id="scCleanSw" aria-pressed="false"><span data-help="Takes out room noise, hum and some echo, then polishes the voice (EQ, de-ess, dynamics, loudness), like Adobe Podcast and Audition, on this Mac. The recording stays untouched; this happens when the take is saved, and the original is kept next to it as Take_N_original.mp3.">Clean up voice</span></button>`)));
    { const box = h(`<div class="sc-clean sc-cset" id="scCleanBox" hidden>
        <div class="sc-cgrid">${cSl('noise', 'Noise removal', 'How much room noise, hiss and echo the model may take away. Start at 50–70%. Too high can make a voice sound squeezed or thin; 100% removes everything it can.')}
        ${cSl('background', 'Background', 'Mixes some of the room back under your voice, like Adobe Podcast’s Background slider. A little (15–25%) keeps the voice natural and full instead of “in a vacuum”; 0% is total silence between words.')}</div>
        <div class="sc-clean-btns"><button type="button" class="btn sc-clean-listen" id="scCleanListen" aria-pressed="false" data-help="Hear the finished sound (cleanup + polish) in your headphones, to set the sliders before you record. Use headphones: through the speakers the mic hears itself.">Listen</button><button type="button" class="btn sc-clean-orig" id="scCleanOrig" aria-pressed="false" data-help="While listening: switch between the finished and the original sound to compare." disabled>Hear original</button></div>
        <div class="sc-polish sc-cset"><div class="sc-grp"><span data-help="Finishing touches for the voice, in the same order as Adobe Audition’s dialogue chain. You hear them in Listen; they’re applied to the cleaned Take_N.mp3 when the take is saved. The recording itself stays untouched as Take_N_original.mp3.">Polish</span></div>
        <div class="sc-clean-sw"></div>
        <div class="sc-clean-rows"></div>
        <div class="sc-cgrid">${cSl('warmth', 'Warmth', 'The body of your voice (around 220 Hz, up to ±4 dB). Move right if your voice sounds thin; move left if it sounds boomy or muddy, or when you sit very close to the mic. 0 = unchanged.', -100, 100)}
        ${cSl('presence', 'Presence', 'Clarity: lifts the range where words are understood (around 3.5 kHz, up to +5 dB) plus a little air on top. Raise it if your voice sounds dull or muffled; lower it if it sounds sharp or harsh.')}
        ${cSl('deess', 'De-ess', 'Softens sharp “s” and “sh” sounds. It only acts while one of them is louder than your voice and leaves everything else alone. Raise it if “s” hisses or stings, for example after raising Presence.')}
        ${cSl('dynamics', 'Dynamics', 'Evens out loud and quiet words: a gentle compressor that learns your normal speaking level and pulls down the words that jump above it. 30% is light; higher sounds more even and more “radio”. Lower it if your voice sounds squashed.')}</div>
        <button type="button" class="sc-link sc-clean-reset" data-help="Puts every Polish control back to its starting value: Reduce rumble on, Hum off, Podcast −16, Warmth 0, Presence 30%, De-ess 30%, Dynamics 30%.">Reset to default</button></div>
      </div>`);
      box.querySelector('.sc-clean-sw').append(swList(h(`<button type="button" class="tbtn" data-k="rumble" aria-pressed="true"><span data-help="Cuts everything below 80 Hz, where voices have almost nothing: desk knocks, traffic, air-con rumble, bumps on the mic stand. Leave it on; turn it off only for a very deep voice that loses some of its low end.">Reduce rumble</span></button>`)));
      box.querySelector('.sc-clean-rows').append(
        row('Hum', cSel('hum', [['0', 'Off'], ['50', '50 Hz'], ['60', '60 Hz']])),
        row('Loudness', cSel('loudness', [['', 'Off'], ['-16', 'Podcast −16'], ['-14', 'YouTube −14']])));
      box.querySelector('.sc-clean-rows .sc-row .sc-lab').dataset.help = 'Removes a steady electrical buzz from lights, cables or a ground loop: a very narrow cut at the mains frequency and its next three multiples. Choose 50 Hz in Bangladesh, Europe and most of Asia, 60 Hz in the US. Keep it Off when you hear no buzz.';
      box.querySelectorAll('.sc-clean-rows .sc-row .sc-lab')[1].dataset.help = 'Measures the whole saved take and sets it to a standard loudness, so every take comes out equally loud, with peaks kept under −1.5 dB. Podcast −16 for podcasts and general use, YouTube −14 for YouTube (a little louder), Off to keep your own level. While you Listen it rides the volume to give you an idea; the exact level is set on save.';
      audioSec.append(box); }
    audioSec.append(
      h(`<div class="vs-dl sc-clean-dl" hidden><button type="button" class="btn vs-dl-btn" data-help="Downloads the voice cleanup engine (DeepFilterNet3): ${VoiceClean.MB} MB, once. It stays in this browser and runs on your Mac; your voice never leaves it.">Download · ${VoiceClean.MB} MB</button><span class="vs-dl-bar" hidden><i></i></span><span class="vs-dl-note"></span><span class="vs-dl-what">DeepFilterNet3 noise removal. Runs on your Mac.</span></div>`));
    // PROMPTER: Connect stage · Stage preview (or floating) · Stage sync · Stage view · text · lines · fade · margin · pedal · keys
    const mir = $('mirror-btn'), flp = $('flip-btn'), rot = $('rotate-btn');
    const stPair = mir.parentElement;
    const viewNames = { 'mirror-btn': 'Flip H', 'flip-btn': 'Flip V', 'rotate-btn': 'Rotate' };
    [mir, flp, rot].forEach(b => { b.querySelectorAll('span:not(.rot-deg)').forEach(x => x.remove()); b.classList.add('sc-ib'); b.insertAdjacentHTML('beforeend', `<span class="sc-ibl">${viewNames[b.id]}</span>`); });
    const stageView = h(`<div class="sc-iseg sc-iseg-l"></div>`); stageView.append(mir, flp, rot); stPair.remove();
    { const d = rot.querySelector('.rot-deg'); if (d) rot.append(d); } // "Rotate 0°": the degree right after the name, it changes on every press
    const syncRow = row('Stage sync', ...[$('sync-btn')].filter(Boolean));
    const ss = $('sync-status'); if (ss) syncRow.querySelector('.sc-lab').append(ss);
    const pedalRow = row('Bluetooth pedal', ...[$('pedal-btn')].filter(Boolean));
    const pp = $('pedal-panel'); if (pp) document.body.append(pp);
    const alignSeg = $('align-seg'), alignGrp = $('align-group');
    const alignRow = row('Align', alignSeg); alignGrp.remove();
    const vis = (svg) => `<svg viewBox="0 0 28 18" class="sc-mini">${svg}</svg>`;
    const lbl = (id, text, pic) => { const sp = $(id).querySelector('span'); sp.textContent = text; $(id).querySelector('svg')?.remove(); if (pic) sp.insertAdjacentHTML('afterbegin', vis(pic)); };
    lbl('guide-btn', 'Reading line', '<rect x="1" y="1" width="26" height="16" rx="2" class="o"/><rect x="4" y="8" width="20" height="2" class="f"/>');
    lbl('pausemarks-btn', 'Pause marks', '<rect x="4" y="3" width="20" height="2" class="f"/><rect x="4" y="7" width="12" height="2" class="f"/><circle cx="6" cy="13" r="2" class="r"/>');
    lbl('fade-btn', 'Fade other lines', '<rect x="4" y="2" width="20" height="2" class="f" opacity=".3"/><rect x="4" y="8" width="20" height="2" class="f"/><rect x="4" y="14" width="20" height="2" class="f" opacity=".3"/>');
    lbl('voice-scroll-btn', 'Voice scroll', '<rect x="11" y="2" width="6" height="9" rx="3" class="o"/><path d="M8 9a6 6 0 0 0 12 0M14 15v2" class="o"/>');
    const lineSw = h(`<div></div>`); // Reading line switch, its position slider under it, then the other line settings
    lineSw.append(swList($('guide-btn')));
    { const gp = $('guidepos-group'); const gl = gp?.querySelector('.slider-label > span:first-child'); if (gl) gl.textContent = 'Line position'; if (gp) lineSw.append(gp); }
    lineSw.append(swList($('pausemarks-btn'), $('fade-btn')));
    // Voice scroll listens to your voice: its own section in the Mic tab (switch, then Engine / Accent / download)
    { const vs = $('voice-scroll-sec'); if (vs) { soundSec.after(vs); vs.dataset.rt = 'audio'; vs.querySelector('.sec-title')?.remove(); vs.prepend(h(`<div class="sc-grp sc-grp-new sc-new-voice">Voice scroll <span class="sc-new">New</span></div>`), swList($('voice-scroll-btn'))); } }
    { const gv = lineSw.querySelector('#guidepos-val') || $('guidepos-val'); if (gv) { const trim = () => { if (/ from top/.test(gv.textContent)) gv.textContent = gv.textContent.replace(' from top', ''); }; trim(); new MutationObserver(trim).observe(gv, { childList: true, characterData: true, subtree: true }); } }
    // floating Stage preview over the script (like the camera's small box), on by default, drag anywhere
    // a key is 'Space', ['Space','Space'] (press twice) or 'Hold Space' (word + key)
    const kb = k => Array.isArray(k) ? k.map(x => `<kbd>${x}</kbd>`).join('') : k.startsWith('Hold ') ? `<i>Hold</i><kbd>${k.slice(5)}</kbd>` : `<kbd>${k}</kbd>`;
    // keys sit behind one quiet row at the bottom; they pop up on hover / focus / click (saves space in every tab)
    const keys = list => { const w = h(`<div class="sc-keys-wrap"><button type="button" class="sc-keys-btn"><svg viewBox="0 0 24 24" class="sc-ic" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10"/></svg>Keyboard shortcuts</button><div class="sc-keys">${list.map(([k, t]) => `<span><b>${kb(k)}</b><em>${t}</em></span>`).join('')}</div></div>`); w.querySelector('.sc-keys-btn').onclick = () => w.classList.toggle('open'); return w; };
    const grp = t => h(`<div class="sc-grp">${t}</div>`);
    // sync icon sits right of the Connect stage switch (no separate row): more room further down
    const prHead = h(`<div class="sc-prhead"></div>`); prHead.append(swPr);
    { const sb = syncRow.querySelector('#sync-btn'); if (sb) { sb.title = 'Stage sync: re-send the current position to the Stage window and the preview'; prHead.append(sb); } const st2 = syncRow.querySelector('#sync-status'); if (st2) prHead.append(st2); }
    // Stage camera visibility: its own amount for the prompter glass (before, the Stage used the main window's)
    const stageOpGroup = h(`<div class="slider-group" id="scStageOpGroup"><div class="slider-label"><span>Stage visibility</span><span id="scStageOpVal">20%</span></div><input type="range" id="scStageOp" min="10" max="100" step="5" value="20" aria-label="How much of the camera shows behind the script on the Stage"></div>`);
    const order = [prHead, stageBox, onStageList, stageOpGroup, row('View', stageView), $('margin-group'), grp('Text'),
      $('speed-group'), $('size-group'), $('parasp-group'), alignRow,
      grp('Guide'), lineSw, $('dim-group'), grp('Pedal'), pedalRow,
      keys([['Space', 'Play / pause'], [['Space', 'Space'], 'Previous paragraph'], ['Hold Space', 'Back to the top']])];
    const speedSec = $('speed-group')?.closest('.sec');
    order.filter(Boolean).forEach(el => appSec.append(el));
    // one matching icon set in front of every control's name (camera, mic and prompter tabs):
    // same 16 px square, same line weight, so none looks bigger than another
    {
      const ICO = {
        'Grid lines': '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14M15 5v14M3 9.7h18M3 14.3h18"/>',
        'Focus': '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2" class="d"/>',
        'Focus step': '<path d="M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
        'Camera behind text': '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="10.5" r="2.2"/><path d="M8 19c.6-2.6 2.1-4 4-4s3.4 1.4 4 4"/>',
        'Camera visibility': '<path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.6"/>',
        'Stage visibility': '<path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.6"/>',
        'Black and white': '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" class="d"/>',
        'Record start sound': '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M17 15V8M14.5 10.5 17 8l2.5 2.5"/>',
        'Record stop sound': '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M17 8v7M14.5 12.5 17 15l2.5-2.5"/>',
        'Error sound': '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M17.5 7.5v5"/><circle cx="17.5" cy="16" r=".9" class="d"/>',
        'Notification sounds': '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
        'Alert sounds': '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18.5 7a7.5 7.5 0 0 1 0 10"/>',
        'Voice scroll': '<rect x="9" y="3.5" width="6" height="10" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v3.5"/>',
        'Camera on Stage': '<rect x="3" y="4" width="18" height="12" rx="2"/><circle cx="12" cy="9" r="2"/><path d="M8.8 16c.5-1.8 1.7-2.8 3.2-2.8s2.7 1 3.2 2.8M9 20h6"/>',
        'View': '<path d="M12 3v18" stroke-dasharray="2 2.2"/><path d="M9 7 4 12l5 5zM15 7l5 5-5 5z"/>',
        'Margin': '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 8v8M17 8v8M10 10h4M10 14h3"/>',
        'Speed': '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4-5"/><circle cx="12" cy="17" r="1.3" class="d"/>',
        'Text size': '<path d="M3 18 8 6l5 12M4.8 14h6.4M14 18l3.5-8 3.5 8M15.2 15.5h4.6"/>',
        'Paragraph gap': '<path d="M4 5h16M4 8.5h10M4 15.5h16M4 19h12"/>',
        'Align': '<path d="M4 6h16M4 10h10M4 14h16M4 18h12"/>',
        'Reading line': '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M6.5 12h11"/>',
        'Line position': '<path d="M4 12h11M19 6v12M17 8l2-2 2 2M17 16l2 2 2-2"/>',
        'Pause marks': '<path d="M4 6h16M4 10.5h10"/><circle cx="6" cy="17" r="2" class="r"/>',
        'Fade other lines': '<path d="M4 6h16" opacity=".35"/><path d="M4 12h16"/><path d="M4 18h16" opacity=".35"/>',
        'Fade opacity': '<path d="M5 6v12"/><path d="M9.7 6v12" opacity=".7"/><path d="M14.3 6v12" opacity=".45"/><path d="M19 6v12" opacity=".2"/>', // bars getting fainter: how dim the other lines go
        'Bluetooth pedal': '<path d="M7 7.5l10 9L12 21V3l5 4.5-10 9"/>',
        'Shooting assistant': '<path d="M12 3l1.6 3.9L17.5 8.5l-3.9 1.6L12 14l-1.6-3.9L6.5 8.5l3.9-1.6z"/><path d="M18 14l.8 1.9 1.9.8-1.9.8L18 19.4l-.8-1.9-1.9-.8 1.9-.8zM6 15l.6 1.4 1.4.6-1.4.6L6 19l-.6-1.4L4 17l1.4-.6z"/>',
        'Level': '<path d="M5 18v-4M9.5 18V9M14 18v-6M18.5 18V5"/>',
        'Clean up voice': '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2"/><path d="M17.5 3.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" class="d"/>',
        'Noise removal': '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
        'Background': '<path d="M3 17c2-3 4-3 6 0s4 3 6 0 4-3 6 0" opacity=".45"/><path d="M8 13V7M12 13V4M16 13V8"/>',
        'Reduce rumble': '<path d="M3 15c1.5-2 3-2 4.5 0s3 2 4.5 0 3-2 4.5 0 3 2 4.5 0"/><path d="M4 7h16" opacity=".45"/>',
        'Hum': '<path d="M3 12c1.5-4 3-4 4.5 0s3 4 4.5 0 3-4 4.5 0 3 4 4.5 0"/>',
        'Loudness': '<path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/><path d="M16 9v6M19 7v10"/>',
        'Warmth': '<path d="M12 4c3 3 5 5.5 5 9a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.5 1.5 1.5 2.5 3 2.5-1-3 0-5 0-7z"/>',
        'Presence': '<path d="M3 15l4-4 4 3 4-7 6 5"/>',
        'De-ess': '<path d="M15 6.5c-1-1-2.5-1.5-4-1.5-2.2 0-3.5 1.2-3.5 2.8 0 3.8 8.5 2.2 8.5 6.4 0 1.7-1.5 2.8-3.8 2.8-1.6 0-3-.6-4-1.6"/>',
        'Dynamics': '<path d="M4 18V6M4 12h16"/><path d="M8 9v6M12 7v10M16 9.5v5M20 11v2"/>',
      };
      const rr = $('right-rail');
      rr.querySelectorAll('.sc-swb > span:first-child, .slider-group .slider-label > span:first-child, .sc-row > .sc-lab').forEach(el => {
        const name = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').replace(/[↑↓]/g, '').trim();
        const ico = ICO[name]; if (!ico) return;
        el.querySelectorAll('svg.sc-mini, svg.sc-ic').forEach(x => x.remove()); // older, differently sized pictures
        el.insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 24 24" class="sc-ic" aria-hidden="true">${ico}</svg>`);
        if (getComputedStyle(el).display === 'inline') el.style.display = 'inline-flex';
        el.style.alignItems = 'center'; el.style.gap = '8px';
      });
    }
    ['linesp-group'].forEach(id => $(id)?.classList.add('sc-gone')); // standard line spacing, no slider
    if (speedSec && speedSec !== appSec && !speedSec.querySelector('input')) speedSec.remove();
    appSec.querySelector('.sec-title')?.remove();
    // Shooting assistant: tips about light, sound, framing and focus (face detector downloaded once, offline)
    camSec.append(h(`<div class="sc-grp sc-grp-new sc-new-assist">Shooting assistant <span class="sc-new">New</span></div>`));
    { const SUN = '<svg viewBox="0 0 24 24" class="sc-ic" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
      const FRAME = '<svg viewBox="0 0 24 24" class="sc-ic" aria-hidden="true"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><circle cx="12" cy="10" r="2.5"/><path d="M8 17c.7-2.2 2.2-3.3 4-3.3s3.3 1.1 4 3.3"/></svg>';
      const swL = h(`<button type="button" class="tbtn" id="scAssistLight" aria-pressed="true"><span data-help="Tips while you set up and record: too dark, blown out, noisy room, mic too quiet, too loud or silent, camera battery. Runs on this Mac, no download.">${SUN}Lighting assistant</span></button>`);
      const swF = h(`<button type="button" class="tbtn" id="scAssistFrame" aria-pressed="false"><span data-help="Tips about you in the picture: off-centre, headroom, focus missing your face, light behind you. Needs the face detector (download below, 10 MB, once); it runs on this Mac.">${FRAME}Framing assistant</span></button>`);
      camSec.append(swList(swL, swF));
      camSec.append(h(`<div class="vs-dl sc-assist-dl" hidden><button type="button" class="btn vs-dl-btn" data-help="Downloads the face detection engine and model: ${FACE_MB} MB, once. It stays in this browser and runs on your Mac. The Framing assistant needs it.">Download · ${FACE_MB} MB</button><span class="vs-dl-bar" hidden><i></i></span><span class="vs-dl-note"></span><span class="vs-dl-what">Google MediaPipe face detector (BlazeFace model + engine). Runs on your Mac.</span></div>`)); }
    camSec.append(keys([['R', 'Record'], ['Hold A', 'Autofocus'], ['← →', 'Focus near / far'], ['G', 'Grid lines']]));
    $('shortcuts-hint')?.classList.add('sc-gone');
    // hide what the switches and the center panel already cover
    $('scDisconnect').classList.add('sc-gone'); $('scMicOff').classList.add('sc-gone'); $('scMicOn').classList.add('sc-gone');
    // tabs: everything not Camera or Mic belongs to Prompter
    camSec.dataset.rt = 'camera'; audioSec.dataset.rt = soundSec.dataset.rt = 'audio';
    for (const el of [...rightRail.children]) {
      if ([utility, connRow].includes(el) || el.dataset.rt || el.classList.contains('rail-close')) continue;
      el.dataset.rt = 'prompter';
    }
    setRailTab(store.get('railTab', 'camera'));
    // help notes: no ⓘ icon; rest the mouse on the control's name and the note shows by itself
    const addTip = (target, text) => { if (!target || !text) return; target.dataset.help = text.trim(); };
    addTip(camSec.querySelector('.sc-cv-bgonly .slider-label span'), camSec.querySelector('.sc-cv-bgonly .caption')?.textContent);
    addTip(bw.querySelector('span'), camSec.querySelector('.sc-bw-note')?.textContent);
    addTip(onStage.querySelector('span'), camSec.querySelector('.sc-stagecam-note')?.textContent);
    addTip(frow.querySelector('.sc-lab'), 'Hold A for autofocus. ← → move focus near and far when the lens is on MF.');
    addTip($('scSndStart').querySelector('span'), 'A short rising beep when recording starts. Turn it off and on to hear it.');
    addTip($('scSndStop').querySelector('span'), 'A short falling beep when recording stops. Turn it off and on to hear it.');
    addTip($('scSndError').querySelector('span'), 'An alarm when something goes wrong: camera or mic disconnected, recording stopped on its own, a capture failed. Use headphones if you don’t want beeps in the recording. Turn it off and on to hear it.');
    addTip($('pausemarks-btn').querySelector('span'), 'Small marks at paragraph breaks, a cue to pause.');
    addTip($('voice-scroll-btn').querySelector('span'), 'Scroll by speaking your script (English, Chrome).');
    rightRail.querySelectorAll('.caption').forEach(c => { if (!c.closest('.sc-problem, .sc-help, #display-fallback')) c.classList.add('sc-gone'); });
    // one floating note for every [data-help] name (anywhere in the app): shows after the mouse rests ~½ s, stays inside the window
    const tipEl = h(`<div class="sc-tipbox" role="tooltip" hidden></div>`); document.body.append(tipEl);
    const showTip = el => {
      tipEl.textContent = el.dataset.help; tipEl.hidden = false;
      const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, hh = tipEl.offsetHeight;
      tipEl.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
      tipEl.style.top = (r.bottom + 8 + hh > innerHeight - 8 ? r.top - hh - 8 : r.bottom + 8) + 'px';
    };
    // the name often sits inside a button with its own browser tooltip (title): park that title while ours shows, or both appear
    let parked = [];
    const park = i => { parked = []; for (let el = i; el && el !== document.body; el = el.parentElement) if (el.title) { parked.push([el, el.title]); el.removeAttribute('title'); } };
    const unpark = () => { parked.forEach(([el, t]) => { if (!el.title) el.title = t; }); parked = []; };
    let tipT = 0, tipFor = null;
    const hideTip = () => { clearTimeout(tipT); tipEl.hidden = true; tipFor = null; unpark(); };
    document.addEventListener('mouseover', e => {
      const el = e.target.closest?.('[data-help]');
      if (el === tipFor) return;
      hideTip(); if (!el) return;
      tipFor = el; park(el); tipT = setTimeout(() => showTip(el), 450);
    });
    document.addEventListener('pointerdown', hideTip, true);
    addEventListener('scroll', hideTip, true);
  }
  $('stage').prepend(centerCam); // first child, so the script and guide draw on top
  // Live audio waveform, top left of the center panel (the right rail has a bigger one under Audio)
  const centerWave = h(`<div class="sc-wave sc-wave-center" id="scWaveCenter" hidden aria-hidden="true"><canvas></canvas><span class="sc-wave-tag"><i></i><b>Not recording</b></span></div>`);
  $('stage').append(centerWave);
  // Camera in the center: 'bg' behind the script (default), 'corner' small top right, 'off'
  function setCenterView(v) {
    if (!['bg', 'off'].includes(v)) v = 'bg'; // (the old corner box is gone; a saved 'corner' becomes 'bg')
    store.set('centerView', v);
    document.body.dataset.cv = v;
    camSec.querySelectorAll('[data-cv]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cv === v)));
    $('scCvSw')?.setAttribute('aria-pressed', String(v === 'bg'));
  }
  camSec.querySelectorAll('[data-cv]').forEach(b => (b.onclick = () => { setCenterView(b.dataset.cv); measureContrast(true); }));
  { const sw = $('scCvSw'); if (sw) sw.onclick = () => { setCenterView(document.body.dataset.cv === 'bg' ? 'off' : 'bg'); measureContrast(true); }; }
  setCenterView(store.get('centerView', 'bg'));

  // Camera visibility through the script: how much of the feed shows behind the text, 10–100%.
  const cvOp = camSec.querySelector('#scCvOp'), cvOpVal = camSec.querySelector('#scCvOpVal');
  function setCamOpacity(pct) {
    pct = Math.max(10, Math.min(100, Math.round(pct / 5) * 5 || 20));
    cvOp.value = pct; cvOpVal.textContent = pct + '%'; store.set('centerOpacity', pct);
    centerCam.style.setProperty('--sc-cam-op', String(pct / 100));
  }
  cvOp.addEventListener('input', () => { setCamOpacity(Number(cvOp.value)); measureContrast(true); sendStageCam(); });
  // Black and white (default on): only the camera behind the script and on the Stage, never the recording
  const bwBtn = camSec.querySelector('#scCamBW');
  const camBW = () => store.get('camBW', true);
  const renderBW = () => { bwBtn.setAttribute('aria-pressed', String(camBW())); centerCam.classList.toggle('sc-bw', camBW()); };
  bwBtn.onclick = () => { store.set('camBW', !camBW()); renderBW(); measureContrast(true); sendStageCam(); };
  renderBW();
  // Camera on Stage toggle
  const stageCamBtn = $('scStageCam'); // lives in the Prompter tab now
  const stageOp = $('scStageOp'), stageOpVal = $('scStageOpVal'), stageOpGroup = $('scStageOpGroup');
  const setStageOp = pct => { pct = Math.max(10, Math.min(100, Math.round(pct / 5) * 5 || 20)); if (stageOp) stageOp.value = pct; if (stageOpVal) stageOpVal.textContent = pct + '%'; store.set('stageOpacity', pct); };
  stageOp?.addEventListener('input', () => { setStageOp(Number(stageOp.value)); sendStageCam(); });
  setStageOp(store.get('stageOpacity', store.get('centerOpacity', 20)));
  const renderStageCamBtn = () => { const on = !!store.get('stageCam', false); stageCamBtn.setAttribute('aria-pressed', String(on)); if (stageOpGroup) stageOpGroup.hidden = !on; }; // the slider shows while Camera on Stage is on
  stageCamBtn.onclick = () => { store.set('stageCam', !store.get('stageCam', false)); renderStageCamBtn(); sendStageCam(); };
  renderStageCamBtn();
  setCamOpacity(store.get('centerOpacity', 20)); // 20% tested best behind the script (9 Nov); your own choice is remembered

  // Auto contrast: measure how bright the picture is where the text sits and darken just enough that
  // white text stays readable. First frame sets it at once; after that it eases so it doesn't flicker.
  const lum = new Float32Array(256).map((_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const probe = document.createElement('canvas'); probe.width = 48; probe.height = 27;
  const probeCtx = probe.getContext('2d', { willReadFrequently: true });
  const TARGET_L = 0.18, MIN_TINT = 0.12, MAX_TINT = 0.88; // white text on ≤0.18 luminance ≈ 4.5:1 contrast (plus the text shadow)
  let tint = null, lastProbe = 0;
  function measureContrast(now = false) {
    const img = src === 'mac' ? centerCam.querySelector('video') : centerCam.querySelector('img');
    if (document.body.dataset.cv !== 'bg' || centerCam.hidden || !(img.naturalWidth || img.videoWidth)) return;
    const t = performance.now();
    if (!now && t - lastProbe < 200) return;
    lastProbe = t;
    let px;
    try { probeCtx.drawImage(img, 0, 0, probe.width, probe.height); px = probeCtx.getImageData(0, 0, probe.width, probe.height).data; } catch { return; }
    // middle 70% wide, 15–85% high (what the panel shows of the cropped feed, where the lines run)
    const vals = [];
    for (let y = Math.floor(probe.height * 0.15); y < Math.ceil(probe.height * 0.85); y++)
      for (let x = Math.floor(probe.width * 0.15); x < Math.ceil(probe.width * 0.85); x++) {
        const i = (y * probe.width + x) * 4;
        vals.push(0.2126 * lum[px[i]] + 0.7152 * lum[px[i + 1]] + 0.0722 * lum[px[i + 2]]);
      }
    vals.sort((a, b) => a - b);
    const bright = vals[Math.floor(vals.length * 0.8)] || 0; // bright patches matter more than the average
    const shown = bright * (Number(cvOp.value) / 100);
    const want = Math.max(MIN_TINT, Math.min(MAX_TINT, shown > 0 ? 1 - TARGET_L / shown : 0));
    tint = (tint === null || now) ? want : tint + (want - tint) * 0.25;
    centerCam.style.setProperty('--sc-tint', tint.toFixed(3));
  }
  centerCam.querySelector('img').addEventListener('load', () => measureContrast());
  setInterval(() => { if (src === 'mac' && webOn()) measureContrast(); }, 250); // Mac camera: no per-frame event, so sample 4×/s
  const play = $('play');
  play.after(recBtn); play.after(h(`<span class="cap-div"></span>`));
  const scriptsHead = document.querySelector('#left-rail .scripts-head');
  scriptsHead.before(takesSec);
  // every message that comes on top blurs what's behind it, like the popups; a click outside closes it
  const toastVeil = h(`<div class="sc-toast-veil" hidden></div>`);
  document.body.append(toastVeil, toastEl);
  new MutationObserver(() => { toastVeil.hidden = toastEl.hidden; }).observe(toastEl, { attributes: true, attributeFilter: ['hidden'] });
  toastVeil.addEventListener('mousedown', () => { clearTimeout(toastT); toastEl.hidden = true; });
  document.querySelector('#setup .brand')?.before(strip);
  // Script card sits next to Camera and Mic; Go to Spotlight gets its own section; setup options go in a right sidebar
  {
    $('scScriptSlot').append($('script-input'));
    $('scScriptTools').append($('demo-btn'));
    $('scScriptNote').append($('screen-note'));
    $('scScriptSave').onclick = () => {
      const ta = $('script-input');
      if (!ta.value.trim()) { ta.focus(); return toast('Paste a script first.'); }
      $('save-script-btn').click(); toast('Script saved — it’s on the left.', 'ok');
    };
    document.querySelector('#setup .brand')?.classList.add('sc-gone');
    document.querySelector('#setup .sub')?.classList.add('sc-gone');
    document.querySelector('#setup .setup-row')?.classList.add('sc-gone');
    strip.after(goSec);
    goSec.append($('start-btn'), $('cancel-edit'));
    document.body.append(setupRail);
    // Spotlight is the only page: the save location sits at the very bottom of the left rail (above © shovonix).
    { const fs = $('scFolderRow').closest('.sec'), cr = document.querySelector('#left-rail .copyright'); if (cr) cr.before(fs); else takesSec.before(fs); fs.classList.add('sc-save-loc'); }
  }
  const hint = $('shortcuts-hint');
  if (hint) [['R', 'record camera + audio'], ['A', 'hold to autofocus'], ['← →', 'focus near / far (MF)'], ['G', 'grid']]
    .forEach(([k, t]) => hint.append(h(`<span>${k.split(' ').map(x => `<kbd>${x}</kbd>`).join('')} ${t}</span>`)));

  const ui = {
    camState: $('scCamState'), img: $('scImg'), grid: $('scGrid'), badge: $('scBadge'), badgeTime: $('scBadgeTime'),
    fps: $('scFps'), empty: $('scCamEmpty'), connect: $('scConnect'), info: $('scInfo'), af: $('scAF'), near: $('scNear'),
    far: $('scFar'), step: $('scStep'), stepVal: $('scStepVal'), gridBtn: $('scGridBtn'), big: $('scBig'),
    disconnect: $('scDisconnect'), problem: $('scProblem'), preview: $('scPreview'),
    micState: $('scMicState'), micOn: $('scMicOn'), mic: $('scMic'), meterWrap: $('scMeterWrap'), meterFill: $('scMeterFill'),
    meterPeak: $('scMeterPeak'), db: $('scDb'), clip: $('scClip'), folderName: $('scFolderName'),
    rec: recBtn, recLabel: $('scRecLabel'), takeList: $('scTakeList'), saveAll: $('scSaveAll'), 
    cCamState: $('scCardCamState'), cCamSub: $('scCardCamSub'), cCamBtn: $('scCardCamBtn'), cPreview: $('scCardPreview'), cPreviewBox: $('scCardPreviewBox'), micOff: $('scMicOff'),
    cMicState: $('scCardMicState'), cMicSub: $('scCardMicSub'), cMicBtn: $('scCardMicBtn'), cFill: $('scCardFill'), cPeak: $('scCardPeak'), cWaveMsg: $('scCardWaveMsg'), cDb: $('scCardDb'), cPreviewMsg: $('scCardPreviewMsg'), cPedalState: $('scCardPedalState'), cPedalSub: $('scCardPedalSub'), cPedalBtn: $('scCardPedalBtn'),
    problem2: $('scProblem2'), help: $('scHelp'), help2: $('scHelp2'),
    ccImg: $('scCenterImg'), ccGrid: $('scCenterGrid'), ccBadge: $('scCenterBadge'), ccTime: $('scCenterTime'),
    vid: $('scVid'), ccVid: $('scCenterVid'), camPick: $('scCamPick'), connectSub: $('scConnectSub'),
  };

  // ------------------------------------------------------------------ alert sounds
  // Short synthesized beeps (no sound files): start = two rising tones (Rise), stop = two falling (Fall), error = two soft low knocks (Knock). Prompter play/pause stays silent.
  // One switch in the right rail turns them all on or off.
  let sfxCtx = null, sfxLastErr = 0;
  const sfxOn = kind => store.get('snd_' + kind, store.get('sounds', true)); // each sound has its own switch (old single switch is the default)
  const sfxWake = () => { try { sfxCtx ||= new AudioContext(); if (sfxCtx.state === 'suspended') sfxCtx.resume(); } catch {} };
  document.addEventListener('pointerdown', sfxWake, { capture: true });
  document.addEventListener('keydown', sfxWake, { capture: true });
  function sfx(kind, force = false) {
    if (!force && !sfxOn(kind)) return;
    if (kind === 'error') { const n = performance.now(); if (n - sfxLastErr < 1500) return; sfxLastErr = n; } // one alarm per problem
    sfxWake(); if (!sfxCtx) return;
    const tones = { start: [[660, 0, .09], [990, .11, .12]], stop: [[880, 0, .09], [520, .11, .14]], error: [[220, 0, .07], [196, .12, .09]] }[kind];
    const t0 = sfxCtx.currentTime + .02;
    for (const [f, at, dur] of tones || []) {
      const o = sfxCtx.createOscillator(), g = sfxCtx.createGain();
      o.type = kind === 'error' ? 'triangle' : 'sine'; o.frequency.value = f;
      const v = kind === 'error' ? .3 : .2;
      g.gain.setValueAtTime(0, t0 + at); g.gain.linearRampToValueAtTime(v, t0 + at + .01); g.gain.setValueAtTime(v, t0 + at + dur - .03); g.gain.linearRampToValueAtTime(0, t0 + at + dur);
      o.connect(g).connect(sfxCtx.destination); o.start(t0 + at); o.stop(t0 + at + dur + .02);
    }
  }

  // Three sound switches (start, stop, error); turning one on plays its sound once so you know what it is
  const sndSwitches = [...soundSec.querySelectorAll('[data-snd]')];
  const sndAll = $('scSndAll'), sndAnyOn = () => sndSwitches.some(b => sfxOn(b.dataset.snd));
  const renderSoundBtn = () => { sndSwitches.forEach(b => b.setAttribute('aria-pressed', String(sfxOn(b.dataset.snd)))); sndAll?.setAttribute('aria-pressed', String(sndAnyOn())); };
  if (sndAll) sndAll.onclick = () => { const on = !sndAnyOn(); sndSwitches.forEach(b => store.set('snd_' + b.dataset.snd, on)); sfxLastErr = 0; renderSoundBtn(); if (on) sfx('start', true); };
  sndSwitches.forEach(b => b.onclick = () => { const k = b.dataset.snd, on = !sfxOn(k); store.set('snd_' + k, on); renderSoundBtn(); if (on) { if (k === 'error') sfxLastErr = 0; sfx(k, true); } });
  renderSoundBtn();

  // ------------------------------------------------------------------ toast
  let toastT;
  // Message card at the top (clear of the reading line): icon, bold title, one line of what to do (split at " — "),
  // and at most one button that fixes it. Red only for real breakage ('error'); 'ok' = white tick; '' = hint/info.
  function toast(msg, kind = '', { action = null, ms = 0 } = {}) {
    // No "done" messages after something you just did (deleted, saved, renamed, downloaded …): you see the result
    // already (Shovon, 27 Nov 2026). Errors, warnings, tips and messages with a button still show.
    if (kind === 'ok' && !action) { console.info('[done]', msg); return; }
    if (kind === 'error') sfx('error');
    const i = msg.indexOf(' — '), title = i > 0 ? msg.slice(0, i) : msg, detail = i > 0 ? msg.slice(i + 3) : '';
    const icon = kind === 'error' ? '<svg viewBox="0 0 24 24"><path d="M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>'
      : kind === 'ok' ? '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>'
      : '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>';
    toastEl.innerHTML = `<span class="sc-toast-ic">${icon}</span><span class="sc-toast-txt"><b></b><span></span></span>${action ? '<button type="button" class="sc-toast-act"></button>' : ''}<button type="button" class="sc-toast-x" aria-label="Close">✕</button><i class="sc-toast-bar"></i>`;
    toastEl.querySelector('b').textContent = title; toastEl.querySelector('.sc-toast-txt span').textContent = detail;
    const hide = () => { clearTimeout(toastT); toastEl.hidden = true; };
    toastEl.querySelector('.sc-toast-x').onclick = hide;
    if (action) { const b = toastEl.querySelector('.sc-toast-act'); b.textContent = action.label; b.onclick = () => { hide(); action.fn(); }; }
    toastEl.className = 'sc-toast ' + kind; toastEl.hidden = true; void toastEl.offsetWidth; toastEl.hidden = false; // restart the animations
    const t = ms || (action ? 8000 : kind === 'error' ? 6000 : 4000); toastEl.style.setProperty('--toast-ms', t + 'ms');
    clearTimeout(toastT); toastT = setTimeout(() => (toastEl.hidden = true), t);
  }
  if (location.hostname === 'localhost') Object.assign(window, { __scMsg: { toast, micProblem: m => micProblem(m), macCamProblem: m => macCamProblem(m), camProblem: (k, t) => showCamProblem(k, t), saved: (t, w) => savedCard(t, w), spaceBanner: x => spaceBanner(x), saveProgress: (t, p) => saveProgress(t, p), updateSaved: (t, w) => updateSaved(t, w), takes: () => takes, renderTakes: () => renderTakes() } }); // localhost only: lets the test pages show each message
  const openRailTab = c => { document.querySelector(`.sc-tab[data-c="${c}"]`)?.click(); };
  // Engine messages → plain words + the button that fixes it (engines stay UI-free; the wording lives here)
  function micProblem(message) {
    const turnOn = { label: 'Turn mic on', fn: () => { openRailTab('mic'); openMic(); } };
    if (/disconnected/i.test(message)) return toast('Mic disconnected — Plug it back in, then turn it on again.', 'error', { action: turnOn });
    if (/blocked/i.test(message)) return toast('Chrome is blocking the mic — Click the lock icon left of the web address, set Microphone to Allow.', 'error', { action: { label: 'Try again', fn: turnOn.fn } });
    if (/Could not open the microphone/i.test(message)) return toast('Couldn’t open the mic — Another app may be using it, or it was unplugged.', 'error', { action: { label: 'Try again', fn: turnOn.fn } });
    toast(message, 'error');
  }
  function macCamProblem(message) {
    const again = { label: 'Turn on again', fn: () => { openRailTab('cam'); ui.connect.onclick(); } };
    if (/stopped/i.test(message)) return toast('Mac camera turned off — Another app may be using it, or the lid was closed.', 'error', { action: again });
    if (/blocked/i.test(message)) return toast('Chrome is blocking the camera — Click the lock icon left of the web address, set Camera to Allow.', 'error', { action: { label: 'Try again', fn: again.fn } });
    if (/Could not open the Mac camera/i.test(message)) return toast('Couldn’t open the Mac camera — Another app may be using it.', 'error', { action: { label: 'Try again', fn: again.fn } });
    toast(message, 'error');
  }

  // ------------------------------------------------------------------ camera
  let lastUrl = null, big = null;
  function renderCam() {
    setTimeout(renderRailTabs, 0);
    const on = cam.state === 'connected';
    ui.empty.hidden = on; ui.img.hidden = !on; ui.info.hidden = !on; ui.disconnect.hidden = !on;
    { const ps = $('scPrevSet'); if (ps) { ps.disabled = !on; ps.title = on ? 'Focus, exposure and framing on the big screen' : 'Turn the camera on first'; } } if (!on && src === 'sony') closeBig?.();
    centerCam.hidden = !on; if (!on) ui.ccImg.removeAttribute('src');
    document.body.classList.toggle('sc-cam-bg', on);
    ui.connect.disabled = cam.state === 'connecting' || cam.state === 'unsupported';
    ui.connect.textContent = cam.state === 'connecting' ? 'Connecting…' : ui.connect.dataset.retry ? 'Try again' : 'Connect camera';
    ui.af.disabled = !on || !cam.has('af');
    ui.near.disabled = ui.far.disabled = ui.step.disabled = !on || !cam.has('mf');
    ui.big.disabled = !on; ui.gridBtn.disabled = false; // grid works with any camera
    if (!('documentPictureInPicture' in window)) { ui.big.disabled = true; ui.big.title = 'Needs Chrome 116 or newer'; }
    ui.camState.textContent = cam.recording ? 'Recording' : on ? (cam.model || 'Connected') : cam.state === 'connecting' ? 'Connecting' : cam.state === 'unsupported' ? 'Needs Chrome' : 'Off';
    ui.camState.className = 'sc-state' + (cam.recording ? ' rec' : on ? ' on' : '');
    if (!on) ui.fps.textContent = '';
    badge(ui.cCamState, cam.recording ? 'rec' : on ? 'on' : cam.state === 'connecting' ? 'wait' : 'off',
      cam.recording ? 'Recording' : on ? 'Ready' : cam.state === 'connecting' ? 'Connecting' : cam.state === 'unsupported' ? 'Needs Chrome' : 'Off');
    ui.cCamSub.textContent = on ? cameraName(cam.model) : 'USB · PC Remote · camera on';
    if (!on) { ui.cPreview.removeAttribute('src'); ui.cPreviewBox.classList.remove('live'); }
    ui.cPreviewMsg.textContent = on ? 'Waiting for preview…' : cam.state === 'connecting' ? 'Connecting…' : 'Camera off';
    ui.cCamBtn.querySelector('span').textContent = on ? 'Disconnect' : ui.connect.textContent;
    ui.cCamBtn.classList.toggle('primary', !on);
    ui.cCamBtn.disabled = ui.connect.disabled && !on;
    ui.help.hidden = ui.help2.hidden = on || cam.state === 'unsupported';
    sendStageCam();
    if (src === 'mac') renderMacCam();
    else {
      ui.vid.hidden = true; ui.connectSub.textContent = 'USB · PC Remote · Chrome on Mac'; ui.disconnect.textContent = 'Disconnect camera';
      if ('documentPictureInPicture' in window) ui.big.title = 'Large floating preview window';
    }
  }
  // Mac camera chosen: the same preview spots show its live video instead of the Sony frames.
  function renderMacCam() {
    const on = webOn(), busyW = web.state === 'connecting';
    ui.empty.hidden = on; ui.img.hidden = true; ui.vid.hidden = !on; ui.info.hidden = true; ui.disconnect.hidden = !on;
    { const ps = $('scPrevSet'); if (ps) { ps.disabled = !on; ps.title = on ? 'Focus, exposure and framing on the big screen' : 'Turn the camera on first'; } } if (!on && src === 'mac') closeBig?.();
    centerCam.hidden = !on; document.body.classList.toggle('sc-cam-bg', on);
    // iPhone leaves a video paused if play() ran while it was hidden: play once both are shown, and again a moment later
    if (on) { const kick = () => { for (const v of [ui.vid, ui.ccVid]) if (v.srcObject && v.paused) v.play().catch(() => {}); }; kick(); requestAnimationFrame(kick); setTimeout(kick, 400); }
    ui.connect.disabled = busyW || !WebcamCore.supported;
    ui.connect.disabled = busyW || !WebcamCore.supported;
    ui.connect.textContent = busyW ? 'Starting…' : 'Connect camera';
    ui.connectSub.textContent = WebcamCore.supported ? (ui.camPick.selectedOptions[0]?.textContent || MACCAM) : 'Needs Chrome or Edge';
    ui.gridBtn.disabled = false; ui.big.disabled = true; ui.big.title = 'Big preview works with the Sony';
    ui.disconnect.textContent = 'Turn off Mac camera';
    ui.camState.textContent = web.recording ? 'Recording' : on ? MACCAM : busyW ? 'Starting' : 'Off';
    ui.camState.className = 'sc-state' + (web.recording ? ' rec' : on ? ' on' : '');
  }
  // Heat: pause the USB live view while nothing shows it (this window hidden or minimised, and no Stage window
  // showing the camera). The camera keeps recording to its card; live view resumes when you come back.
  const stageShowsCam = () => !!store.get('stageCam', false) && !!$('display-btn')?.classList.contains('connected');
  document.addEventListener('visibilitychange', () => {
    if (cam.state !== 'connected') return;
    if (document.hidden && !stageShowsCam()) cam.stopPreview();
    else if (!document.hidden) cam.startPreview();
  });
  let camUserOff = false; // true between your own 'off' and the camera reporting disconnected
  cam.addEventListener('state', e => {
    if (e.detail.state === 'connected') { camUserOff = false; store.set('camAuto', true); store.set('camEverConnected', true); ui.help.open = ui.help2.open = false; ui.problem.hidden = true; ui.problem2.hidden = true; delete ui.connect.dataset.retry; cam.startPreview(); }
    if (e.detail.state === 'disconnected') { // you switched it off: quiet. It dropped by itself: buzz + the problem box
      if (camUserOff) { camUserOff = false; closeBig(); }
      else { sfx('error'); showCamProblem('nodevice', 'Camera unplugged or switched off.'); closeBig(); }
    }
    if (['connected', 'disconnected', 'idle'].includes(e.detail.state)) fillCamPick(); // the USB entry shows the real model name
    renderCam(); renderRec();
  });
  cam.addEventListener('error', e => {
    const { kind, message, detail } = e.detail;
    if (kind === 'cancelled') return toast('No camera chosen — Pick your camera in the list Chrome shows.');
    if (cam.state === 'connected') return toast(message, 'error');
    ui.connect.dataset.retry = '1'; showCamProblem(kind, message, detail); renderCam();
  });
  cam.addEventListener('log', e => { const { message, level } = e.detail; (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)('[Space Cam]', message); });
  cam.addEventListener('stats', e => (ui.fps.textContent = `${e.detail.fps.toFixed(0)} fps`));
  cam.addEventListener('info', e => {
    try { assist.battery(e.detail.battery); } catch {}
    const i = e.detail, ap = typeof i.aperture === 'string' ? i.aperture.replace(/^f\//, 'f/') : i.aperture;
    ui.info.innerHTML = [i.iso && `ISO <b>${i.iso}</b>`, i.shutter && `<b>${i.shutter}</b>`, ap && `<b>${ap}</b>`, i.focusMode && `<b>${i.focusMode}</b>`, i.battery && `🔋 <b>${i.battery}</b>`].filter(Boolean).join('<i>·</i>');
  });
  // Right-rail preview takes the live view's real ratio (Sony is often 3:2, not 16:9), so it shows the true frame.
  // The center view stays cropped to fill.
  ui.img.addEventListener('load', () => {
    const w = ui.img.naturalWidth, hgt = ui.img.naturalHeight;
    if (w && hgt && src === 'sony') { const r = `${w} / ${hgt}`; if (ui.preview.style.aspectRatio !== r) ui.preview.style.aspectRatio = r; }
  });
  cam.addEventListener('frame', e => {
    const url = URL.createObjectURL(e.detail.blob);
    ui.img.src = url; ui.cPreview.src = url; ui.ccImg.src = url; ui.cPreviewBox.classList.add('live'); if (big) big.img.src = url;
    // Camera on Stage with a USB camera: pass frames on, at most 15 a second, so the scroll sync never waits
    const tNow = performance.now();
    if (stageCamCh && store.get('stageCam', false) && src === 'sony' && tNow - stageFrameT > 30) { stageFrameT = tNow; stageCamCh.postMessage({ type: 'frame', blob: e.detail.blob }); } // every live-view frame (the old 66 ms gate dropped every other one)
    if (lastUrl) URL.revokeObjectURL(lastUrl);
    lastUrl = url;
  });

  const FIX_CMD = `launchctl disable gui/$UID/com.apple.ptpcamerad; (nohup sh -c 'while true; do killall -9 ptpcamerad 2>/dev/null; sleep 1; done' >/dev/null 2>&1 &)`;
  const UNDO_CMD = `launchctl enable gui/$UID/com.apple.ptpcamerad; pkill -f "killall -9 ptpcamerad"`;
  const AGENT_PROMPT = `On my Mac, macOS's camera service (ptpcamerad) grabs my USB camera so Chrome (Space Cam, WebUSB) can't use it. Run this once in Terminal:\n\n${FIX_CMD}\n\nIt disables the service from the next restart and keeps it stopped in the background until then. Confirm the background loop is running with: pgrep -f "killall -9 ptpcamerad". If I ask to undo it later, run: ${UNDO_CMD}`;
  const escA = t => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const SETUP_FIX = `
    <summary>First time on a Mac? One-time setup</summary>
    <ol>
      <li>Camera: <b>USB Connection → PC Remote</b>, <b>USB Power Supply → Off</b>, Ctrl w/ Smartphone → Off. Switch the camera on before plugging in (off or on USB power it only charges, and Chrome can’t see it). Use a data cable, plugged straight into the Mac.</li>
      <li>macOS grabs cameras for Photos and Image Capture, which blocks Space Cam. Paste this in Terminal <b>once</b>, then close Terminal. No restart needed:
        <div class="sc-cmd"><code>${escA(FIX_CMD)}</code><button type="button" data-copy="${escA(FIX_CMD)}">Copy</button></div>
        <button type="button" class="sc-mini-btn sc-agent" data-copy="${escA(AGENT_PROMPT)}" data-done="Prompt copied">Copy fix for your AI agent</button>
        <small>Card-reader imports keep working. Only USB-cable photo import from cameras and iPhones stops. Undo: <code>${escA(UNDO_CMD)}</code></small>
      </li>
      <li>Quit Imaging Edge and close other tabs using the camera, unplug and replug the camera, then <b>Connect camera</b>.</li>
    </ol>`;
  for (const box of [ui.help, ui.help2]) {
    box.innerHTML = SETUP_FIX;
    box.open = box !== ui.help && !store.get('camEverConnected', false); // right rail: closed unless a connect fails (one-page rail has no room)
    box.querySelectorAll('[data-copy]').forEach(b => b.onclick = async e => {
      e.preventDefault();
      const label = b.textContent; try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = b.dataset.done || 'Copied'; setTimeout(() => (b.textContent = label), 1500); } catch { toast('Could not copy.', 'error'); }
    });
  }
  function showCamProblem(kind, title, detail = '') {
    fillCamProblem(ui.problem, kind, title, detail);
    fillCamProblem(ui.problem2, kind, title, detail);
  }
  // One calm card: what happened, three short checks, one Reconnect button. The Terminal fix waits behind "Mac fix".
  function fillCamProblem(box, kind, title, detail = '') {
    box.hidden = false;
    const IC = '<svg viewBox="0 0 24 24"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2zM1 1l22 22"/></svg>';
    if (kind === 'unsupported') { box.innerHTML = `<div class="sc-pb-hd"><span class="sc-pb-ic">${IC}</span><div><b>${title}</b><p>Open Space Cam in Chrome or Edge on a Mac to control the camera.</p></div></div>`; return; }
    const head = kind === 'nodevice' ? ['Camera disconnected', 'Plug it back in and Space Cam reconnects by itself.']
      : kind === 'feed' ? ['Connected, but no picture', 'Usually another camera or macOS is in the way.']
      : [title.replace(/\.$/, ''), 'Check these, then press Reconnect.'];
    const steps = kind === 'feed'
      ? ['Unplug any other USB camera (one at a time)', 'Close Imaging Edge and other tabs using the camera', 'Unplug and replug the camera']
      : ['Camera switched on, cable straight into the Mac', 'On the camera: USB Connection → PC Remote, USB Power Supply → Off', 'Close Imaging Edge and other tabs using the camera'];
    box.innerHTML = `<div class="sc-pb-hd"><span class="sc-pb-ic">${IC}</span><div><b>${head[0]}</b><p>${head[1]}</p></div></div>
      <ol class="sc-pb-steps">${steps.map(t => `<li>${t}</li>`).join('')}</ol>
      <div class="sc-pb-row">${kind === 'feed' ? '' : '<button type="button" class="sc-pb-go">Reconnect</button>'}
        <details class="sc-pb-more"><summary>Still not working? Mac fix</summary>
          <p>macOS’s camera service often holds the camera. Paste this in Terminal, then unplug and replug the camera:</p>
          <div class="sc-cmd"><code>${escA(FIX_CMD)}</code><button type="button" data-copy="${escA(FIX_CMD)}">Copy</button></div>
          ${detail ? `<small>Camera said: ${detail.replace(/</g, '&lt;')}</small>` : ''}</details></div>`;
    box.querySelector('.sc-pb-go')?.addEventListener('click', () => ui.connect.onclick());
    box.querySelectorAll('[data-copy]').forEach(b => b.onclick = async e => {
      e.preventDefault();
      const label = b.textContent; try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied'; setTimeout(() => (b.textContent = label), 1500); } catch { toast('Couldn’t copy — Select the text and copy it by hand.', 'error'); }
    });
  }
  // Connected but the picture never draws (two USB cameras plugged in, or macOS's camera service in the way): say so, with the fix
  // Connected but no picture: say so, with the fix (two USB cameras plugged in, or macOS's camera service in the way)
  let feedOk = false, feedT = 0;
  function fixFeed() {
    if (src !== 'sony' || cam.state !== 'connected' || feedOk) return;
    console.warn('[Space Cam] camera connected, but no picture yet');
    showCamProblem('feed', 'Camera connected, but no picture');
  }
  cam.addEventListener('state', e => {
    clearTimeout(feedT);
    if (e.detail.state === 'connected') { feedOk = false; feedT = setTimeout(fixFeed, 8000); }
  });
  { let bad = 0;
    ui.img.addEventListener('error', () => { if (src !== 'sony' || cam.state !== 'connected' || !ui.img.getAttribute('src')) return; if (++bad === 8) fixFeed(); });
    ui.img.addEventListener('load', () => { feedOk = true; clearTimeout(feedT); if (bad >= 8) { ui.problem.hidden = ui.problem2.hidden = true; } bad = 0; }); }
  if (cam.state === 'unsupported') showCamProblem('unsupported', "This browser can't control USB cameras.");

  // Connect camera: connects whichever camera is picked in the dropdown.
  const macDeviceId = () => camPick.startsWith('mac:') ? camPick.slice(4) : '';
  ui.connect.onclick = async () => {
    if (src === 'mac') {
      // "Mac camera" without a chosen one = the built-in camera, not whatever macOS calls default (an iPhone or OBS Virtual Camera)
      const builtIn = async () => (await web.listDevices()).find(d => /facetime|built-?in|macbook|integrated/i.test(d.label))?.deviceId || '';
      const id = macDeviceId() || await builtIn();
      if (await web.open(id)) {
        if (!macDeviceId()) { const b = await builtIn(); if (b && b !== web.deviceId) await web.open(b); } // names only show after the first camera access
        store.set('webOn', true); fillCamPick();
      }
      return;
    }
    cam.connect({ pick: !(await cam.hasPermittedDevice()) });
  };
  ui.cCamBtn.onclick = () => (cam.state === 'connected' ? ui.disconnect.onclick() : ui.connect.onclick());
  ui.disconnect.onclick = () => {
    if (src === 'mac') {
      if (web.recording) return toast('Stop recording first.', 'error');
      store.set('webOn', false); web.close(); return; // switched off on purpose: no message
    }
    if (cam.recording) return toast('Stop recording first.', 'error');
    store.set('camAuto', false); closeBig(); camUserOff = true; cam.disconnect(); // on purpose: no message, no buzz
  };

  // ---- Mac camera (instead of the Sony) ----
  window.spaceCamWebStream = () => web.stream; // the Stage layer in this same page reuses it
  web.addEventListener('state', () => {
    const s = web.stream;
    for (const v of [ui.vid, ui.ccVid]) if (v.srcObject !== s) { v.srcObject = s; if (s) v.play().catch(() => {}); }
    renderCam(); renderRec();
  });
  web.addEventListener('error', e => macCamProblem(e.detail.message));
  // right-rail box takes the Mac camera's real ratio too
  const vidRatio = () => { if (ui.vid.videoWidth && src === 'mac') ui.preview.style.aspectRatio = `${ui.vid.videoWidth} / ${ui.vid.videoHeight}`; };
  ui.vid.addEventListener('loadedmetadata', vidRatio); ui.vid.addEventListener('resize', vidRatio);
  // last resort on iPhone: the first tap anywhere starts any camera video that is still paused
  const wakeVids = () => { for (const v of [ui.vid, ui.ccVid]) if (v.srcObject && v.paused) v.play().catch(() => {}); };
  document.addEventListener('pointerdown', wakeVids, true);
  for (const v of [ui.vid, ui.ccVid]) v.addEventListener('loadedmetadata', () => v.play().catch(() => {}));

  // ---- Share live view (10 Dec 2026): a private link where up to three teammates watch the camera picture
  // and hear the mic (Voice switch on the card, on by default) and send notes; no login. Engine: live-core.js. The recording never depends on it.
  {
    const live = new LiveShare();
    const LIVE_IC = '<svg viewBox="0 0 24 24" class="sc-live-ic"><circle cx="12" cy="12" r="2.4"/><path d="M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2"/></svg>';
    const btn = h(`<button type="button" class="btn sc-prev-set sc-live-btn" id="scLiveBtn">${LIVE_IC}<span data-help="Gives you a private link. A teammate opens it in any browser and sees the camera picture live and hears your mic (Voice can be turned off), and can send you notes about framing. They can't send sound or picture. Up to three people, no login. The link stops working when you stop sharing.">Share live view</span></button>`);
    ($('scGridBtn')?.closest('.sc-swgrid') || $('scPrevSet')).after(btn);
    const card = h(`<section class="sc-live" id="scLive" hidden aria-label="Live view sharing">
      <header><span class="sc-live-dot"></span><b>Live view</b><small id="scLiveSub"></small><button type="button" class="sc-live-min" id="scLiveMin" title="Fold" aria-label="Fold">–</button></header>
      <div class="sc-live-body">
        <div class="sc-live-link"><input id="scLiveLink" readonly aria-label="Link for teammates"><button type="button" class="btn" id="scLiveCopy">Copy link</button></div>
        <div class="sc-live-log" id="scLiveLog"><p class="sc-live-empty">Send the link to a teammate. Their notes show here.</p></div>
        <form class="sc-live-form" id="scLiveForm"><input id="scLiveText" maxlength="500" placeholder="Reply…" autocomplete="off"><button class="btn">Send</button></form>
        <div class="sc-live-row"><button type="button" class="btn sc-live-voice" id="scLiveVoice" aria-pressed="true"><span data-help="On: teammates hear your mic along with the picture. Off: picture only. Teammates can never send sound or picture, only notes. The recording is not touched either way.">Voice on</span></button><button type="button" class="btn sc-live-stop" id="scLiveStop">Stop sharing</button></div>
      </div></section>`);
    document.body.append(card);
    const sub = $('scLiveSub'), log = $('scLiveLog'), linkIn = $('scLiveLink');
    let unread = 0;
    const fold = on => { card.classList.toggle('folded', on); $('scLiveMin').textContent = on ? '+' : '–'; $('scLiveMin').title = on ? 'Open' : 'Fold'; if (!on) { unread = 0; render(); log.scrollTop = log.scrollHeight; } };
    function render() {
      const on = live.state !== 'off', n = live.viewers.filter(v => v.live).length;
      card.hidden = !on; btn.classList.toggle('on', on);
      btn.querySelector('span').firstChild.textContent = on ? (n ? `Sharing · ${n} watching` : 'Sharing live view') : 'Share live view';
      sub.textContent = live.state === 'connecting' ? 'Connecting…' : live.state === 'error' ? 'Not connected' : (n ? live.viewers.filter(v => v.live).map(v => v.name).join(', ') : 'Nobody watching yet') + (unread ? ` · ${unread} new` : '');
      card.classList.toggle('bad', live.state === 'error'); card.classList.toggle('new', unread > 0);
      linkIn.value = live.link;
    }
    const addMsg = ({ name, text, mine }) => {
      log.querySelector('.sc-live-empty')?.remove();
      const m = h(`<div class="sc-live-m${mine ? ' mine' : ''}"><small></small><span></span></div>`);
      m.querySelector('small').textContent = name; m.querySelector('span').textContent = text; // plain text only: a note can never run as code
      log.append(m); while (log.children.length > 200) log.firstChild.remove();
      log.scrollTop = log.scrollHeight;
    };
    // the picture to send: the Mac camera's own video, or the USB live-view frames drawn into a canvas
    let cv = null, cvTrack = null, drawing = false;
    const usbTrack = () => { if (!cvTrack) { cv = document.createElement('canvas'); cv.width = 1024; cv.height = 680; cv.getContext('2d').fillRect(0, 0, 1, 1); cvTrack = cv.captureStream().getVideoTracks()[0]; } return cvTrack; };
    cam.addEventListener('frame', async e => {
      if (!cvTrack || drawing || !live.viewers.length) return; // nobody watching: no work
      drawing = true;
      try { const bmp = await createImageBitmap(e.detail.blob); if (cv.width !== bmp.width || cv.height !== bmp.height) { cv.width = bmp.width; cv.height = bmp.height; } cv.getContext('2d').drawImage(bmp, 0, 0); bmp.close(); } catch {}
      drawing = false;
    });
    const sync = () => {
      if (live.state === 'off') return;
      const t = src === 'mac' ? (webOn() ? web.stream?.getVideoTracks()[0] : null) : (cam.state === 'connected' ? usbTrack() : null);
      live.setTrack(t || null); live.setInfo({ rec: !!(cam.recording || web.recording) });
      voiceSync();
    };
    // the sound to send: a copy of the open mic's track (raw, like the recording), only while Voice is on.
    // A copy, so nothing done here can reach the track the recording reads.
    let voiceSrc = null, voiceCopy = null;
    const voiceOn = () => store.get('liveVoice', true) !== false;
    const voiceSync = () => {
      const m = live.state !== 'off' && voiceOn() && audio.state !== 'off' ? audio.stream?.getAudioTracks()[0] : null;
      const want = m && m.readyState === 'live' ? m : null;
      if (want !== voiceSrc) { voiceCopy?.stop(); voiceSrc = want; voiceCopy = want ? want.clone() : null; }
      live.setAudio(voiceCopy);
      const b = $('scLiveVoice'), on = voiceOn();
      b.setAttribute('aria-pressed', on); b.classList.toggle('on', on);
      b.querySelector('span').firstChild.textContent = !on ? 'Voice off' : want ? 'Voice on' : 'Voice on · no mic';
    };
    $('scLiveVoice').onclick = () => { store.set('liveVoice', !voiceOn()); voiceSync(); };
    let syncT = 0;
    // a new link each time: the old one is reused only when Space Cam comes back within 10 minutes (a reload mid-shoot)
    const KEEP_MS = 10 * 60 * 1000, seen = () => { if (live.state !== 'off' && live.key) store.set('liveSeen', Date.now()); };
    setInterval(seen, 20000); addEventListener('pagehide', seen);
    live.addEventListener('state', e => {
      clearInterval(syncT); if (live.state !== 'off') { sync(); syncT = setInterval(sync, 1000); }
      if (live.state === 'off') { voiceSync(); store.set('liveKey', ''); store.set('liveSeen', 0); log.innerHTML = '<p class="sc-live-empty">Send the link to a teammate. Their notes show here.</p>'; unread = 0; }
      if (e.detail.message) toast(e.detail.message, 'error');
      render();
    });
    live.addEventListener('viewers', render);
    live.addEventListener('chat', e => { addMsg(e.detail); if (!e.detail.mine) { if (card.classList.contains('folded')) { unread++; fold(false); } } render(); });
    btn.onclick = async () => {
      if (live.state !== 'off') return fold(!card.classList.contains('folded') ? true : false);
      await live.start(); store.set('liveKey', live.key); seen(); fold(false); render();
    };
    $('scLiveMin').onclick = () => fold(!card.classList.contains('folded'));
    $('scLiveCopy').onclick = async () => {
      const b = $('scLiveCopy');
      try { await navigator.clipboard.writeText(live.link); b.textContent = 'Copied ✓'; } catch { linkIn.select(); b.textContent = 'Press ⌘C'; }
      setTimeout(() => (b.textContent = 'Copy link'), 1600);
    };
    linkIn.onfocus = () => linkIn.select();
    $('scLiveForm').onsubmit = e => { e.preventDefault(); const t = $('scLiveText'); if (live.say(t.value)) t.value = ''; };
    $('scLiveStop').onclick = () => live.stop();
    // a reload in the middle of a shoot keeps the same link
    { const k = store.get('liveKey', ''), fresh = Date.now() - (+store.get('liveSeen', 0) || 0) < KEEP_MS;
      if (k && fresh) live.start(k).then(() => { fold(true); render(); }).catch(() => {});
      else if (k) { store.set('liveKey', ''); store.set('liveSeen', 0); } }
    render();
  }
  // ---- Camera dropdown: USB cameras that are plugged in (and allowed before) + every camera the Mac sees ----
  const usbName = d => { const n = cameraName(d?.productName || ''); return n === 'Connected' ? (d?.manufacturerName ? `${d.manufacturerName} camera` : 'USB camera') : n; };
  async function fillCamPick() {
    const vids = WebcamCore.supported ? await web.listDevices() : [];
    // Chrome only reports USB cameras you allowed before AND that are plugged in now; a new one needs "Add USB camera…".
    const usb = CamCore.supported ? await navigator.usb.getDevices().catch(() => []) : [];
    const opts = [];
    if (cam.state === 'connected') opts.push(['usb', `${cameraName(cam.model)} (USB)`]);
    else if (usb.length) opts.push(['usb', `${usbName(usb[0])} (USB)`]);
    else if (camPick === 'usb' && store.get('camEverConnected', false)) opts.push(['usb', 'USB camera (not plugged in)']); // stays picked while unplugged or switched off
    // Before camera access is allowed, Chrome hides the names, so they show as one "Mac camera" entry.
    if (vids.length && vids.every(d => !d.label)) opts.push(['mac:', MACCAM]);
    else vids.forEach((d, i) => opts.push(['mac:' + d.deviceId, d.label || `Camera ${i + 1}`]));
    // the open camera (or the saved pick) must stay in the list
    const cur = src === 'mac' && webOn() ? 'mac:' + web.deviceId : camPick;
    if (cur.startsWith('mac') && !opts.some(o => o[0] === cur)) {
      const generic = opts.find(o => o[0] === 'mac:'); if (generic) generic[0] = cur; else opts.push([cur, web.label || MACCAM]);
    }
    if (CamCore.supported) opts.push(['usb:add', 'Add USB camera…']);
    ui.camPick.replaceChildren(...opts.map(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; }));
    ui.camPick.value = cur;
    // the saved Mac camera isn't here: show the first camera that is, without connecting it.
    // Never for the USB camera: unplugging it or switching it off must not flip Space Cam over to the Mac camera
    // (it did, and the A7 III then connected with no picture until a reload).
    if (ui.camPick.value !== cur && !take && cur !== 'usb') {
      const first = opts.find(o => o[0] !== 'usb:add');
      if (first && !(src === 'sony' && cam.state === 'connecting')) { camPick = first[0]; src = camPick.startsWith('mac') ? 'mac' : 'sony'; document.body.dataset.src = src; ui.camPick.value = camPick; }
    }
    renderCam();
  }
  ui.camPick.onchange = async () => { ui.camPick.blur();
    const next = ui.camPick.value;
    if (take) { ui.camPick.value = camPick; return toast('Stop recording first.', 'error'); }
    if (next === 'usb:add') {
      // Chrome's USB picker; choosing a camera connects it and makes it the picked camera
      ui.camPick.value = camPick;
      const prev = { camPick, src };
      if (webOn()) web.close();
      camPick = 'usb'; src = 'sony'; document.body.dataset.src = src; ui.preview.style.aspectRatio = '';
      await cam.connect({ pick: true });
      if (cam.state === 'connected') store.set('camPick', 'usb');
      else { camPick = prev.camPick; src = prev.src; document.body.dataset.src = src; }
      fillCamPick(); renderCam(); renderRec();
      return;
    }
    camPick = next; store.set('camPick', next);
    const nextSrc = next.startsWith('mac') ? 'mac' : 'sony';
    // release the camera you're leaving
    if (src === 'sony' && nextSrc === 'mac' && cam.state === 'connected') { store.set('camAuto', false); closeBig(); cam.disconnect(); }
    if (src === 'mac' && (nextSrc === 'sony' || next !== 'mac:' + web.deviceId)) { web.close(); if (nextSrc === 'sony') store.set('webOn', false); }
    src = nextSrc; document.body.dataset.src = src; ui.preview.style.aspectRatio = '';
    // picking a camera connects it straight away (the switch only turns the picked camera on and off)
    if (src === 'sony') camUserOff = false;
    await ui.connect.onclick();
    renderCam(); renderRec();
  };
  navigator.mediaDevices?.addEventListener?.('devicechange', () => fillCamPick());
  if (CamCore.supported) { navigator.usb.addEventListener('connect', () => fillCamPick()); navigator.usb.addEventListener('disconnect', () => fillCamPick()); }
  // After a reload the Mac camera comes back if it was on (camera access is remembered, so no prompt).
  // Turned off, or a hard reload (Cmd+Shift+R): it stays off.
  fillCamPick().then(() => { if (src === 'mac' && store.get('webOn', false) && !webOn() && WebcamCore.supported) ui.connect.onclick(); });

  function badge(el, kind, text) { el.textContent = text; el.className = 'sc-status' + (kind === 'off' ? '' : ' ' + kind); }
  // Sony bodies report a model code (ILCE-7M3); show the name people know next to it.
  const SONY_NAMES = { 'ILCE-7M3': 'α7 III', 'ILCE-7RM3': 'α7R III', 'ILCE-7RM3A': 'α7R IIIA', 'ILCE-7M4': 'α7 IV', 'ILCE-7RM4': 'α7R IV', 'ILCE-7RM4A': 'α7R IVA', 'ILCE-7RM5': 'α7R V', 'ILCE-7SM3': 'α7S III', 'ILCE-7C': 'α7C', 'ILCE-7CM2': 'α7C II', 'ILCE-7CR': 'α7CR', 'ILCE-9': 'α9', 'ILCE-9M2': 'α9 II', 'ILCE-1': 'α1', 'ILCE-6100': 'α6100', 'ILCE-6400': 'α6400', 'ILCE-6600': 'α6600', 'ILCE-6700': 'α6700', 'ZV-E10': 'ZV-E10', 'ZV-E1': 'ZV-E1', 'ILME-FX3': 'FX3', 'ILME-FX30': 'FX30' };
  function cameraName(code) {
    const c = String(code || '').trim(); if (!c) return 'Connected';
    const k = Object.keys(SONY_NAMES).find(k => c.toUpperCase().startsWith(k) && !/[A-Z0-9]/.test(c.toUpperCase()[k.length] || ''));
    return k ? `Sony ${SONY_NAMES[k]} · ${c}` : c;
  }

  // pedal card (keys live in the prompter's state; index.html exposes them)
  function renderPedal() {
    const n = window.spaceCamPedal?.count() || 0;
    badge(ui.cPedalState, n ? 'on' : 'off', n ? 'Ready' : 'Off');
    ui.cPedalSub.textContent = n ? `${n} button${n > 1 ? 's' : ''} set` : 'Pedal or clicker for the prompter';
    ui.cPedalBtn.querySelector('span').textContent = n ? 'Edit buttons' : 'Set up';
  }
  ui.cPedalBtn.onclick = e => window.spaceCamPedal?.open(e.currentTarget);
  window.addEventListener('spacecam-pedal', renderPedal);
  renderPedal();

  // Reconnect by itself after a reload (or when the camera is plugged back in), unless you pressed Disconnect.
  // Only the tab you're looking at reconnects by itself. Two Space Cam tabs (say the live site and localhost) would
  // otherwise take turns: each reconnect resets the USB, which drops the other tab, which reconnects, and so on.
  async function autoConnect(fromPlug = false) {
    if (src !== 'sony' || !store.get('camAuto', false) || cam.state === 'connected' || cam.state === 'connecting' || cam.state === 'unsupported') return;
    if (document.hidden) { document.addEventListener('visibilitychange', () => autoConnect(fromPlug), { once: true }); return; }
    if (!(await cam.hasPermittedDevice())) return;
    // After a reload macOS's camera service often grabs the camera for a moment, so keep trying for ~20 s.
    for (let i = 0; i < 10; i++) {
      if (!store.get('camAuto', false) || cam.state === 'connected' || document.hidden) return;
      if (cam.state !== 'connecting') await cam.connect({ pick: false, reset: i === 0 }); // a reset clears a half-open session (as in v1.0); only the visible tab does this, so two tabs can't loop
      if (cam.state === 'connected' || cam.lastErrorKind !== 'busy') return; // only 'busy' is worth retrying
      await new Promise(r => setTimeout(r, 2000));
    }
  }
  if (CamCore.supported) {
    autoConnect();
    navigator.usb.addEventListener('connect', () => setTimeout(() => autoConnect(true), 1200));
  }

  // focus
  let afHeld = false;
  async function afDown() { if (afHeld || ui.af.disabled) return; afHeld = true; ui.af.classList.add('held'); big?.af.classList.add('held'); await cam.afPress(); }
  async function afUp() { if (!afHeld) return; afHeld = false; ui.af.classList.remove('held'); big?.af.classList.remove('held'); await cam.afRelease(); }
  ui.af.addEventListener('pointerdown', afDown); ui.af.addEventListener('pointerup', afUp); ui.af.addEventListener('pointerleave', afUp);
  ui.step.value = store.get('mfStep', 1); ui.stepVal.textContent = ui.step.value;
  ui.step.oninput = () => { ui.stepVal.textContent = ui.step.value; store.set('mfStep', Number(ui.step.value)); };
  const CAM_DELAY_DEFAULT = -110;
  { // Camera start delay: added to the measured USB record-start time. Clap test 17 Nov 2026 (A7 III, C0079 vs Take_77):
    // the camera starts filming ~114 ms before it answers "OK", so the default is −110 ms.
    const sl = $('scSync'), sv = $('scSyncVal');
    sl.value = store.get('camDelayMs', CAM_DELAY_DEFAULT); sv.textContent = sl.value + ' ms';
    sl.oninput = () => { sv.textContent = sl.value + ' ms'; store.set('camDelayMs', Number(sl.value)); };
  }
  const focusBy = dir => { if (!ui.near.disabled) cam.focusStep(dir * Number(ui.step.value || 1)); };
  ui.near.onclick = () => focusBy(-1); ui.far.onclick = () => focusBy(1);

  // grid
  function setGrid(on) { document.body.classList.toggle('sc-grid-on', !!on); ui.grid.hidden = !on; ui.ccGrid.hidden = !on; ui.gridBtn.setAttribute('aria-pressed', String(on)); store.set('grid', on); document.querySelector('.sc-cs-grid')?.setAttribute('aria-pressed', String(on)); }
  ui.gridBtn.onclick = () => setGrid(ui.grid.hidden);
  setGrid(store.get('grid', false));

  // ---- Shooting assistant (assist-core.js): one tip at a time, top of the center, ✕ hides it for 5 min ----
  const assist = new AssistCore();
  let lastTip = null; const sendTip = () => { try { stageCamCh?.postMessage({ type: 'tip', tip: assistOn() && liveOn() ? lastTip : null }); } catch {} };
  const TIP_IC = {
    warn: '<path d="M12 3 2 20h20L12 3zm-1 6h2v6h-2zm0 8h2v2h-2z"/>',
    light: '<path d="M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM11 1h2v3h-2zm0 19h2v3h-2zM1 11h3v2H1zm19 0h3v2h-3zM4.2 5.6l1.4-1.4 2.1 2.1-1.4 1.4zm12.1 12.1 1.4-1.4 2.1 2.1-1.4 1.4zM4.2 18.4l2.1-2.1 1.4 1.4-2.1 2.1zM16.3 6.3l2.1-2.1 1.4 1.4-2.1 2.1z"/>',
    sound: '<path d="M4 9h4l5-4v14l-5-4H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z"/>',
    frame: '<path d="M3 3h6v2H5v4H3zm12 0h6v6h-2V5h-4zM3 15h2v4h4v2H3zm16 0h2v6h-6v-2h4z"/><circle cx="12" cy="12" r="3"/>',
    info: '<path d="M11 7h2v2h-2zm0 4h2v6h-2zm1-9a10 10 0 1 0 0 20 10 10 0 0 0 0-20z"/>',
  };
  const tipCard = h(`<div class="sc-assist-tip" role="status" aria-live="polite" hidden><span class="sc-assist-ic"><svg viewBox="0 0 24 24"></svg></span><span class="sc-assist-txt"></span><button type="button" class="sc-assist-x" aria-label="Hide this tip" title="Hide this tip for 5 minutes">✕</button></div>`);
  $('stage').append(tipCard);
  let tipId = null;
  assist.addEventListener('tip', e => {
    const t = e.detail; tipId = t?.id || null;
    lastTip = t ? { id: t.id, kind: t.kind, text: t.text } : null; sendTip();
    if (!t) { tipCard.hidden = true; return; }
    tipCard.className = 'sc-assist-tip k-' + t.kind;
    tipCard.querySelector('svg').innerHTML = TIP_IC[t.kind] || TIP_IC.info;
    tipCard.querySelector('.sc-assist-txt').textContent = t.text;
    tipCard.hidden = false;
  });
  tipCard.querySelector('.sc-assist-x').onclick = () => { if (tipId) assist.snooze(tipId); };
  const lightBtn = $('scAssistLight'), frameBtn = $('scAssistFrame'), assistDl = camSec.querySelector('.sc-assist-dl');
  const lightOn = () => !!store.get('assistLight', true);  // Lighting assistant: on by default (no download)
  const frameOn = () => !!store.get('assistFrame', false); // Framing assistant: off until you turn it on (needs the face detector)
  const assistOn = () => lightOn() || frameOn();
  async function renderAssist() {
    const on = assistOn();
    lightBtn?.setAttribute('aria-pressed', String(lightOn())); frameBtn?.setAttribute('aria-pressed', String(frameOn()));
    assist.light = lightOn(); assist.frame = frameOn();
    const ready = await AssistCore.faceReady();
    assistDl.hidden = ready || !frameOn(); // the download shows only once Framing assistant is on (and it isn't downloaded yet)
    if (!on) { tipCard.hidden = true; sendTip(); return; }
    if (ready && frameOn() && !assist.faceOn) assist.loadFace().catch(() => {});

  }
  // the first click on each switch ends its 'try me' glow (Lighting glows too, though it starts on)
  if (lightBtn) lightBtn.onclick = () => { store.set('assistLight', !lightOn()); store.set('triedLight', true); document.body.classList.add('sc-tried-light'); renderAssist(); };
  if (frameBtn) frameBtn.onclick = () => { store.set('assistFrame', !frameOn()); store.set('triedFrame', true); document.body.classList.add('sc-tried-frame'); renderAssist(); };
  { const b = assistDl.querySelector('.vs-dl-btn'), bar = assistDl.querySelector('.vs-dl-bar'), fill = bar.querySelector('i'), note = assistDl.querySelector('.vs-dl-note');
    b.onclick = async () => {
      b.disabled = true; bar.hidden = false; fill.style.width = '0%'; note.textContent = 'Downloading…';
      try { await AssistCore.downloadFace(p => { fill.style.width = Math.round(p * 100) + '%'; note.textContent = Math.round(p * 100) + '%'; });
        note.textContent = frameOn() ? 'Starting the face detector…' : ''; if (frameOn()) await assist.loadFace(); assistDl.hidden = true; }
      catch (e) { note.textContent = 'Download failed (' + (e?.message || e) + '). Try again.'; }
      b.disabled = false; bar.hidden = true;
    };
  }
  renderAssist();
  // look at the preview ~1.5×/s while it's on and a camera is live (a small copy of the preview, never the recording)
  setInterval(() => {
    if (!assistOn() || !liveOn() || document.hidden) { if ((!assistOn() || !liveOn()) && !tipCard.hidden) { tipCard.hidden = true; sendTip(); } return; }
    assist.recording = !!take;
    assist.analyze(src === 'mac' ? ui.vid : ui.img, { camera: src === 'mac' ? 'mac' : 'sony' });
  }, 650);

  // big floating preview (Document Picture-in-Picture)
  // ---- Camera settings mode: the script steps aside and the camera behind it comes forward (full, in colour) ----
  // Focus and, for USB cameras, ISO / shutter / aperture / white balance / exposure from the camera's own lists.
  // "Save and back to script" (or Esc) returns. Leaves by itself when the script scrolls, a take starts or the camera goes.
  const SET_NAMES = { iso: 'ISO', shutter: 'Shutter', aperture: 'Aperture', wb: 'White balance', ev: 'Exposure' };
  const BACK_IC = '<svg viewBox="0 0 24 24"><path d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z"/></svg>';
  const SAVE_IC = '<svg viewBox="0 0 24 24"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>';
  // one bar fixed to the bottom of the preview: title left · focus + exposure middle · Back / Save right
  const camSet = h(`<div class="sc-camset" hidden>
      <div class="sc-camset-head"><b>Camera settings</b><span></span></div>
      <div class="sc-camset-mid">
        <div class="sc-camset-focus"><span class="sc-cs-lab">Focus</span><div class="sc-cs-seg">
          <button type="button" class="sc-cs-near" title="Focus nearer (←)">◀</button><button type="button" class="sc-cs-af" title="Hold to autofocus (A)">AF</button><button type="button" class="sc-cs-far" title="Focus farther (→)">▶</button></div></div>
        <div class="sc-camset-opts"></div>
      </div>
      <span class="sc-modal-hint sc-cs-esc"><kbd>Esc</kbd> back</span>
      <button type="button" class="sc-cs-save">${BACK_IC}<span>Back</span></button>
    </div>`);
  $('stage').append(camSet);
  const csQ = sel => camSet.querySelector(sel), csOpts = csQ('.sc-camset-opts');
  let csDirty = false;
  const markDirty = () => { if (csDirty) return; csDirty = true; const b = csQ('.sc-cs-save'); b.classList.add('dirty'); b.innerHTML = `${SAVE_IC}<span>Save</span>`; b.title = 'Your changes are on the camera. Back to the prompter'; };
  { const af = csQ('.sc-cs-af'); af.addEventListener('pointerdown', e => { markDirty(); afDown(e); }); af.addEventListener('pointerup', afUp); af.addEventListener('pointerleave', afUp); }
  csQ('.sc-cs-near').onclick = () => { markDirty(); focusBy(-1); }; csQ('.sc-cs-far').onclick = () => { markDirty(); focusBy(1); };
  csQ('.sc-cs-save').onclick = () => closeBig();
  const camSetOn = () => document.body.classList.contains('sc-camset-on');
  // USB live view speed (Shovon, 11 Nov): 15 fps for the preview and behind the script, 24 while the Stage shows the
  // camera, and no limit in Camera settings (the camera's real rate, for focusing). The small Stage preview takes 10.
  const liveFps = () => camSetOn() ? 1000 : stageShowsCam() ? 24 : 15;
  setInterval(() => { if (cam.previewFps !== liveFps()) cam.previewFps = liveFps(); }, 1000);
  function openBig() {
    if (camSetOn()) return;
    if (take) return toast('Stop recording first.', 'error');
    if (!liveOn()) return;
    try { window.spaceCamPrompter?.pause(); } catch {}
    document.body.classList.add('sc-camset-on'); camSet.hidden = false;
    cam.previewFps = liveFps(); // Camera settings: no limit, the camera's real frame rate for focusing
    csDirty = false; { const b = csQ('.sc-cs-save'); b.classList.remove('dirty'); b.innerHTML = `${BACK_IC}<span>Back</span>`; b.title = 'Back to the prompter (Esc)'; }
    renderBigSettings(); fitCamSet(); requestAnimationFrame(fitCamSet);
    document.addEventListener('keydown', camSetKey, true);
  }
  function closeBig() {
    if (!document.body.classList.contains('sc-camset-on')) return;
    document.body.classList.remove('sc-camset-on'); document.querySelector('.sc-camset').hidden = true;
    cam.previewFps = liveFps(); // back to 15 (or 24 while the Stage shows the camera)
    document.removeEventListener('keydown', camSetKey, true);
  }
  // the camera gets its own 16:9 frame between the corner buttons and the settings panel, so nothing covers it
  function fitCamSet() {
    const cc = document.getElementById('scCenterCam');
    if (!document.body.classList.contains('sc-camset-on')) { if (cc) cc.style.cssText = cc.style.cssText.replace(/--cs-[^;]+;?/g, ''); return; }
    const st = $('stage'), bar = document.querySelector('.sc-camset');
    const W = st.clientWidth, H = st.clientHeight, top = 76, side = 28, gapBottom = 24;
    let w = W - side * 2;
    bar.style.setProperty('width', Math.round(w) + 'px', 'important'); // measure the bar at this width (it may wrap)
    const barH = bar.offsetHeight || 72;
    let hh = w * 9 / 16;
    const maxH = Math.max(120, H - top - barH - gapBottom);
    if (hh > maxH) { hh = maxH; w = hh * 16 / 9; bar.style.setProperty('width', Math.round(w) + 'px', 'important'); }
    const camTop = Math.round(top + (maxH - hh) / 2);
    cc.style.setProperty('--cs-w', Math.round(w) + 'px'); cc.style.setProperty('--cs-h', Math.round(hh) + 'px'); cc.style.setProperty('--cs-top', camTop + 'px');
    bar.style.setProperty('top', (camTop + Math.round(hh)) + 'px', 'important');
  }
  addEventListener('resize', fitCamSet);
  function camSetKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeBig(); } }
  function renderBigSettings() {
    if (!camSetOn()) return;
    const sony = src === 'sony';
    csQ('.sc-camset-focus').hidden = !sony || !cam.has('af');
    csQ('.sc-cs-near').disabled = csQ('.sc-cs-far').disabled = !cam.has('mf');
    const all = sony && cam.settings ? cam.settings() : {};
    const keys = Object.keys(SET_NAMES).filter(k => all[k]);
    csOpts.hidden = !keys.length;
    const canSet = sony && (keys.length > 0 || cam.has('af') || cam.has('mf'));
    camSet.querySelector('.sc-camset-head span').textContent = canSet ? 'Changes go to the camera right away.' : 'Check your framing. G for grid lines.';
    camSet.classList.toggle('sc-cs-simple', !canSet);
    if (csOpts.dataset.keys !== keys.join()) {
      csOpts.dataset.keys = keys.join();
      csOpts.replaceChildren(...keys.map(k => {
        const lab = h(`<label class="sc-cs-opt"><span>${k === 'wb' ? 'WB' : SET_NAMES[k]}</span><select class="sc-select" data-k="${k}"></select></label>`);
        const sel = lab.querySelector('select');
        sel.append(...all[k].choices.map(c => new Option(c, c)));
        sel.onchange = async () => {
          sel.disabled = true; const ok = await cam.setSetting(k, sel.value); sel.disabled = false; if (ok) markDirty();
          if (!ok) { toast(`The camera didn’t take that ${SET_NAMES[k].toLowerCase()} — some settings need the mode dial on M.`, 'error'); renderBigSettings(); }
        };
        return lab;
      }));
    }
    csOpts.querySelectorAll('select').forEach(sel => { const v = all[sel.dataset.k]; if (!v) return; sel.value = v.value; sel.disabled = !!v.readonly; sel.title = v.readonly ? 'The camera won’t change this right now (check the mode dial)' : ''; });
  }
  cam.addEventListener('info', () => renderBigSettings());
  // leaves when the script starts scrolling
  { const pb = document.getElementById('play'); if (pb) new MutationObserver(() => { if (pb.classList.contains('active')) closeBig(); }).observe(pb, { attributes: true, attributeFilter: ['class'] }); }
  ui.big.onclick = openBig;

  // ------------------------------------------------------------------ audio
  let micsSeen = null; // mic ids already in the list; a new one (just plugged in) gets picked by itself
  async function fillMics(e) {
    const devs = e?.detail?.devices || await audio.listDevices();
    const fresh = micsSeen ? devs.filter(d => d.id && d.id !== 'default' && d.id !== 'communications' && !micsSeen.has(d.id)) : [];
    if (devs.some(d => d.id)) micsSeen = new Set(devs.map(d => d.id));
    const same = ui.mic.options.length === devs.length && devs.every((d, i) => ui.mic.options[i].value === d.id && ui.mic.options[i].text === d.label);
    if (!same) {
      if (document.activeElement === ui.mic) { ui.mic.addEventListener('blur', () => fillMics(), { once: true }); } // open right now: rebuild the moment it closes
      else ui.mic.replaceChildren(...devs.map(d => new Option(d.label, d.id)));
    }
    const keep = audio.deviceId || store.get('micId', ''); // mic off: still show the mic you picked
    if (keep && devs.some(d => d.id === keep) && document.activeElement !== ui.mic) ui.mic.value = keep;
    if (fresh.length && !take && audio.state !== 'recording') { // a mic was just plugged in (e.g. a RØDE): use it
      const d = fresh[fresh.length - 1];
      store.set('micId', d.id);
      if (audio.state === 'ready') { await openMic(d.id); toast(`Switched to ${d.label}.`, 'ok'); }
      else { ui.mic.value = d.id; toast(`${d.label} found — Use it for this recording?`, 'ok', { action: { label: 'Use this mic', fn: () => { openRailTab('mic'); openMic(d.id); } } }); }
    }
  }
  audio.addEventListener('devices', fillMics);
  audio.addEventListener('state', e => renderMic());
  audio.addEventListener('error', e => micProblem(e.detail.message));
  let peakHold = -120, peakHoldT = 0, shown = -120, shownT = performance.now();
  const FLOOR = -50; // dB at the left edge; quiet room noise sits near the start instead of filling a third of the bar
  const toPct = db => Math.max(0, Math.min(100, (db - FLOOR) / -FLOOR * 100));
  audio.addEventListener('level', e => {
    const { clip } = e.detail;
    try { assist.audio({ rmsDb: e.detail.rmsDb, peakDb: e.detail.peakDb, clip }); } catch {}
    const now0 = performance.now(), dt = Math.min(0.1, (now0 - shownT) / 1000);
    // Calm meter: the bar follows loudness (RMS), rises quickly and falls slowly (~12 dB/s).
    const target = Math.max(e.detail.rmsDb, -120);
    recLevelDb = target; // loudness (RMS), not the peak: room-noise peaks read as talking and the mic dot blinked all the time
    shown = target > shown ? shown + (target - shown) * Math.min(1, dt * 18) : Math.max(target, shown - 12 * dt);
    shownT = now0;
    const peakDb = shown;
    const pct = toPct(peakDb);
    ui.meterFill.style.width = pct + '%'; ui.cFill.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    { const f = $('scRfFill'); if (f) { f.style.width = pct + '%'; f.classList.toggle('clip', clip); } } // pinned mini meter
    if (now0 - railDbT > 400) { railDbT = now0; const d = $('scRfDb'); if (d) d.textContent = (peakDb <= -119 ? '−∞' : Math.round(peakDb)) + ' dB'; const rd = $('scRfDot'); if (rd) rd.className = audio.state === 'recording' ? 'rec' : 'on'; renderRailTabs(peakDb); }
    // The thin marker shows real peaks (held 1.5 s), so you still see how close you get to clipping.
    const now = performance.now(), p = e.detail.peakDb;
    if (p > peakHold || now - peakHoldT > 1500) { peakHold = p; peakHoldT = now; }
    ui.meterPeak.style.left = ui.cPeak.style.left = toPct(peakHold) + '%';
    ui.db.textContent = peakHold <= -119 ? "−∞ dB" : `peak ${peakHold.toFixed(0)} dB`;
    ui.cDb.textContent = ui.db.textContent;
    ui.clip.classList.toggle('on', clip);
    msLevel(pct, toPct(peakHold), ui.db.textContent, clip);
    if (vclean.running) rawClip = clip; // Clean up voice on: the wave draws the cleaned sound (see vclean 'level')
    else pushWave(e.detail.peakDb, clip, e.detail.rmsDb);
  });

  // ---- live waveform: voice-memo style bars, newest on the right. Shows the mic is alive; the tag says if it's recording.
  // Height follows loudness in dB (not raw amplitude), so a quiet built-in laptop mic still shows clear bars:
  // silence is a row of dots, normal speech stands tall. Display only; the recording itself is untouched.
  const WAVE_N = 300, waveHist = new Float32Array(WAVE_N), waveClip = new Uint8Array(WAVE_N);
  const WAVE_FLOOR = -58, WAVE_TOP = -14; // dB that maps to a dot / to a full-height bar
  const waveVal = db => Math.max(0, Math.min(1, (db - WAVE_FLOOR) / (WAVE_TOP - WAVE_FLOOR)));
  let waveHead = 0, waveLast = 0, waveAcc = -120, waveClipAcc = 0, waveRmsMin = 0, waveNow = 0, waveNowClip = 0, waveWasRec = false;
  // Not recording: the shape stays put and only breathes with the level (a fixed, speech-like profile, tapered at the ends).
  const waveProfile = Float32Array.from({ length: WAVE_N }, (_, i) => {
    const x = i / (WAVE_N - 1), taper = Math.sin(Math.PI * x) ** 0.6;
    const n = Math.abs(Math.sin(i * 12.9898) * 43758.5453) % 1; // fixed pseudo-random, so it never moves
    return taper * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(i * 0.21) * Math.cos(i * 0.057)) * (0.6 + 0.4 * n));
  });
  // Room noise = the quiet level between words: the 10th percentile of loudness (RMS) over the last ~6 s.
  const NOISE_N = 150, noiseHist = new Float32Array(NOISE_N).fill(-120);
  let noiseHead = 0, noiseFilled = 0, noiseDb = null;
  const NOISY_DB = -50; // above this the room is noisy for voice recording
  const waves = [$('scWaveRail'), centerWave].map(el => {
    const tag = el.querySelector('.sc-wave-tag');
    const nz = document.createElement('span'); nz.className = 'sc-wave-noise'; el.append(nz);
    return { el, cv: el.querySelector('canvas'), tag, nz };
  });
  function pushWave(db, clip, rmsDb = -120) {
    waveAcc = Math.max(waveAcc, db); waveClipAcc |= clip ? 1 : 0;
    waveRmsMin = Math.min(waveRmsMin, rmsDb);
    const now = performance.now();
    if (now - waveLast < 40) return; // ~25 columns a second
    waveLast = now;
    const rec = audio.state === 'recording';
    if (rec && !waveWasRec) { waveHist.fill(0); waveClip.fill(0); } // the timeline starts when you press Record
    waveWasRec = rec;
    waveNow = waveNow * 0.5 + waveVal(waveAcc) * 0.5; waveNowClip = waveClipAcc;
    if (rec) { // recording: scroll, newest on the right
      waveHist[waveHead] = waveVal(waveAcc);
      waveClip[waveHead] = waveClipAcc;
      waveHead = (waveHead + 1) % WAVE_N;
    }
    msPush(waveVal(waveAcc), waveClipAcc); // Mic settings' big wave scrolls all the time, not only while recording
    waveAcc = -120; waveClipAcc = 0;
    noiseHist[noiseHead] = waveRmsMin; noiseHead = (noiseHead + 1) % NOISE_N; noiseFilled = Math.min(NOISE_N, noiseFilled + 1); waveRmsMin = 0;
    if (noiseFilled >= 25) { const s = Array.from(noiseHist.subarray(0, noiseFilled)).sort((a, b) => a - b); noiseDb = s[Math.floor(s.length * 0.1)]; }
    for (const w of waves) if (!w.el.hidden) drawLiveWave(w);
  }
  function drawLiveWave({ cv, nz }) {
    const dpr = window.devicePixelRatio || 1, W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
    if (!W || !H) return;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d'), rec = audio.state === 'recording';
    g.clearRect(0, 0, W, H);
    // rounded bars, 3px wide with 3px gaps; the quietest is a dot
    const bw = 3 * dpr, pitch = 6 * dpr, n = Math.min(WAVE_N, Math.floor((W + pitch - bw) / pitch));
    const x0 = W - ((n - 1) * pitch + bw), mid = H / 2, dot = bw, live = Math.min(1, waveNow * 1.25);
    for (let i = 0; i < n; i++) {
      // recording: the newest n columns of the timeline. Not recording: the still profile scaled by the live level.
      const k = (waveHead - n + i + WAVE_N) % WAVE_N;
      const v = rec ? waveHist[k] : live * waveProfile[Math.round(i * (WAVE_N - 1) / Math.max(1, n - 1))];
      const h = Math.max(dot, v * H), x = x0 + i * pitch;
      g.fillStyle = rec && waveClip[k] ? '#E5484D' : v > 0.02 ? (rec ? 'rgba(255,255,255,.92)' : 'rgba(255,255,255,.6)') : 'rgba(255,255,255,.32)';
      g.beginPath(); g.roundRect(x, mid - h / 2, bw, h, bw / 2); g.fill();
    }
    if (!rec && waveNowClip) { g.fillStyle = '#E5484D'; g.fillRect(0, 0, dpr * 3, H); g.fillRect(W - dpr * 3, 0, dpr * 3, H); } // clipping right now: red edges
    if (noiseDb !== null) {
      const noisy = noiseDb > NOISY_DB;
      nz.textContent = `${vclean.running ? 'Noise after cleanup' : 'Room noise'} ${noiseDb <= -119 ? '−∞' : '−' + Math.abs(Math.round(noiseDb))} dB`; // plain white: the Shooting assistant tells you if the room is noisy
      nz.classList.remove('noisy');
    } else nz.textContent = '';
  }
  function renderWave() {
    const on = audio.state !== 'off', rec = audio.state === 'recording';
    for (const w of waves) {
      w.el.hidden = !on;
      w.el.classList.toggle('rec', rec);
      w.tag.querySelector('b').textContent = (rec ? 'Recording audio' : 'Mic on · not recording') + (vclean.running ? ' · cleaned' : '');
      if (on) drawLiveWave(w);
    }
    document.body.classList.toggle('sc-wave-on', on);
    if (!on) { waveHist.fill(0); waveClip.fill(0); noiseHist.fill(-120); noiseFilled = 0; noiseDb = null; }
  }

  // ---- Clean up voice (voice-clean-core.js) ----
  // Switch on + engine downloaded + mic on → a second, cleaned copy of the mic runs live: the wave and the room-noise
  // number show the cleaned sound (silence = a flat row of dots), and Listen plays it in the headphones to test the
  // strength. The recording itself stays the raw mic (crash-safe WAV); the take is cleaned when it is saved.
  const vclean = new VoiceClean();
  let rawClip = false, listenOn = false, origOn = false;
  vclean.addEventListener('level', e => pushWave(e.detail.peakDb, rawClip, e.detail.rmsDb));
  const cleanOn = () => !!store.get('cleanVoice', false);
  const cleanSet = () => ({ ...CLEAN_DEFAULTS, ...store.get('cleanSet', {}) }); // the sliders (voice-polish.js CLEAN_DEFAULTS)
  const cleanSw = $('scCleanSw'), cleanBox = $('scCleanBox'), cleanDl = document.querySelector('.sc-clean-dl');
  const listenBtn = $('scCleanListen'), origBtn = $('scCleanOrig');
  const cleanQ = sel => document.querySelectorAll('.sc-cset ' + sel); // Clean up voice controls in the Mic tab + Polish in Mic settings
  const cleanVal = (k, v) => k === 'warmth' ? (v > 0 ? '+' : '') + v : v + '%';
  // put the stored values into every control (sliders, Rumble switch, Hum / Loudness lists)
  function showCleanSet() {
    const s = cleanSet();
    cleanQ('input[data-k]').forEach(i => { i.value = s[i.dataset.k]; document.querySelector(`.sc-cset [data-v="${i.dataset.k}"]`).textContent = cleanVal(i.dataset.k, s[i.dataset.k]); });
    cleanQ('select[data-k]').forEach(x => { x.value = s[x.dataset.k] == null ? '' : String(s[x.dataset.k]); });
    cleanQ('button[data-k]').forEach(b => b.setAttribute('aria-pressed', String(!!s[b.dataset.k])));
  }
  const saveCleanSet = patch => { const s = { ...cleanSet(), ...patch }; store.set('cleanSet', s); vclean.setSettings(s); showCleanSet(); };
  cleanQ('input[data-k]').forEach(i => i.oninput = () => saveCleanSet({ [i.dataset.k]: +i.value }));
  cleanQ('select[data-k]').forEach(x => x.onchange = () => { x.blur(); saveCleanSet({ [x.dataset.k]: x.value === '' ? null : +x.value }); });
  cleanQ('button[data-k]').forEach(b => b.onclick = () => saveCleanSet({ [b.dataset.k]: !cleanSet()[b.dataset.k] }));
  { const rb = document.querySelector('.sc-polish .sc-clean-reset'); // quiet reset: no message, the link says "Done ✓" for a moment
    rb.onclick = () => { store.set('cleanSet', {}); saveCleanSet({}); rb.textContent = 'Done ✓'; clearTimeout(rb._t); rb._t = setTimeout(() => { rb.textContent = 'Reset to default'; }, 1200); }; }
  showCleanSet();
  const resetNoise = () => { noiseHist.fill(-120); noiseFilled = 0; noiseDb = null; };
  let cleanChain = Promise.resolve();
  const renderClean = () => (cleanChain = cleanChain.then(renderClean_, () => {}));
  async function renderClean_() {
    const ready = await VoiceClean.ready(), on = cleanOn(), micOn = audio.state !== 'off' && !!audio.stream;
    cleanSw.setAttribute('aria-pressed', String(on));
    cleanBox.hidden = !on || !ready; cleanDl.hidden = !on || ready;
    { const pol = document.querySelector('.sc-polish'), off = document.querySelector('.sc-ms-off');
      if (pol && off) { pol.hidden = !on || !ready; off.hidden = on && ready;
        off.querySelector('p').textContent = on && !ready ? 'Download Clean up voice in the Mic tab first (34 MB, once).' : 'Polish (rumble, hum, EQ, de-ess, dynamics, loudness) works together with Clean up voice.';
        off.querySelector('.sc-ms-on').hidden = on; } }
    const want = on && ready && micOn;
    if (!want) listenOn = origOn = false;
    if (vclean.running && (!want || vclean.stream !== audio.stream)) { await vclean.stop(); resetNoise(); }
    if (want && !vclean.running) {
      try { await vclean.start(audio.stream, { set: cleanSet(), listen: listenOn }); resetNoise(); }
      catch (e) { toast('Clean up voice could not start: ' + (e?.message || e), 'error'); }
    }
    vclean.setBypass(origOn);
    listenBtn.disabled = false; origBtn.disabled = !listenOn; // Listen with the mic off turns the mic on first
    const HP = '<svg viewBox="0 0 24 24" class="sc-ic" aria-hidden="true"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3.5" y="14" width="4" height="6" rx="1.5"/><rect x="16.5" y="14" width="4" height="6" rx="1.5"/></svg>';
    const AB = '<svg viewBox="0 0 24 24" class="sc-ic" aria-hidden="true"><path d="M7 7h11l-3-3M17 17H6l3 3"/></svg>';
    listenBtn.setAttribute('aria-pressed', String(listenOn)); listenBtn.innerHTML = HP + `<span>${listenOn ? 'Stop listening' : 'Listen'}</span>`;
    origBtn.setAttribute('aria-pressed', String(origOn)); origBtn.innerHTML = AB + `<span>${origOn ? 'Hear finished' : 'Hear original'}</span>`;
    listenBtn.title = vclean.running ? '' : 'Turns the mic on and plays the finished sound in your headphones';
    try { if (micSetOn()) msInfo(); } catch {} // the window's label ("Original sound" / "Cleaned + polished") at once
    { const box = document.querySelector('.sc-ms-btns'); // the same pair in Microphone settings
      if (box) { box.hidden = !on || !ready;
        [[listenBtn, '.sc-ms-listen'], [origBtn, '.sc-ms-orig']].forEach(([src, sel]) => { const b = box.querySelector(sel); b.innerHTML = src.innerHTML; b.disabled = src.disabled; b.setAttribute('aria-pressed', src.getAttribute('aria-pressed')); }); } }
    renderWave();
  }
  cleanSw.onclick = () => { store.set('cleanVoice', !cleanOn()); renderClean(); };
  listenBtn.onclick = async () => {
    listenOn = !listenOn; if (!listenOn) origOn = false;
    if (listenOn && !store.get('cleanHeadphonesTold', false)) { store.set('cleanHeadphonesTold', true); toast('Use headphones — through the speakers the mic hears itself and howls.', ''); }
    if (listenOn && audio.state === 'off') { await openMic(); if (audio.state === 'off') listenOn = false; } // the mic's 'state' event starts the monitor
    vclean.setListen(listenOn); renderClean();
  };
  origBtn.onclick = () => { origOn = !origOn; renderClean(); };
  { const b = cleanDl.querySelector('.vs-dl-btn'), bar = cleanDl.querySelector('.vs-dl-bar'), fill = bar.querySelector('i'), note = cleanDl.querySelector('.vs-dl-note');
    b.onclick = async () => {
      b.disabled = true; bar.hidden = false; fill.style.width = '0%'; note.textContent = 'Downloading…';
      try { await VoiceClean.download(p => { fill.style.width = Math.round(p * 100) + '%'; note.textContent = Math.round(p * 100) + '%'; }); note.textContent = ''; renderClean(); }
      catch (e) { note.textContent = 'Download failed (' + (e?.message || e) + '). Try again.'; }
      b.disabled = false; bar.hidden = true;
    };
  }
  audio.addEventListener('state', () => renderClean());
  renderClean();
  // On save: the cleaned WAV, or null (switch was off, engine missing, or it failed: then the raw sound is saved as before)
  async function cleanedWav(t, wav, onP) {
    if (!t.clean) return null;
    if (!(await VoiceClean.ready())) { toast('Clean up voice isn’t downloaded yet, so this take was saved without it.', 'error'); return null; }
    try { return (await VoiceClean.cleanFile(wav, t.cleanSet || cleanSet(), onP)).blob; }
    catch (e) { toast('Could not clean up the voice, so it was saved without it: ' + (e?.message || e), 'error'); return null; }
  }
  const origMp3Name = n => n.replace(/\.mp3$/i, '') + '_original.mp3';

  // ---- Mic settings: a window over the script, like Camera settings (27 Nov 2026). Left: a big live wave, the level
  // meter and what the mic is; right: Clean up voice + Polish (moved here from the Mic tab). Set the sound, press
  // Back (or Esc), record. Leaves by itself when a take starts.
  const micSet = h(`<div class="sc-micset" hidden role="dialog" aria-label="Microphone settings">
      <div class="sc-ms-head"><div class="sc-ms-title"><b>Microphone settings</b><span class="sc-ms-dev"></span></div>
        <span class="sc-modal-hint"><kbd>Esc</kbd> back</span><button type="button" class="sc-cs-save sc-ms-back" title="Back to the prompter (Esc)">${BACK_IC}<span>Back</span></button></div>
      <div class="sc-ms-body">
        <div class="sc-ms-left">
          <div class="sc-ms-wave"><canvas></canvas><span class="sc-ms-tag"></span></div>
          <div class="sc-clean-btns sc-ms-btns"><button type="button" class="btn sc-ms-listen" data-help="Hear the finished sound (cleanup + polish) in your headphones. Use headphones: through the speakers the mic hears itself."></button><button type="button" class="btn sc-ms-orig" data-help="While listening: switch between the finished and the original sound to compare."></button></div>
          <div class="sc-ms-meter"><div class="sc-ms-bar"><i></i><b></b></div><div class="sc-ms-read"><span class="sc-ms-db">Mic off</span><span class="sc-ms-clip">Too loud</span></div>
            <div class="sc-ms-scale"><span>−50</span><span>−24</span><span>−12</span><span>−6</span><span>0 dB</span></div></div>
          <div class="sc-ms-info"></div>
          <p class="sc-ms-tip">Talk at your normal recording volume. The bar should sit around −12 dB, with peaks never reaching 0. Turn the mic's gain up or down to get there, then set Clean up voice by ear with Listen.</p>
        </div>
        <div class="sc-ms-right"></div>
      </div>
    </div>`);
  $('stage').append(micSet);
  // Clean up voice itself (switch, Noise removal, Background, Listen) stays in the Mic tab; Polish lives in here
  const msPolishOff = h(`<div class="sc-ms-off"><b>Polish</b><p>Polish (rumble, hum, EQ, de-ess, dynamics, loudness) works together with Clean up voice.</p><button type="button" class="btn sc-ms-on">Turn on Clean up voice</button></div>`);
  micSet.querySelector('.sc-ms-right').append(document.querySelector('.sc-polish'), msPolishOff);
  msPolishOff.querySelector('.sc-ms-on').onclick = () => { if (!cleanOn()) cleanSw.click(); };
  const msQ = s => micSet.querySelector(s), msCv = msQ('.sc-ms-wave canvas');
  const micSetOn = () => document.body.classList.contains('sc-micset-on');
  const MS_N = 260, msHist = new Float32Array(MS_N), msClip = new Uint8Array(MS_N); let msHead = 0;
  // called by pushWave (~25 times a second) with the same loudness the small waves use (cleaned when Clean up voice runs)
  function msPush(v, clip) {
    msHist[msHead] = v; msClip[msHead] = clip ? 1 : 0; msHead = (msHead + 1) % MS_N;
    if (micSetOn()) msDraw();
  }
  function msDraw() {
    const dpr = window.devicePixelRatio || 1, W = Math.round(msCv.clientWidth * dpr), H = Math.round(msCv.clientHeight * dpr);
    if (!W || !H) return;
    if (msCv.width !== W || msCv.height !== H) { msCv.width = W; msCv.height = H; }
    const g = msCv.getContext('2d'); g.clearRect(0, 0, W, H);
    const bw = 3 * dpr, pitch = 5 * dpr, n = Math.min(MS_N, Math.floor((W + pitch - bw) / pitch)), x0 = W - ((n - 1) * pitch + bw), mid = H / 2;
    g.fillStyle = 'rgba(255,255,255,.08)'; g.fillRect(0, mid - dpr / 2, W, dpr); // the silence line
    for (let i = 0; i < n; i++) {
      const k = (msHead - n + i + MS_N) % MS_N, v = msHist[k], hh = Math.max(bw, v * H * 0.92);
      g.fillStyle = msClip[k] ? '#E5484D' : v > 0.02 ? 'rgba(255,255,255,.9)' : 'rgba(255,255,255,.28)';
      g.beginPath(); g.roundRect(x0 + i * pitch, mid - hh / 2, bw, hh, bw / 2); g.fill();
    }
  }
  // called by the mic's level handler: meter, readout, clip warning
  function msLevel(pct, peakPct, text, clip) {
    if (!micSetOn()) return;
    msQ('.sc-ms-bar i').style.width = pct + '%'; msQ('.sc-ms-bar b').style.left = peakPct + '%';
    msQ('.sc-ms-db').textContent = text; msQ('.sc-ms-clip').classList.toggle('on', clip);
  }
  function msInfo() {
    const on = audio.state !== 'off';
    msQ('.sc-ms-dev').textContent = on ? (audio.deviceLabel || 'Microphone') : msTurning ? 'Mic off — turning it on…' : 'Mic off — switch it on in the Mic tab';
    msQ('.sc-ms-tag').textContent = !on ? 'Mic off' : vclean.running ? (origOn ? 'Original sound' : 'Cleaned + polished') : 'Mic sound (Clean up voice off)';
    const nz = noiseDb == null ? '…' : noiseDb <= -119 ? '−∞ dB' : Math.round(noiseDb) + ' dB';
    msQ('.sc-ms-info').innerHTML = [
      ['Sample rate', on ? (audio.sampleRate / 1000) + ' kHz' : '—'], ['Channels', on ? (audio.channels > 1 ? 'Stereo' : 'Mono') : '—'],
      [vclean.running ? 'Noise after cleanup' : 'Room noise', on ? nz : '—'], ['Saved as', cleanOn() ? 'Cleaned MP3 + original' : 'MP3'],
    ].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  }
  let msTimer = 0, msTurning = false;
  async function openMicSet() {
    if (micSetOn()) return;
    if (take) return toast('Stop recording first.', 'error');
    closeBig();
    try { window.spaceCamPrompter?.pause(); } catch {}
    document.body.classList.add('sc-micset-on'); micSet.hidden = false;
    document.addEventListener('keydown', micSetKey, true);
    msInfo(); msDraw(); msTimer = setInterval(msInfo, 1000);
    if (audio.state === 'off') { msTurning = true; msInfo(); try { await openMic(); } finally { msTurning = false; msInfo(); } }
    renderClean();
  }
  function closeMicSet() {
    if (!micSetOn()) return;
    document.body.classList.remove('sc-micset-on'); micSet.hidden = true;
    document.removeEventListener('keydown', micSetKey, true); clearInterval(msTimer);
  }
  function micSetKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMicSet(); } }
  msQ('.sc-ms-back').onclick = closeMicSet;
  // Listen / Hear original in here are the same buttons as in the Mic tab (renderClean_ keeps both pairs alike)
  msQ('.sc-ms-listen').onclick = () => listenBtn.click(); msQ('.sc-ms-orig').onclick = () => origBtn.click();
  $('scMicSet').onclick = openMicSet;
  function renderMic() {
    const on = audio.state !== 'off';
    renderRailTabs(on ? undefined : null);
    { const f = $('scRfFill'), d = $('scRfDb'); if (!on && f) { f.style.width = '0%'; d.textContent = 'Mic off'; $('scRfDot').className = ''; } }
    ui.micOn.hidden = on; ui.mic.hidden = !on; ui.meterWrap.hidden = !on;
    ui.micState.textContent = audio.state === 'recording' ? 'Recording' : on ? 'Ready' : 'Off';
    ui.micState.className = 'sc-state' + (audio.state === 'recording' ? ' rec' : on ? ' on' : '');
    ui.mic.disabled = audio.state === 'recording';
    badge(ui.cMicState, audio.state === 'recording' ? 'rec' : on ? 'on' : 'off', audio.state === 'recording' ? 'Recording' : on ? 'Ready' : 'Off');
    ui.cMicSub.textContent = on ? audio.deviceLabel : 'Any mic your Mac sees';
    ui.micOff.hidden = !on;
    if (!on) { ui.cFill.style.clipPath = 'inset(0 100% 0 0)'; ui.cPeak.style.left = '0%'; ui.cDb.textContent = 'Mic off'; }
    ui.cPeak.hidden = !on;
    ui.cMicBtn.querySelector('span').textContent = on ? 'Disconnect' : 'Connect mic';
    $('scMicNote').hidden = on; $('scMicTip').hidden = !on;
    ui.cMicBtn.classList.toggle('primary', !on);
    ui.cMicBtn.disabled = audio.state === 'recording';
    renderWave();
  }
  async function openMic(id) {
    const want = id ?? store.get('micId', '');
    let ok = false;
    console.log('[Space Cam] opening mic:', want || 'default');
    try { ok = await audio.open(want); } catch (e) { micProblem('Could not open the microphone: ' + (e?.message || e)); }
    if (ok) { store.set('micId', audio.deviceId); store.set('micAuto', true); }
    else console.warn('[Space Cam] mic did not open:', want, [...ui.mic.options].map(o => o.text));
    await fillMics(); // the list shows the mic that is really open (or the one you picked, if none is)
    renderRec();
  }
  ui.micOn.onclick = () => openMic();
  // Voice scroll (index.html) listens through the mic picked here, not the Mac's default: hand it the live track
  window.spaceCamMic = () => { const t = audio.stream?.getAudioTracks()[0]; return t && t.readyState === 'live' ? { track: t, label: audio.deviceLabel || t.label || 'your mic' } : null; };
  async function closeMic() {
    if (take || audio.state === 'recording') return toast('Stop recording first.', 'error');
    store.set('micAuto', false); await audio.close(); renderMic(); renderRec(); // on purpose: no message
  }
  ui.cMicBtn.onclick = () => (audio.state !== 'off' ? closeMic() : openMic());
  ui.micOff.onclick = closeMic;
  ui.mic.onchange = () => { ui.mic.blur(); openMic(ui.mic.value); }; // the list closes and lets go of the focus ring
  if (!AudioCore.supported) { ui.micOn.disabled = ui.cMicBtn.disabled = true; ui.micOn.querySelector('span').textContent = ui.cMicBtn.querySelector('span').textContent = 'Audio needs Chrome'; }
  renderMic();
  // Re-open the mic automatically if permission was already given in an earlier visit.
  if (store.get('micAuto', false) && AudioCore.supported) navigator.permissions?.query({ name: 'microphone' }).then(p => { if (p.state === 'granted') openMic(); }).catch(() => {});

  // save folder (File System Access), remembered in IndexedDB
  const idb = {
    db: null,
    async open() { if (this.db) return this.db; this.db = await new Promise((res, rej) => { const r = indexedDB.open('spaceCam', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); return this.db; },
    async get(k) { const db = await this.open(); return new Promise(res => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }); },
    async set(k, v) { const db = await this.open(); return new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = res; }); },
  };
  let folder = null;
  async function folderOk(ask) {
    if (!folder) return false;
    let p = await folder.queryPermission({ mode: 'readwrite' });
    if (p === 'prompt' && ask) { try { p = await folder.requestPermission({ mode: 'readwrite' }); } catch {} }
    return p === 'granted';
  }
  // Save location: shows where takes go (Downloads, or the chosen folder's name); the small pencil changes it.
  async function renderFolder() {
    const ok = await folderOk(false), row = $('scFolderRow');
    ui.folderName.textContent = folder ? folder.name : 'Downloads';
    row.classList.toggle('needs-ok', !!folder && !ok);
    row.title = !folder ? 'Takes go to your Downloads folder. Click to choose another folder.' : ok ? 'Takes are saved in this folder. Click to choose another.' : 'Click to allow Space Cam to save here again';
  }
  async function pickFolder() {
    if (!window.showDirectoryPicker) return toast('Choosing a folder needs Chrome or Edge.', 'error');
    try { folder = await showDirectoryPicker({ id: 'spacecam-takes', mode: 'readwrite' }); await idb.set('folder', folder); store.set('folderChoice', 'folder'); }
    catch (e) { if (e?.name !== 'AbortError') toast('Could not use that folder: ' + (e?.message || e), 'error'); }
    renderFolder(); flushWaiting();
  }
  let leftSet = null, rightSet = null; // set by the panel blocks below; used by the edge handles and the swipe
  // Peek a hidden side panel: touching the screen edge slides it in over the script; it goes as soon as the mouse is
  // clearly outside the panel's area. (Checked on every mouse move rather than on 'mouseleave': the panel slides in,
  // so a quick mouse could leave before it ever entered, and the panel used to stay out.)
  function railPeek(rail, edge, side) {
    const cls = side === 'left' ? 'sc-left-peek' : 'sc-right-peek', hiddenCls = side === 'left' ? 'sc-left-hidden' : 'sc-right-hidden';
    const peek = on => document.body.classList.toggle(cls, on);
    edge.addEventListener('mouseenter', () => { if (document.body.classList.contains(hiddenCls)) peek(true); });
    document.addEventListener('pointermove', e => {
      if (!document.body.classList.contains(cls)) return;
      if (document.querySelector('.sc-modal, .sc-saved, #pedal-panel.show')) return; // a popup opened from the panel: leave it alone
      const w = rail.offsetWidth, out = side === 'left' ? e.clientX > w + 12 : e.clientX < innerWidth - w - 12;
      if (out) peek(false);
    });
    return peek;
  }
  // Left panel can be hidden for more prompter width: « at its top hides it, the » tab on the left edge brings it back.
  // Remembered between visits. The prompter re-fits its text to the new width (it listens for resize).
  {
    const lr = $('left-rail');
    if (lr) {
      const hideBtn = h(`<button type="button" class="sc-rail-hide" title="Hide this panel" aria-label="Hide the left panel"><svg viewBox="0 0 24 24"><path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg></button>`);
      // while hidden, the brand stays: logo + "Space Cam" + version, with » to bring the panel back
      const showTab = h(`<button type="button" class="sc-rail-show" title="Show takes and scripts" aria-label="Show the left panel"><img class="sc-rs-logo" alt=""><span class="sc-rs-text"><b>Space Cam</b><small class="sc-rs-ver"></small></span><svg viewBox="0 0 24 24"><path d="M8.59 16.59L10 18l6-6-6-6-1.41 1.41L13.17 12z"/></svg></button>`);
      const syncBrand = () => { const lg = lr.querySelector('.brand-logo'); if (lg) showTab.querySelector('.sc-rs-logo').src = lg.src; showTab.querySelector('.sc-rs-ver').textContent = ($('build-meta')?.textContent || '').trim(); };
      lr.append(hideBtn); document.body.append(showTab);
      // Hidden panel: touching the LEFT EDGE of the screen peeks it in over the script (no layout change); it goes
      // as soon as the mouse leaves it. Clicking the corner header pins it back (normal layout). The header itself
      // doesn't react to hover, so it's easy to click.
      const edge = h(`<div class="sc-rail-edge" aria-hidden="true"></div>`); document.body.append(edge);
      const peek = railPeek(lr, edge, 'left');
      const setLeft = hidden => {
        if (hidden) syncBrand();
        peek(false);
        document.body.classList.toggle('sc-left-hidden', hidden);
        store.set('leftHidden', hidden);
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize'))); setTimeout(() => window.dispatchEvent(new Event('resize')), 330);
      };
      hideBtn.onclick = () => setLeft(true); leftSet = setLeft;
      // The logo and the "Space Cam" name hide/show the panel. (No link to shovonix.dev: Chrome would bring that tab
      // to the front and pull focus away from Space Cam; a page can't open a tab in the background.)
      $('brand-home-btn')?.addEventListener('click', () => setLeft(true));
      showTab.onclick = () => setLeft(false);
      if (store.get('leftHidden', true)) { setLeft(true); setTimeout(syncBrand, 500); } // first visit: left panel closed; version text fills in a moment after load
    }
  }
  // Right panel can be hidden too: » at the end of its tab row hides it; the gear at the top right (or the right
  // screen edge, to peek) brings it back. Remembered between visits.
  {
    const rr = $('right-rail'), tabsRow = rr?.querySelector('.sc-tabs');
    if (rr && tabsRow) {
      const hideR = h(`<button type="button" class="sc-rhide" title="Hide this panel" aria-label="Hide the right panel"><svg viewBox="0 0 24 24"><path d="M8.59 16.59L10 18l6-6-6-6-1.41 1.41L13.17 12z"/></svg></button>`);
      const head = h(`<div class="sc-rhead"><b>Controls</b><button type="button" class="sc-help-btn" title="How to use Space Cam" aria-label="How to use Space Cam">?</button></div>`); head.append(hideR); tabsRow.before(head); // own row, like the left panel's header
      head.querySelector('.sc-help-btn').onclick = () => openGuide();
      const gear = h(`<button type="button" class="sc-rshow" title="Show the controls" aria-label="Show the right panel"><svg viewBox="0 0 24 24" class="sc-tool-ic"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg></button>`);
      const GEAR_SVG = gear.innerHTML;
      document.body.append(gear);
      const edgeR = h(`<div class="sc-rail-edge sc-rail-edge-r" aria-hidden="true"></div>`); document.body.append(edgeR);
      const peekR = railPeek(rr, edgeR, 'right');
      const setRight = hidden => {
        peekR(false);
        document.body.classList.toggle('sc-right-hidden', hidden);
        store.set('rightHidden', hidden);
        gear.title = hidden ? 'Show the controls' : 'Hide the controls'; gear.setAttribute('aria-label', gear.title); gear.classList.toggle('on', !hidden);
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize'))); setTimeout(() => window.dispatchEvent(new Event('resize')), 330);
      };
      hideR.onclick = () => setRight(true);
      gear.onclick = () => setRight(false); rightSet = setRight; // the gear shows only while the panel is hidden
      setRight(!!store.get('rightHidden', false)); // also sets the gear's look and label
    }
  }
  // ---- Phone (narrow screens): the script takes the whole screen; the side panels are drawers over it ----
  {
    const phoneQ = matchMedia('(max-width: 760px), (pointer: coarse) and (max-width: 1366px)'); // phones and tablets (touch, up to iPad Pro size)
    const applyPhone = () => {
      const on = phoneQ.matches;
      document.body.classList.toggle('sc-phone', on);
      if (on) { leftSet?.(true); rightSet?.(true); } // start with both drawers closed
    };
    applyPhone(); phoneQ.addEventListener('change', applyPhone);
    // tap the script (or anywhere outside an open drawer) to close it
    $('stage').addEventListener('pointerdown', e => {
      if (!document.body.classList.contains('sc-phone')) return;
      if (e.target.closest('.sc-stage-tools, #bottombar, .sc-assist-tip')) return;
      if (!document.body.classList.contains('sc-left-hidden')) leftSet?.(true);
      if (!document.body.classList.contains('sc-right-hidden')) rightSet?.(true);
    }, true);
    // swipe in from the left edge = left panel, from the right edge = right panel
    let sw = null;
    document.addEventListener('touchstart', e => {
      if (!document.body.classList.contains('sc-phone') || e.touches.length !== 1) { sw = null; return; }
      const x = e.touches[0].clientX, w = innerWidth;
      sw = x < 28 ? { side: 'left', x, y: e.touches[0].clientY } : x > w - 28 ? { side: 'right', x, y: e.touches[0].clientY } : null;
    }, { passive: true });
    document.addEventListener('touchmove', e => {
      if (!sw) return;
      const dx = e.touches[0].clientX - sw.x, dy = Math.abs(e.touches[0].clientY - sw.y);
      if (dy > 60) { sw = null; return; } // a vertical scroll, not a swipe
      if (sw.side === 'left' && dx > 50) { leftSet?.(false); sw = null; }
      else if (sw.side === 'right' && dx < -50) { rightSet?.(false); sw = null; }
    }, { passive: true });
    // opening one drawer closes the other
    new MutationObserver(() => {
      if (!document.body.classList.contains('sc-phone')) return;
      const l = !document.body.classList.contains('sc-left-hidden'), r = !document.body.classList.contains('sc-right-hidden');
      if (l && r) (document.body.dataset.lastOpen === 'left' ? leftSet : rightSet)?.(true); // close the one that was open before
      document.body.dataset.lastOpen = r ? 'right' : l ? 'left' : '';
    }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
  // Focus mode + full screen (top right, next to Clear markers):
  //  - Focus: closes both side panels; click again to open both. Two icons for the two states.
  //  - Full screen: the whole page goes full screen with both panels closed (the Space Cam box and the gear stay, to
  //    open them); leaving full screen puts the panels back the way they were.
  {
    const B = document.body, isH = c => B.classList.contains(c);
    const SV = (d, extra = '') => `<svg viewBox="0 0 24 24" class="sc-tool-ic"${extra}>${d}</svg>`;
    const IC_FOCUS_OFF = SV('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M8.5 4v16M15.5 4v16"/>');
    const IC_FOCUS_ON = SV('<rect x="3" y="4" width="18" height="16" rx="2.5"/>'); // frame with no sidebars = only the script
    const IC_FS = SV('<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/>');
    const IC_FS_EXIT = SV('<path d="M9 4v4a1 1 0 0 1-1 1H4M20 9h-4a1 1 0 0 1-1-1V4M15 20v-4a1 1 0 0 1 1-1h4M4 15h4a1 1 0 0 1 1 1v4"/>');
    const tools = document.querySelector('.sc-stage-tools'), fsBtn = $('fullscreen-btn');
    const focusBtn = h(`<button type="button" class="icon-btn sc-focus-btn"></button>`);
    if (tools && fsBtn) tools.insertBefore(focusBtn, fsBtn);
    // Dark / light: one button between Focus and Full screen. Sun = switch to light, moon = switch to dark.
    // The light colours are made in index.html (the script after the main <style>); the Stage window stays black.
    const IC_SUN = SV('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>');
    const IC_MOON = SV('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>');
    const themeBtn = h(`<button type="button" class="icon-btn sc-theme-btn"></button>`);
    if (tools && fsBtn && !window.spaceCamApp) tools.insertBefore(themeBtn, fsBtn); // the Mac app is dark only: no button
    const renderTheme = () => {
      const light = document.documentElement.getAttribute('data-theme') === 'light';
      themeBtn.innerHTML = light ? IC_MOON : IC_SUN;
      themeBtn.title = light ? 'Dark mode' : 'Light mode'; themeBtn.setAttribute('aria-label', themeBtn.title);
    };
    themeBtn.onclick = () => {
      const light = document.documentElement.getAttribute('data-theme') !== 'light';
      if (light) document.documentElement.setAttribute('data-theme', 'light'); else document.documentElement.removeAttribute('data-theme');
      store.set('theme', light ? 'light' : 'dark'); renderTheme();
    };
    renderTheme();
    const bothHidden = () => isH('sc-left-hidden') && isH('sc-right-hidden');
    const renderTools = () => {
      const on = bothHidden();
      focusBtn.innerHTML = on ? IC_FOCUS_ON : IC_FOCUS_OFF;
      focusBtn.title = on ? 'Show both panels' : 'Focus mode: hide both panels'; focusBtn.setAttribute('aria-label', focusBtn.title);
      focusBtn.setAttribute('aria-pressed', String(on));
      const fs = !!document.fullscreenElement;
      if (fsBtn) { fsBtn.innerHTML = fs ? IC_FS_EXIT : IC_FS; fsBtn.title = fs ? 'Exit full screen (F)' : 'Full screen (F)'; fsBtn.setAttribute('aria-label', fsBtn.title); }
    };
    focusBtn.onclick = () => { const hide = !bothHidden(); leftSet?.(hide); rightSet?.(hide); renderTools(); };
    let beforeFs = null;
    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement) { beforeFs = { l: isH('sc-left-hidden'), r: isH('sc-right-hidden') }; leftSet?.(true); rightSet?.(true); }
      else if (beforeFs) { leftSet?.(beforeFs.l); rightSet?.(beforeFs.r); beforeFs = null; }
      renderTools();
    });
    new MutationObserver(renderTools).observe(B, { attributes: true, attributeFilter: ['class'] });
    renderTools();
  }
  // Your own app icon: click exactly on the logo (top left, or in the collapsed Space Cam box) → popup → Change icon
  // picks an image from this device, centre-cropped to a square, saved in this browser only. The "Space Cam" name and
  // its font never change. Use default puts the original back. (A Space-apps-wide feature: same behaviour everywhere.)
  {
    const lr = $('left-rail'), mainLogo = lr?.querySelector('.brand-logo');
    if (mainLogo) {
      const DEFAULT_LOGO = mainLogo.getAttribute('src');
      const favLink = document.querySelector('link[rel="icon"]'), DEFAULT_FAV = favLink?.getAttribute('href');
      const applyLogo = () => {
        const custom = store.get('customLogo', null);
        document.querySelectorAll('.brand-logo, .sc-rs-logo').forEach(img => { img.src = custom || DEFAULT_LOGO; });
        if (favLink) favLink.href = custom || DEFAULT_FAV;
        document.body.classList.toggle('sc-custom-logo', !!custom);
      };
      const toSquare = file => new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file), img = new Image();
        img.onload = () => {
          const n = 256, side = Math.min(img.naturalWidth, img.naturalHeight);
          const c = document.createElement('canvas'); c.width = c.height = n;
          c.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, n, n);
          URL.revokeObjectURL(url); resolve(c.toDataURL('image/png'));
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file isn’t an image Chrome can read.')); };
        img.src = url;
      });
      const openIconPopup = () => {
        const custom = store.get('customLogo', null);
        let pending = null; // picked but not saved yet
        const m = modal(`
          <div class="sc-modal-head"><div class="sc-modal-title">Make it yours</div><button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button></div>
          <div class="sc-icon-pop">
            <button type="button" class="sc-icon-pick" aria-label="Choose a new icon" title="Choose a new icon"><img class="sc-icon-prev" alt="Current icon" src="${esc(custom || DEFAULT_LOGO)}"><span class="sc-icon-edit">${ICON.rename}</span></button>
            <div class="sc-icon-txt"><p class="sc-icon-thanks">Thanks for using Space Cam!</p><p class="sc-icon-free">It’s free for everyone, always. It will never be paid. So go ahead and make it feel like your own.</p><p class="sc-icon-how">Click the icon to pick your logo or a photo, then press Save.</p><p class="sc-icon-contact">Found a bug or something not working? Email me at <a href="mailto:shovonix@gmail.com?subject=Space%20Cam%20feedback">shovonix@gmail.com</a> and I’ll fix it. And if you like Space Cam, tell me too. It really inspires me to build more tools like this.</p><p class="sc-icon-copy">© Shovonix</p></div>
          </div>
          <div class="sc-modal-row"><button type="button" class="btn ghost sc-icon-reset" ${custom ? '' : 'hidden'}>Revert to original icon</button><button type="button" class="btn primary sc-icon-save">Save</button></div>
          <input type="file" accept="image/*" class="sc-icon-file" hidden>`);
        const fileIn = m.wrap.querySelector('.sc-icon-file'), prev = m.wrap.querySelector('.sc-icon-prev'), reset = m.wrap.querySelector('.sc-icon-reset');
        m.wrap.querySelector('.sc-icon-pick').onclick = () => fileIn.click();
        fileIn.onchange = async () => {
          const f = fileIn.files?.[0]; if (!f) return;
          try { pending = await toSquare(f); prev.src = pending; reset.hidden = false; }
          catch (e) { toast(e.message || 'Could not use that image.', 'error'); }
          fileIn.value = '';
        };
        m.wrap.querySelector('.sc-icon-save').onclick = () => {
          if (pending) { store.set('customLogo', pending); applyLogo(); toast('Icon saved.', 'ok'); }
          m.close();
        };
        reset.onclick = () => { store.set('customLogo', null); applyLogo(); m.close(); toast('Back to the Space Cam icon.', 'ok'); }; // instant
      };
      // only the logo itself opens it, and only while the left panel is open (closed or focus mode: the small box just opens the panel)
      document.addEventListener('click', e => {
        const img = e.target.closest?.('#left-rail .brand-logo');
        if (!img || document.body.classList.contains('sc-left-hidden')) return;
        e.preventDefault(); e.stopPropagation(); openIconPopup();
      }, true);
      applyLogo();
      setTimeout(applyLogo, 600); // the collapsed box copies the logo a moment after load
    }
  }
  // localhost (testing) marker, used by test hooks and a few localhost-only styles
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) document.body.classList.add('sc-local');
  // "+" next to Scripts: blank New script popup to paste a script
  { const nb = $('new-script-btn'); if (nb) { nb.innerHTML = '<svg viewBox="0 0 24 24"><path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/></svg>'; nb.title = 'New script'; nb.setAttribute('aria-label', 'New script'); } }
  // the "Two screens" note left the left panel; the same help shows when you hover Connect stage
  { const db = $('display-btn'); if (db) { db.removeAttribute('title'); db.dataset.help = 'Opens the Stage window for your prompter screen (second display). It shows the mirrored view the camera reads; this window stays readable.'; } }
  $('scFolderRow').onclick = async () => {
    if (folder && !(await folderOk(false))) { await folderOk(true); renderFolder(); flushWaiting(); return; }
    pickFolder();
  };

  // First Record without a save folder: ask once. With a folder, every take (MP3 + video) is written straight
  // into it, no browser save boxes. Downloads stays possible (Chrome may then ask per file, if set to).
  function askSaveLocation() {
    return new Promise(resolve => {
      let done = false;
      const finish = v => { if (done) return; done = true; resolve(v); };
      const m = modal(`
        <div class="sc-modal-head"><div class="sc-modal-title">Where should takes be saved?</div><button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button></div>
        <p class="sc-modal-p">Pick a folder once and every take (MP3 audio, and video from a Mac camera) is saved there automatically, with no save boxes. You can change it any time under Save location, top left.</p>
        <p class="sc-modal-p" style="color:var(--fg-dim);font-size:12.5px">Downloads works too, but if Chrome is set to ask where to save each file, you'll get a save box per file.</p>
        <div class="sc-modal-row"><button type="button" class="btn ghost sc-use-dl">Use Downloads</button><button type="button" class="btn primary sc-pick">Choose folder</button></div>`,
        { onClose: () => finish('cancel') });
      m.wrap.querySelector('.sc-use-dl').onclick = () => { store.set('folderChoice', 'downloads'); finish('ok'); m.close(); };
      m.wrap.querySelector('.sc-pick').onclick = async () => {
        if (!window.showDirectoryPicker) { toast('Choosing a folder needs Chrome or Edge.', 'error'); return; }
        try { folder = await showDirectoryPicker({ id: 'spacecam-takes', mode: 'readwrite' }); await idb.set('folder', folder); }
        catch (e) { if (e?.name !== 'AbortError') toast('Could not use that folder: ' + (e?.message || e), 'error'); return; }
        store.set('folderChoice', 'folder'); renderFolder(); finish('ok'); m.close();
      };
      m.wrap.querySelector('.sc-pick').focus();
    });
  }
  idb.get('folder').then(f => { folder = f || null; renderFolder(); syncTakesWithFolder(); }).catch(() => renderFolder());

  // Cards follow the folder: a take whose files are all gone from its folder (deleted or moved in Finder) loses its
  // card. Only checks when Chrome already allows the folder (never prompts). Takes not in a folder are left alone.
  let syncing = false;
  async function syncTakesWithFolder() {
    if (syncing || take) return;
    syncing = true;
    try {
      const gone = [];
      for (const t of takes) {
        const names = [t.audio === 'folder' && t.name, t.video === 'folder' && t.videoName].filter(Boolean);
        if (!names.length || t.saving) continue;
        const dir = (await idb.get('dir:' + t.id).catch(() => null)) || folder;
        if (!dir) continue;
        let p; try { p = await dir.queryPermission({ mode: 'readwrite' }); } catch { continue; }
        if (p !== 'granted') continue;
        let left = 0;
        for (const n of names) { try { await dir.getFileHandle(n); left++; } catch (e) { if (e?.name !== 'NotFoundError') left++; } }
        const browserCopy = t.audio === 'kept' || t.video === 'kept' || t.audio === 'browser' || t.video === 'browser';
        if (!left && !browserCopy) gone.push(t);
      }
      if (gone.length) {
        gone.forEach(t => idb.set('thumb:' + t.id, null).catch(() => {}));
        takes = takes.filter(t => !gone.includes(t)); saveTakes(); renderTakes();
      }
    } finally { syncing = false; }
  }
  window.addEventListener('focus', () => syncTakesWithFolder());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncTakesWithFolder(); });

  // a file name not yet used in that folder: Name.wav, Name-2.wav, ...
  async function freeName(dir, name) {
    const exists = n => dir.getFileHandle(n).then(() => true, () => false);
    if (!(await exists(name))) return name;
    const m = name.match(/^(.*?)(\.[^.]+)?$/);
    for (let k = 2; k < 100; k++) { const n = `${m[1]}-${k}${m[2] || ''}`; if (!(await exists(n))) return n; }
    return name;
  }

  // ------------------------------------------------------------------ takes
  let takes = store.get('takes', []);
  let take = null, timer = null, wake = null, busy = false;
  const saveTakes = () => store.set('takes', takes.slice(-200));

  // Take_1, Take_2 … one counter that never goes back, so names never repeat in Downloads
  function nextNo() {
    const used = takes.filter(t => !t.demo && t.series === 'st').reduce((m, t) => Math.max(m, t.no || 0), 0);
    const n = Math.max(used, store.get('takeCounter', 0)) + 1;
    store.set('takeCounter', n);
    return n;
  }

  const ICON = {
    play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
    rename: '<svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75zM20.71 7.04a1 1 0 000-1.41l-2.34-2.34a1 1 0 00-1.41 0l-1.83 1.83 3.75 3.75z"/></svg>',
    del: '<svg viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>',
    save: '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>',
    download: '<svg viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>',
    video: '<svg viewBox="0 0 24 24"><path d="M17 10.5V7a1 1 0 00-1-1H4a1 1 0 00-1 1v10a1 1 0 001 1h12a1 1 0 001-1v-3.5l4 4v-11l-4 4z"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>',
    folder: '<svg viewBox="0 0 24 24"><path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/></svg>',
    swap: '<svg viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75zM20.71 7.04a1 1 0 000-1.41l-2.34-2.34a1 1 0 00-1.41 0l-1.83 1.83 3.75 3.75z"/></svg>',
    copy: '<svg viewBox="0 0 24 24"><path d="M16 1H4a2 2 0 00-2 2v14h2V3h12V1zm3 4H8a2 2 0 00-2 2v14a2 2 0 002 2h11a2 2 0 002-2V7a2 2 0 00-2-2zm0 16H8V7h11v14z"/></svg>',
    info: '<svg viewBox="0 0 24 24"><path d="M11 7h2v2h-2zm0 4h2v6h-2zm1-9a10 10 0 100 20 10 10 0 000-20zm0 18a8 8 0 110-16 8 8 0 010 16z"/></svg>',
  };
  const takeLabel = t => t.label || (t.recovered ? 'Recovered take' : (t.shoot ? `${t.shoot} · ` : '') + `Take ${pad(t.no)}`);
  const hhmm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const fullDate = d => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) + ` · ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  // Audio records as WAV (crash-safe) and leaves Space Cam as MP3. A take already saved keeps its own extension.
  const outExt = t => ((t.audio === 'folder' || t.audio === 'saved') && /\.[a-z0-9]+$/i.exec(t.name || '')?.[0]) || '.mp3';
  const safeFileName = (label, t) => {
    const base = label.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().replace(/\.(wav|mp3)$/i, '').slice(0, 80) || `Take-${pad(t.no || 0)}`;
    return base + outExt(t);
  };
  const toMp3Name = n => n.replace(/\.wav$/i, '') + '.mp3';
  const isWav = f => /\.wav$/i.test(f?.name || '') || f?.type === 'audio/wav';
  // WAV → MP3 (320 kbps) in a worker, so the page stays responsive. Long takes take a little while.
  // How much to cut off the start of a Sony take's audio so it lines up with the camera clip: the USB command time
  // measured at record start, plus the camera's own start delay (Camera tab). Mac-camera takes are already in sync.
  const syncTrimMs = t => (t && t.camera ? Math.round((t.camLagMs || 0) + (t.camDelayMs ?? store.get('camDelayMs', CAM_DELAY_DEFAULT)))
    : -(t?.avShiftMs || 0)); // negative: silence in front (capture-card takes: the HDMI picture is ~50 ms late, so the sound moves later too)
  function wavToMp3(file, skipMs = 0, onProgress = null) {
    return new Promise((resolve, reject) => {
      const w = new Worker(new URL('./mp3-encode.worker.js' + V, import.meta.url));
      w.onmessage = e => {
        const m = e.data;
        if (m.ev === 'progress') onProgress?.(m.p);
        else { w.terminate(); m.ev === 'done' ? resolve(m.blob) : reject(new Error(m.message)); }
      };
      w.onerror = e => { w.terminate(); reject(new Error(e.message || 'MP3 encoder failed')); };
      w.postMessage({ file, kbps: 320, skipMs });
    });
  }
  async function writeToFolder(dir, name, blob) {
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(blob); await w.close();
  }
  async function saveBlobAs(blob, name, desc, mime, ext) {
    if (window.showSaveFilePicker) {
      const h = await showSaveFilePicker({ suggestedName: name, types: [{ description: desc, accept: { [mime]: [ext] } }] });
      await writeToFolderHandle(h, blob); return h.name;
    }
    downloadBlob(blob, name); return name;
  }
  async function writeToFolderHandle(h, blob) { const w = await h.createWritable(); await w.write(blob); await w.close(); }
  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  t_ids();
  function t_ids() { takes.forEach(t => { if (!t.id) t.id = 't' + (t.startedAt || Date.now()).toString(36) + Math.random().toString(36).slice(2, 6); }); }

  // Where a take's audio lives right now: { file } or { missing: true }
  async function takeFile(t) {
    if (t.audio === 'browser' || t.audio === 'sample' || t.audio === 'kept') { try { return { file: await audio.getStoredFile(t.name) }; } catch { return { missing: true }; } }
    if (t.audio === 'folder') {
      const dir = (await idb.get('dir:' + t.id)) || folder;
      if (!dir) return { missing: true };
      let p = await dir.queryPermission({ mode: 'readwrite' });
      if (p === 'prompt') { try { p = await dir.requestPermission({ mode: 'readwrite' }); } catch {} }
      if (p !== 'granted') return { denied: true };
      try { return { file: await (await dir.getFileHandle(t.name)).getFile(), dir }; } catch { return { missing: true }; }
    }
    return { missing: true };
  }

  // small popup used for play / rename / delete
  function modal(inner, { wide = false, take = false, onClose = null } = {}) {
    const wrap = h(`<div class="sc-modal"><div class="sc-modal-card${wide ? ' sc-modal-wide' : ''}${take ? ' sc-modal-take' : ''}" role="dialog" aria-modal="true">${inner}</div></div>`);
    const close = () => { onClose?.(); wrap.querySelectorAll('audio').forEach(a => { a.pause(); if (a.src) URL.revokeObjectURL(a.src); }); wrap.remove(); document.removeEventListener('keydown', onKey, true); };
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });
    wrap.querySelectorAll('[data-close]').forEach(b => (b.onclick = close));
    document.addEventListener('keydown', onKey, true);
    document.body.append(wrap);
    return { wrap, close };
  }
  // ---- How to use: the ? beside "Controls" opens a short guide, one step per page ----
  function openGuide() {
    const steps = [
      ['Connect camera and mic', 'Open the <b>Camera</b> tab on the right and turn the camera on: a Sony over USB-C (set to PC Remote) or the Mac camera. Then open <b>Mic</b> and pick your microphone. The meter moves when you talk.'],
      ['Add your script', 'Click <b>Add script</b> at the bottom and paste your text. Press <b>Space</b> or Play to scroll it. Tap any word to continue from there. Speed, size and spacing are in the <b>Prompter</b> tab.'],
      ['Record', 'Press <b>R</b> or the Record button. Camera, mic and prompter start together. Press R again to stop. Each take is saved as Take_1, Take_2… in Downloads or the folder you chose bottom left.'],
      ['Prompter screen', 'Click <b>Connect stage</b> to open the Stage window and drag it onto the screen in front of the lens (the teleprompter). Press <b>F</b> there for full screen.'],
      ['Keys', '<span class="sc-guide-keys"><span><b>Space</b> play / pause</span><span><b>Space ×2</b> previous paragraph</span><span><b>R</b> record / stop</span><span><b>F</b> full screen (Stage)</span><span><b>hold A</b> autofocus</span><span><b>← →</b> focus near / far</span><span><b>G</b> grid lines</span><span><b>Esc</b> leave Camera settings</span></span>']
    ];
    let i = 0;
    const m = modal(`
      <div class="sc-modal-head"><div class="sc-modal-title">How to use Space Cam</div><button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button></div>
      <div class="sc-guide"><div class="sc-guide-n"></div><div class="sc-guide-t"></div><p class="sc-modal-p sc-guide-p"></p><div class="sc-guide-dots"></div></div>
      <div class="sc-modal-row"><button type="button" class="btn ghost sc-guide-back">Back</button><button type="button" class="btn primary sc-guide-next">Next</button></div>`);
    const q = c => m.wrap.querySelector(c), back = q('.sc-guide-back'), next = q('.sc-guide-next');
    const show = () => {
      q('.sc-guide-n').textContent = (i + 1) + ' / ' + steps.length;
      q('.sc-guide-t').textContent = steps[i][0];
      q('.sc-guide-p').innerHTML = steps[i][1];
      q('.sc-guide-dots').innerHTML = steps.map((_, j) => `<i${j === i ? ' class="on"' : ''}></i>`).join('');
      back.style.visibility = i ? '' : 'hidden';
      next.textContent = i === steps.length - 1 ? 'Done' : 'Next';
    };
    back.onclick = () => { if (i) { i--; show(); } };
    next.onclick = () => { if (i < steps.length - 1) { i++; show(); } else m.close(); };
    show(); next.focus();
  }
  // ---- Feedback: the shared Space feedback form (one form for every Space app, inbox at shovonix.dev/feedback) ----
  {
    const FB = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'http://localhost:8788/feedback' : 'https://shovonix.dev/feedback';
    // own quiet row above the bottom line ("Space Cam v… © shovonix")
    const cr = document.querySelector('#left-rail .copyright');
    if (cr) cr.before(h(`<button type="button" class="sc-fb-btn sc-fb-row" title="Send feedback to Shovon"><svg viewBox="0 0 24 24" class="sc-ic" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12z"/></svg>Send feedback</button>`));
    let loading = null;
    const loadFb = () => loading ||= new Promise((ok, fail) => {
      if (window.SpaceFeedback) return ok();
      const s = document.createElement('script'); s.src = FB + '/widget.js'; s.crossOrigin = 'anonymous';
      s.onload = ok; s.onerror = () => { loading = null; s.remove(); fail(); }; document.head.append(s);
    });
    document.addEventListener('click', e => {
      const b = e.target.closest('.sc-fb-btn'); if (!b) return;
      e.preventDefault(); e.stopPropagation();
      loadFb().then(() => window.SpaceFeedback.open({ app: 'Space Cam', version: window.APP_VERSION || (document.querySelector('.sc-copy-txt')?.textContent.match(/v[\d.]+[^©]*/)?.[0].trim() || '') }))
        .catch(() => toast("Feedback needs the internet. Try again when you're online."));
    });
  }
  // ---- Account (optional): email + 6-digit code, settings follow you to every Mac. Engine: account-core.js ----
  // Mac app only for now: the account server (shovonix.dev/account) isn't set up yet.
  if (window.spaceCamApp) {
    const cr = document.querySelector('#left-rail .copyright');
    const row = h(`<button type="button" class="sc-acc-row"></button>`);
    const fbRow = document.querySelector('#left-rail .sc-fb-row');
    if (fbRow) fbRow.before(row); else if (cr) cr.before(row);
    let A = null;
    const core = () => (A ? Promise.resolve(A) : import('./account-core.js' + V).then(m => (A = m.AccountCore)));
    const renderRow = () => {
      const s = A?.session;
      row.innerHTML = s?.email
        ? `<span class="sc-acc-av">${esc(s.email[0].toUpperCase())}</span><span class="sc-acc-txt"><span class="sc-acc-mail">${esc(s.email)}</span><span class="sc-acc-sub">Settings synced</span></span>`
        : `<svg viewBox="0 0 24 24" class="sc-ic" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg><span class="sc-acc-txt"><span>Sign in</span><span class="sc-acc-sub">Keep your settings on every Mac</span></span>`;
      row.title = s?.email ? 'Your account' : 'Sign in to keep your settings on all your devices';
    };
    const reloadForPrefs = () => { try { sessionStorage.setItem('spaceCamPrefsReload', '1'); } catch {} location.reload(); };

    // sign-in popup: email → code. welcome = first launch of the Mac app (with "Continue without an account")
    function openSignIn({ welcome = false } = {}) {
      const m = modal(`
        ${welcome ? `<div class="sc-acc-hello"><img class="sc-acc-logo" alt=""><div class="sc-modal-title sc-acc-big">Welcome to Space Cam</div><p class="sc-modal-p">Camera, mic and prompter in one window. Free for everyone, always.</p></div>` : ''}
        <div class="sc-modal-head"><div class="sc-modal-title">Keep your settings on every Mac</div>${welcome ? '' : '<button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button>'}</div>
        <div class="sc-acc-step1">
          <p class="sc-modal-p">Sign up with your email. No password: a 6-digit code is sent to your email.</p>
          <input class="sc-modal-input sc-acc-email" type="email" placeholder="you@example.com" autocomplete="email" spellcheck="false" aria-label="Email">
          <label class="sc-acc-news"><input type="checkbox" class="sc-acc-newsbox"> Send me Space Cam news (a few emails a year)</label>
          <div class="sc-acc-err" role="alert"></div>
          <button type="button" class="btn primary sc-acc-send">Send code</button>
          ${welcome ? '<button type="button" class="btn ghost" data-close>Continue without an account</button>' : ''}
          <p class="sc-acc-fine">Your email is only used for your account and, if you tick the box, Space Cam news. Recordings and scripts never leave your Mac.</p>
        </div>
        <div class="sc-acc-step2" hidden>
          <p class="sc-modal-p">Check your email. A code was sent to <b class="sc-acc-to"></b></p>
          <input class="sc-modal-input sc-acc-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" aria-label="6-digit code">
          <div class="sc-acc-err" role="alert"></div>
          <button type="button" class="btn primary sc-acc-verify">Sign in</button>
          <p class="sc-acc-fine">Didn't get it? <button type="button" class="sc-acc-link sc-acc-again">Send again</button> · <button type="button" class="sc-acc-link sc-acc-back">Change email</button></p>
        </div>`, { onClose: () => store.set('accountAsked', true) });
      m.wrap.querySelector('.sc-modal-card').classList.add('sc-acc-card');
      const logo = m.wrap.querySelector('.sc-acc-logo'); if (logo) logo.src = document.querySelector('.brand-logo')?.src || '';
      const q = c => m.wrap.querySelector(c), email = q('.sc-acc-email'), code = q('.sc-acc-code');
      const err = (step, t) => { m.wrap.querySelector(step + ' .sc-acc-err').textContent = t || ''; };
      const busy = (b, on, label) => { b.disabled = on; b.textContent = label; };
      const send = async () => {
        const e = email.value.trim(); err('.sc-acc-step1', '');
        if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e)) { err('.sc-acc-step1', "That email doesn't look right."); email.focus(); return; }
        const b = q('.sc-acc-send'); busy(b, true, 'Sending…');
        try { await (await core()).requestCode(e); q('.sc-acc-to').textContent = e; q('.sc-acc-step1').hidden = true; q('.sc-acc-step2').hidden = false; code.value = ''; code.focus(); }
        catch (x) { err('.sc-acc-step1', x.message); }
        busy(b, false, 'Send code');
      };
      const verify = async () => {
        const c = code.value.replace(/\D/g, ''); err('.sc-acc-step2', '');
        if (c.length !== 6) { err('.sc-acc-step2', 'Type the 6 digits from the email.'); code.focus(); return; }
        const b = q('.sc-acc-verify'); busy(b, true, 'Signing in…');
        try {
          const r = await (await core()).verify(email.value.trim(), c, q('.sc-acc-newsbox').checked);
          m.close(); renderRow();
          if (r.changed) { toast('Signed in. Loading your settings…'); setTimeout(reloadForPrefs, 900); }
          else toast('Signed in. Your settings are saved to your account.', 'ok');
        } catch (x) { err('.sc-acc-step2', x.message); busy(b, false, 'Sign in'); }
      };
      q('.sc-acc-send').onclick = send;
      email.onkeydown = e => { if (e.key === 'Enter') send(); };
      q('.sc-acc-verify').onclick = verify;
      code.oninput = () => { code.value = code.value.replace(/\D/g, '').slice(0, 6); if (code.value.length === 6) verify(); };
      code.onkeydown = e => { if (e.key === 'Enter') verify(); };
      q('.sc-acc-again').onclick = () => { q('.sc-acc-step2').hidden = true; q('.sc-acc-step1').hidden = false; send(); };
      q('.sc-acc-back').onclick = () => { q('.sc-acc-step2').hidden = true; q('.sc-acc-step1').hidden = false; email.focus(); };
      setTimeout(() => email.focus(), 50);
    }

    // signed in: what's synced, news on/off, sign out, delete account
    async function openAccount() {
      const a = await core(), s = a.session;
      const m = modal(`
        <div class="sc-modal-head"><div class="sc-modal-title">Your account</div><button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button></div>
        <p class="sc-modal-p">${esc(s.email)}</p>
        <div class="sc-acc-box"><b>Synced</b>: prompter text size, speed, spacing and reading line, mirror and flip, pedal keys, voice scroll, shooting assistant, grid, camera start delay, your own app icon.<span>Not synced: recordings, scripts, and which mic, camera and folder you use (they're different on every Mac).</span></div>
        <label class="sc-acc-news"><input type="checkbox" class="sc-acc-newsbox"${s.news ? ' checked' : ''}> Send me Space Cam news (a few emails a year)</label>
        <div class="sc-modal-row"><button type="button" class="btn ghost danger-text sc-acc-del">Delete account</button><button type="button" class="btn ghost sc-acc-out">Sign out</button></div>`);
      const q = c => m.wrap.querySelector(c);
      q('.sc-acc-newsbox').onchange = e => a.setNews(e.target.checked).catch(x => { e.target.checked = !e.target.checked; toast(x.message); });
      q('.sc-acc-out').onclick = async () => { await a.signOut(); m.close(); renderRow(); toast('Signed out. Your settings stay on this Mac.', 'ok'); };
      q('.sc-acc-del').onclick = async () => {
        if (!(await window.spaceCamConfirm('Delete your account?', `${s.email} and the settings saved with it are deleted from the server. Settings on this Mac stay. This can't be undone.`, 'Delete account'))) return;
        try { await a.deleteAccount(); m.close(); renderRow(); toast('Account deleted.', 'ok'); } catch (x) { toast(x.message); }
      };
    }

    row.onclick = () => (A?.signedIn ? openAccount() : openSignIn());
    core().then(a => {
      renderRow();
      let reloaded = false; try { reloaded = sessionStorage.getItem('spaceCamPrefsReload') === '1'; sessionStorage.removeItem('spaceCamPrefsReload'); } catch {}
      if (a.signedIn) a.refresh().then(r => { renderRow(); if (r.changed && !reloaded) reloadForPrefs(); }).catch(() => {});
      // send changed settings now and then, and when the window is hidden or closed
      setInterval(() => a.push().catch(() => {}), 60e3);
      addEventListener('visibilitychange', () => { if (document.hidden) a.push().catch(() => {}); });
      // Mac app, first launch: welcome + optional sign-up
      if (window.spaceCamApp && !a.signedIn && !store.get('accountAsked', false)) setTimeout(() => openSignIn({ welcome: true }), 600);
    }).catch(() => renderRow());
    renderRow();
  }
  // Shared confirm popup (also used by the prompter's script delete): resolves true on the red button, false otherwise
  window.spaceCamConfirm = (title, text, okLabel = 'Delete') => new Promise(resolve => {
    let done = false; const finish = v => { if (!done) { done = true; resolve(v); } };
    const m = modal(`
      <div class="sc-modal-head"><div class="sc-modal-title">${esc(title)}</div><button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button></div>
      <p class="sc-modal-p">${esc(text)}</p>
      <div class="sc-modal-row"><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary danger sc-ok">${esc(okLabel)}</button></div>`, { onClose: () => finish(false) });
    const ok = m.wrap.querySelector('.sc-ok'); ok.focus();
    ok.onclick = () => { finish(true); m.close(); };
  });
  // ---- What's new: once after each deploy (and on a click on the version under the logo) ----
  {
    let changes = null; try { changes = JSON.parse(document.getElementById('sc-changes')?.textContent || 'null'); } catch {}
    const build = (document.querySelector('script[src*="studio.js?v="]')?.getAttribute('src') || '').split('?v=')[1] || '';
    const li = a => (a || []).map(x => `<li>${esc(x)}</li>`).join('');
    const showNew = () => {
      if (!changes || !((changes.added || []).length + (changes.fixed || []).length)) return;
      const ver = ($('build-meta')?.textContent || '').trim();
      const m = modal(`
        <div class="sc-modal-head"><div class="sc-modal-title">What's new${ver && ver !== '—' ? ' in ' + esc(ver) : ''}</div><button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button></div>
        ${(changes.added || []).length ? `<div class="sc-new-h">Added</div><ul class="sc-new-list">${li(changes.added)}</ul>` : ''}
        ${(changes.fixed || []).length ? `<div class="sc-new-h">Fixed</div><ul class="sc-new-list">${li(changes.fixed)}</ul>` : ''}
        <div class="sc-modal-row"><button type="button" class="btn primary" data-close>Got it</button></div>`);
      m.wrap.querySelector('.btn.primary')?.focus();
    };
    const seen = store.get('seenBuild', '');
    if (build) store.set('seenBuild', build);
    if (seen && build && seen !== build) setTimeout(showNew, 1200); // first visit ever: nothing to compare, no card
    for (const el of [document.querySelector('#left-rail .copyright')]) { // the bottom line with the version opens What's new
      if (!el) continue;
      el.title = "What's new"; el.style.cursor = 'pointer';
      el.addEventListener('click', e => { if (e.target.closest('a,button')) return; e.stopPropagation(); e.preventDefault(); showNew(); }); // the shovonix link and Feedback button do their own thing
    }
  }
  const esc = x => String(x).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // ---- inline player inside an opened take card: waveform + play/pause + seek ----
  let openTakeId = null, player = null;
  function stopPlayer() {
    if (!player) return;
    player.audio.pause(); URL.revokeObjectURL(player.url); cancelAnimationFrame(player.raf);
    player = null;
  }
  function toggleTakeOpen(t) { openTakeModal(t); }

  // Where a take's Mac-camera video lives: { file } or { missing } / { denied }
  async function takeVideoFile(t) {
    if (!t.videoName) return { none: true };
    if (t.video === 'browser' || t.video === 'kept') { try { return { file: await web.getStoredFile(t.videoName) }; } catch { return { missing: true }; } }
    if (t.video === 'folder') {
      const dir = (await idb.get('dir:' + t.id)) || folder;
      if (!dir) return { missing: true };
      let p = await dir.queryPermission({ mode: 'readwrite' });
      if (p === 'prompt') { try { p = await dir.requestPermission({ mode: 'readwrite' }); } catch {} }
      if (p !== 'granted') return { denied: true };
      try { return { file: await (await dir.getFileHandle(t.videoName)).getFile() }; } catch { return { missing: true }; }
    }
    return { missing: true };
  }

  // One click saves the whole take: MP3 (made from the WAV if needed) and the Mac-camera video, together.
  async function downloadAll(t) {
    const got = [];
    if (['folder', 'browser', 'sample', 'kept'].includes(t.audio)) {
      if (await downloadTake(t, true)) { got.push('MP3'); if (t.audio === 'browser') { t.audio = 'kept'; delete t.recovered; } }
    }
    if (t.videoName && t.video && t.video !== 'none') {
      const r = await takeVideoFile(t);
      if (r.file) {
        const ext = /\.[a-z0-9]+$/i.exec(t.videoName)?.[0] || '.mp4';
        downloadBlob(r.file, (t.label ? safeFileName(t.label, { ...t, audio: 'none' }).replace(/\.mp3$/i, '') : t.videoName.replace(/\.[a-z0-9]+$/i, '')) + ext);
        got.push('video'); if (t.video === 'browser') t.video = 'kept';
      }
    }
    saveTakes(); renderTakes();
    if (got.length) toast(`${takeLabel(t)} downloaded: ${got.join(' + ')}.`, 'ok');
    else toast('Nothing to download for this take.', 'error');
    return got.length > 0;
  }

  async function takeDir(t) { return (t && (await idb.get('dir:' + t.id).catch(() => null))) || folder; }

  // ---- Take preview popup: video (or where it is), audio player; Delete (removes the files) and Open folder.
  // ---- Take popup: all takes listed on the left (newest first), the selected take on the right.
  // Click another take to switch in place (no closing/reopening). Rename, play, delete as before.
  async function openTakeModal(t, { edit = false } = {}) {
    if (!t) return;
    stopPlayer();
    let vUrl = null, cur = null;
    const m = modal(`<div class="sc-pop-bar"><span class="sc-pop-label">Recordings</span><span class="sc-pop-right"><span class="sc-modal-hint"><kbd>Esc</kbd> close</span><button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button></span></div><div class="sc-tb"><div class="sc-tb-list" role="listbox" aria-label="Recordings"></div><div class="sc-tb-pane"></div></div>`,
      { take: true, onClose: () => { cur = null; stopPlayer(); if (vUrl) URL.revokeObjectURL(vUrl); vUrl = null; } });
    m.wrap.querySelector('.sc-modal-card').classList.add('sc-modal-takes');
    const list = m.wrap.querySelector('.sc-tb-list'), pane = m.wrap.querySelector('.sc-tb-pane');
    function renderList() {
      list.replaceChildren(...takes.slice().reverse().map(tk => {
        const hasV = !!(tk.videoName && tk.video && tk.video !== 'none');
        const b = h(`<button type="button" class="sc-tb-item${tk === cur ? ' on' : ''}" role="option" aria-selected="${tk === cur}" data-id="${esc(tk.id)}">
          <span class="sc-take-thumb sc-tb-thumb"></span>
          <span class="sc-tb-txt"><span class="sc-tb-name">${esc(takeLabel(tk))}</span><span class="sc-tb-meta">${esc(whenLabel(tk.startedAt))}${tk.seconds != null ? ' · ' + fmt(tk.seconds) : ''}</span></span></button>`);
        fillThumb(b.querySelector('.sc-tb-thumb'), tk, hasV);
        b.onclick = () => { if (tk !== cur) show(tk); };
        return b;
      }));
    }
    async function show(t, { edit = false } = {}) {
      stopPlayer(); if (vUrl) { URL.revokeObjectURL(vUrl); vUrl = null; }
      cur = t;
      list.querySelectorAll('.sc-tb-item').forEach(el => { const on = el.dataset.id === t.id; el.classList.toggle('on', on); el.setAttribute('aria-selected', on); if (on) el.scrollIntoView({ block: 'nearest' }); });
      const hasAudio = ['folder', 'browser', 'sample', 'kept'].includes(t.audio);
      const hasVideo = !!(t.videoName && t.video && t.video !== 'none');
      const inFolder = t.audio === 'folder' || t.video === 'folder';
      const browserOnly = t.audio === 'browser' || t.video === 'browser';
      const sub = [whenLabel(t.startedAt), t.seconds != null ? fmt(t.seconds) : ''].filter(Boolean).join(' · ');
      const right = isPhone && hasVideo && (t.video === 'kept' || t.video === 'browser') ? `<button type="button" class="btn primary sc-take-photos">${ICON.save}<span>${t.photos ? 'Save to Photos again' : 'Save to Photos'}</span></button>` : browserOnly && folder ? `<button type="button" class="btn primary sc-take-save">${ICON.save}<span>Save to folder</span></button>` : '';
      // where the files are, in words: the chosen folder's name, Downloads, or not saved yet
      const tdir = inFolder ? await takeDir(t) : null;
      if (cur !== t) return;
      const savedIn = t.demo ? 'Sample take' : inFolder ? `Saved in “${esc(tdir?.name || t.folderName || 'your folder')}”` : isPhone && t.video === 'kept' ? (t.photos ? 'Saved to Photos and Downloads' : 'Saved to Downloads') : (t.audio === 'kept' || t.video === 'kept' || t.audio === 'saved') ? 'Saved in Downloads' : browserOnly ? 'Not saved to a folder yet' : t.demo ? 'Sample take' : '';
      pane.innerHTML = `
        <div class="sc-modal-head">
          <div class="sc-take-namebox"><div class="sc-take-nameline"><input class="sc-take-name" value="${esc(takeLabel(t))}" maxlength="80" spellcheck="false" aria-label="Take name — click to rename" title="Click to rename"><button type="button" class="sc-take-namepen" title="Rename" aria-label="Rename">${ICON.rename}</button></div><div class="sc-modal-name">${esc(sub)}</div></div>
        </div>
        <div class="sc-take-video"></div>
        <div class="sc-tp sc-take-audio"></div>
        <div class="sc-modal-row">
          <span class="sc-modal-hint sc-saved-in">${savedIn}</span>
          ${right}
          <button type="button" class="btn primary sc-take-rename-save" hidden>Save</button>
          <button type="button" class="sc-take-del" title="Delete take (deletes its files)" aria-label="Delete take">${ICON.del}</button>
        </div>`;
      const vbox = pane.querySelector('.sc-take-video'), abox = pane.querySelector('.sc-take-audio');
      // name at the top is editable: Save shows up only once it's changed (Enter saves, Esc puts it back)
      const nameIn = pane.querySelector('.sc-take-name'); let saveBtn = pane.querySelector('.sc-take-rename-save');
      const changed = () => { const v = nameIn.value.trim(); return !!v && v !== takeLabel(t); };
      // size the name box to the real text width, so the pencil sits right after the name
      const meas = document.createElement('canvas').getContext('2d');
      const fit = () => { const cs = getComputedStyle(nameIn); meas.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; nameIn.style.width = Math.ceil(Math.max(40, meas.measureText(nameIn.value || ' ').width) + 22) + 'px'; };
      fit(); document.fonts?.ready.then(fit); // again once the web font has loaded
      nameIn.oninput = () => { saveBtn.hidden = !changed(); fit(); };
      pane.querySelector('.sc-take-namepen').onclick = () => { nameIn.focus(); nameIn.select(); };
      const doRename = async () => {
        if (!changed()) return;
        saveBtn.disabled = true;
        const ok = await applyRename(t, nameIn.value);
        saveBtn.disabled = false;
        if (ok) { renderList(); nameIn.value = takeLabel(t); fit(); saveBtn.hidden = true; nameIn.blur(); const fl = pane.querySelector('.sc-tp-file'); if (fl) fl.textContent = [t.audio === 'folder' ? t.name : '', t.video === 'folder' ? t.videoName : ''].filter(Boolean).join(' · ') || fl.textContent; }
      };
      saveBtn.onclick = doRename;
      nameIn.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); doRename(); }
        else if (e.key === 'Escape' && changed()) { e.preventDefault(); e.stopPropagation(); nameIn.value = takeLabel(t); fit(); saveBtn.hidden = true; }
      });
      if (edit) { nameIn.focus(); nameIn.select(); }
      // trash: confirm right here in the bottom row (no second popup, no flash)
      const row = pane.querySelector('.sc-modal-row'), rowHtml = row.innerHTML;
      const askDelete = async () => {
        const plan = await deletePlan(t);
        row.classList.add('sc-del-confirm');
        row.innerHTML = `<p class="sc-del-msg">${plan.msg}</p><button type="button" class="btn ghost sc-del-no">Cancel</button><button type="button" class="btn primary danger sc-del-yes">Delete</button>`;
        row.querySelector('.sc-del-yes').focus();
        row.querySelector('.sc-del-no').onclick = () => { row.classList.remove('sc-del-confirm'); row.innerHTML = rowHtml; wireRow(); };
        row.querySelector('.sc-del-yes').onclick = async () => { if (await doDelete(t, plan)) { const next = takes[takes.length - 1]; if (next) { renderList(); show(next); } else m.close(); } };
      };
      const wireRow = () => {
        row.querySelector('.sc-take-del').onclick = askDelete;
        row.querySelector('.sc-take-save')?.addEventListener('click', async () => { m.close(); await saveTake(t); });
        row.querySelector('.sc-take-photos')?.addEventListener('click', () => saveToPhotos(t));
        const sb = row.querySelector('.sc-take-rename-save'); if (sb) { saveBtn = sb; sb.hidden = !changed(); sb.onclick = doRename; }
      };
      wireRow();
      // video: the Mac-camera MP4 plays in step with the audio player; a USB camera keeps its clip on its card
      let vid = null;
      if (hasVideo) {
        const r = await takeVideoFile(t);
        if (cur !== t) return;
        if (r.file) {
          vUrl = URL.createObjectURL(r.file);
          vbox.innerHTML = `<video playsinline preload="auto" ${hasAudio ? 'muted' : 'controls'}></video>`;
          vid = vbox.querySelector('video'); vid.src = vUrl;
        } else vbox.innerHTML = `<div class="sc-take-vnote">${r.denied ? 'Allow access to the save folder to show the video.' : 'The video file was moved or deleted.'}</div>`;
      } else if (t.camera) {
        vbox.innerHTML = `<div class="sc-take-vnote sc-take-sd">${ICON.video}<span>The video for this take is on the camera’s memory card.</span></div>`;
      } else vbox.remove();
      if (hasAudio) {
        await mountPlayer(t, abox);
        if (cur !== t) return;
        if (vid && player) { // audio drives the picture: play, pause and seeking move both
          const a = player.audio;
          a.addEventListener('play', () => { vid.currentTime = a.currentTime; vid.play().catch(() => {}); });
          a.addEventListener('pause', () => vid.pause());
          a.addEventListener('seeked', () => { vid.currentTime = a.currentTime; });
          a.addEventListener('timeupdate', () => { if (Math.abs(vid.currentTime - a.currentTime) > 0.25) vid.currentTime = a.currentTime; });
        }
      } else if (vid) abox.remove(); // one MP4 with the mic sound inside: the video player plays both
      else abox.innerHTML = '<div class="sc-take-vnote">No audio was recorded with this take.</div>';
      renderScriptPart(t, pane);

    }
    renderList(); show(t, { edit });
  }

  // Popup Delete: removes the take's files from the folder (and any browser copy), then its card. Permanent.
  // Delete a take: its files in the folder (and any browser copy), then its card. Permanent.
  // deletePlan() = what will happen (text for the confirm); doDelete() = do it. Returns true when done.
  async function deletePlan(t) {
    const dir = await takeDir(t);
    const files = [t.audio === 'folder' && t.name, t.audio === 'folder' && t.origName, t.video === 'folder' && t.videoName].filter(Boolean);
    const where = dir ? ` from “${esc(dir.name)}”` : '';
    const inDownloads = t.audio === 'kept' || t.video === 'kept' || t.audio === 'saved';
    const neverSaved = t.audio === 'browser' || t.video === 'browser';
    const msg = [
      files.length && `This deletes ${files.map(f => '<b>' + esc(f) + '</b>').join(' and ')}${where} on your Mac. It can’t be undone (it doesn’t go to the Trash).`,
      inDownloads && 'Its copy in Downloads can’t be deleted from here; delete it in Finder if you don’t need it.',
      neverSaved && 'This take was never saved to a folder, so deleting removes it for good.',
      t.demo && 'This removes the sample take.',
      t.camera && 'The clip on the camera’s memory card isn’t touched.',
    ].filter(Boolean).join(' ') || 'This removes the take from the list.';
    return { dir, files, msg };
  }
  async function doDelete(t, plan) {
    const { dir, files } = plan || await deletePlan(t), failed = [];
    if (files.length && dir) {
      if (!(await folderOkFor(dir, true))) failed.push(...files);
      else for (const f of files) { try { await dir.removeEntry(f); } catch (e) { if (e?.name !== 'NotFoundError') failed.push(f); } }
    }
    if (['browser', 'kept', 'sample'].includes(t.audio)) await audio.deleteStored(t.name).catch(() => {});
    if (['browser', 'kept'].includes(t.video)) await web.deleteStored(t.videoName).catch(() => {});
    if (failed.length) { toast(`Couldn’t delete ${failed.join(', ')} — allow access to the folder and try again.`, 'error'); return false; }
    idb.set('thumb:' + t.id, null).catch(() => {});
    takes = takes.filter(x => x !== t); saveTakes(); renderTakes();
    toast(`${takeLabel(t)} deleted.`, 'ok');
    return true;
  }
  // card trash icon: small confirm popup
  async function deleteTakeFiles(t) {
    const plan = await deletePlan(t);
    const m = modal(`
      <div class="sc-modal-head"><div class="sc-modal-title">Delete “${esc(takeLabel(t))}”?</div><button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button></div>
      <p class="sc-modal-p">${plan.msg}</p>
      <div class="sc-modal-row"><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary danger sc-ok">Delete</button></div>`);
    m.wrap.querySelector('.sc-ok').onclick = async () => { await doDelete(t, plan); m.close(); };
  }
  async function folderOkFor(dir, ask) {
    let p = await dir.queryPermission({ mode: 'readwrite' });
    if (p === 'prompt' && ask) { try { p = await dir.requestPermission({ mode: 'readwrite' }); } catch {} }
    return p === 'granted';
  }

  // WAV peaks without loading a whole long file: read sample windows spread across it.
  async function wavPeaks(file, buckets) {
    const head = new DataView(await file.slice(0, Math.min(file.size, 4096)).arrayBuffer());
    let off = 12, fmt = null, dataOff = 44, dataLen = file.size - 44;
    while (off + 8 <= head.byteLength) {
      const id = String.fromCharCode(head.getUint8(off), head.getUint8(off + 1), head.getUint8(off + 2), head.getUint8(off + 3));
      const len = head.getUint32(off + 4, true);
      if (id === 'fmt ') fmt = { format: head.getUint16(off + 8, true), channels: head.getUint16(off + 10, true), rate: head.getUint32(off + 12, true), bits: head.getUint16(off + 22, true) };
      if (id === 'data') { dataOff = off + 8; dataLen = Math.min(len || file.size, file.size - dataOff); break; }
      off += 8 + len + (len & 1);
    }
    if (!fmt) throw new Error('Not a WAV file');
    const bps = fmt.bits / 8, frame = bps * fmt.channels, frames = Math.floor(dataLen / frame);
    const read = (dv, i) => {
      if (fmt.format === 3) return dv.getFloat32(i, true);
      if (bps === 2) return dv.getInt16(i, true) / 32768;
      if (bps === 3) { let v = dv.getUint8(i) | (dv.getUint8(i + 1) << 8) | (dv.getInt8(i + 2) << 16); return v / 8388608; }
      if (bps === 4) return dv.getInt32(i, true) / 2147483648;
      return (dv.getUint8(i) - 128) / 128;
    };
    const per = frames / buckets, win = Math.max(1, Math.min(Math.floor(per), 2048));
    const whole = file.size < 40e6 ? new DataView(await file.slice(dataOff, dataOff + frames * frame).arrayBuffer()) : null;
    const peaks = new Float32Array(buckets);
    for (let b = 0; b < buckets; b++) {
      const f0 = Math.floor(b * per);
      let dv, base;
      if (whole) { dv = whole; base = f0 * frame; }
      else { dv = new DataView(await file.slice(dataOff + f0 * frame, dataOff + (f0 + win) * frame).arrayBuffer()); base = 0; }
      let m = 0;
      const n = whole ? Math.max(1, Math.floor(per)) : win;
      const step = Math.max(1, Math.floor(n / 512));
      for (let k = 0; k < n && base + (k + 1) * frame <= dv.byteLength; k += step) { const a = Math.abs(read(dv, base + k * frame)); if (a > m) m = a; }
      peaks[b] = m;
    }
    return { peaks, seconds: frames / fmt.rate };
  }

  function drawWave(cv, peaks, progress) {
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, hgt = cv.clientHeight;
    if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = hgt * dpr; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hgt);
    const n = peaks.length, bw = w / n, mid = hgt / 2;
    for (let i = 0; i < n; i++) {
      const v = Math.max(1, Math.min(1, peaks[i] * 1.15) * (mid - 1));
      g.fillStyle = i / n <= progress ? '#F0F0EE' : '#4a4a50';
      g.fillRect(i * bw, mid - v, Math.max(1, bw - 0.6), v * 2);
    }
    g.fillStyle = '#E8463A'; g.fillRect(Math.min(w - 1.5, progress * w), 0, 1.5, hgt);
  }

  // Waveform helpers for MP3 takes
  function resamplePeaks(src, n) {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) { const a = Math.floor(i * src.length / n), b = Math.max(a + 1, Math.floor((i + 1) * src.length / n)); let m = 0; for (let k = a; k < b && k < src.length; k++) m = Math.max(m, src[k]); out[i] = m; }
    return out;
  }
  async function decodedPeaks(file, n) {
    const ctx = new OfflineAudioContext(1, 1, 44100);
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const d = buf.getChannelData(0), per = d.length / n, out = new Float32Array(n);
    for (let i = 0; i < n; i++) { let m = 0; const a = Math.floor(i * per), b = Math.floor((i + 1) * per), st = Math.max(1, Math.floor((b - a) / 512)); for (let k = a; k < b; k += st) { const v = Math.abs(d[k]); if (v > m) m = v; } out[i] = m; }
    return out;
  }
  // keep a small waveform with the take (from the WAV, before it becomes an MP3) so the player can draw it later
  async function keepPeaks(t, wav) { try { const wp = await wavPeaks(wav, 300); t.peaks = Array.from(wp.peaks, v => Math.round(v * 1000) / 1000); } catch {} }

  async function mountPlayer(t, box) {
    box.innerHTML = '<div class="sc-tp-loading">Loading…</div>';
    const r = await takeFile(t);
    if (r.denied) { box.innerHTML = '<div class="sc-tp-msg">Allow access to the save folder (Audio panel → Allow access), then open this take again.</div>'; return; }
    if (r.missing || !r.file) { t.missing = true; saveTakes(); box.innerHTML = `<div class="sc-tp-msg">“${esc(t.name)}” was moved or deleted from the folder.</div>`; return; }
    delete t.missing;
    const url = URL.createObjectURL(r.file);
    const a = new Audio(url); a.preload = 'auto';
    box.innerHTML = `
      <canvas class="sc-tp-wave" aria-label="Waveform — click to jump"></canvas>
      <div class="sc-tp-row">
        <button type="button" class="sc-tp-play" aria-label="Play">${ICON.play}</button>
        <span class="sc-tp-time">0:00 / –:––</span>
      </div>
      <div class="sc-tp-file" title="${esc(t.name)}">${esc(/\.wav$/i.test(t.name) ? safeFileName(takeLabel(t), t) : t.name)}${t.videoName && t.video && t.video !== 'none' ? ' · ' + esc(t.videoName) : ''}</div>`;
    const cv = box.querySelector('canvas'), btn = box.querySelector('.sc-tp-play'), time = box.querySelector('.sc-tp-time');
    const p = player = { audio: a, url, raf: 0, peaks: new Float32Array(160) };
    const m = s => `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`;
    const paint = () => {
      const d = a.duration || p.seconds || 0;
      drawWave(cv, p.peaks, d ? a.currentTime / d : 0);
      time.textContent = `${m(a.currentTime)} / ${d ? m(d) : '–:––'}`;
      btn.innerHTML = a.paused ? ICON.play : ICON.pause; btn.setAttribute('aria-label', a.paused ? 'Play' : 'Pause');
    };
    // Stop cleanly at the end. Chrome can stall a hair before the end of a WAV and never fire 'ended' (the button
    // stayed on pause at 0:10 / 0:11), so a stalled clock in the last 1.5 s also counts as the end.
    let lastT = -1, stuckSince = 0;
    const finish = () => { a.pause(); a.currentTime = 0; lastT = -1; stuckSince = 0; paint(); };
    const loop = () => {
      paint();
      if (a.paused) return;
      const d = a.duration || p.seconds || 0, now = performance.now();
      if (a.currentTime === lastT) { if (!stuckSince) stuckSince = now; else if (now - stuckSince > 600 && d && a.currentTime >= d - 1.5) return finish(); }
      else { lastT = a.currentTime; stuckSince = 0; }
      p.raf = requestAnimationFrame(loop);
    };
    btn.onclick = e => { e.stopPropagation(); a.paused ? a.play() : a.pause(); };
    a.onplay = () => { cancelAnimationFrame(p.raf); lastT = -1; stuckSince = 0; loop(); };
    a.onended = finish;
    a.onpause = a.onloadedmetadata = paint;
    cv.onclick = e => { e.stopPropagation(); const d = a.duration || p.seconds; if (!d) return; const rc = cv.getBoundingClientRect(); a.currentTime = Math.max(0, Math.min(d, (e.clientX - rc.left) / rc.width * d)); paint(); };
    paint();
    const buckets = Math.max(60, Math.floor((cv.clientWidth || 220) / 2.5));
    try { const wp = await wavPeaks(r.file, buckets); if (player === p) { p.peaks = wp.peaks; p.seconds = wp.seconds; paint(); } }
    catch {
      // An MP3 (saved take): use the waveform kept when it was saved, else decode it (only short files: memory).
      let peaks = null;
      if (Array.isArray(t.peaks) && t.peaks.length) peaks = resamplePeaks(Float32Array.from(t.peaks), buckets);
      else if (r.file.size < 12e6) { try { peaks = await decodedPeaks(r.file, buckets); } catch {} } // ~5 min: decoding a longer MP3 at once briefly takes hundreds of MB
      if (peaks && player === p) { p.peaks = peaks; paint(); }
    }
  }

  // Download a take's audio as MP3 (converted from the WAV in browser storage, or the file in the folder as it is).
  async function downloadTake(t, quiet = false) {
    const r = await takeFile(t);
    if (r.denied) return toast('Allow access to the save folder first.', 'error'), false;
    if (r.missing) return toast('This take’s audio is no longer available.', 'error'), false;
    let blob = r.file, name = safeFileName(takeLabel(t), t);
    if (isWav(r.file) && /\.mp3$/i.test(name)) {
      try { blob = await wavToMp3(r.file, syncTrimMs(t)); } catch (e) { return toast('Could not make the MP3: ' + (e?.message || e), 'error'), false; }
    }
    downloadBlob(blob, name);
    if (!quiet) toast(`${name} downloaded.`, 'ok');
    return true;
  }
  // Mac-camera video of a take
  // Phone: the take (one MP4, picture + sound) stays in the browser; the share sheet puts it in Photos / the gallery.
  async function saveToPhotos(t) {
    let file; try { file = await web.getStoredFile(t.videoName); } catch { return toast('This take’s video is no longer on the phone.', 'error'); }
    const name = (t.label ? safeFileName(t.label, { ...t, audio: 'none' }).replace(/\.mp3$/i, '') : t.videoName.replace(/\.[a-z0-9]+$/i, '')) + (/\.[a-z0-9]+$/i.exec(t.videoName)?.[0] || '.mp4');
    const f = new File([file], name, { type: file.type || 'video/mp4' });
    if (navigator.canShare?.({ files: [f] })) {
      try { await navigator.share({ files: [f] }); t.photos = true; saveTakes(); renderTakes(); } catch (e) { if (e?.name !== 'AbortError') toast('Could not open the share sheet: ' + (e?.message || e), 'error'); }
    } else { downloadBlob(f, name); t.photos = true; saveTakes(); renderTakes(); toast(`${name} saved.`, 'ok'); }
  }
  async function downloadVideo(t, quiet = false) {
    let file; try { file = await web.getStoredFile(t.videoName); } catch { return toast('This take’s video is no longer in the browser.', 'error'), false; }
    const ext = /\.[a-z0-9]+$/i.exec(t.videoName)?.[0] || '.mp4';
    const name = (t.label ? safeFileName(t.label, { ...t, audio: 'none' }).replace(/\.mp3$/i, '') : t.videoName.replace(/\.[a-z0-9]+$/i, '')) + ext;
    downloadBlob(await WebcamCore.finalize(file, t.avShiftMs || 0), name); // normal MP4 (Resolve), sound offset kept
    if (!quiet) toast(`${name} downloaded.`, 'ok');
    return true;
  }

  // Rename a take: the files in the folder get the new name too (MP3 and the Mac-camera video). Returns true if done.
  async function applyRename(t, label) {
    label = String(label || '').trim();
    if (!label) return false;
      if (t.audio === 'folder') {
        const newName = safeFileName(label, t);
        if (newName !== t.name) {
          const r = await takeFile(t);
          if (r.denied) { toast('Allow access to the save folder first.', 'error'); return false; }
          if (r.missing) { toast('The file was moved or deleted from the folder, so it can’t be renamed.', 'error'); return false; }
          try {
            if (await r.dir.getFileHandle(newName).then(() => true, () => false)) { toast(`A file called “${newName}” already exists in that folder.`, 'error'); return false; }
            const fh = await r.dir.getFileHandle(t.name);
            if (fh.move) { try { await fh.move(newName); } catch { await copyRename(r.dir, r.file, t.name, newName); } }
            else await copyRename(r.dir, r.file, t.name, newName);
            t.name = newName;
            // the untouched original from Clean up voice follows the new name too (Take_7_original.mp3 → Intro_original.mp3)
            if (t.origName) try {
              const newO = origMp3Name(newName), oh = await r.dir.getFileHandle(t.origName);
              if (!(await r.dir.getFileHandle(newO).then(() => true, () => false))) {
                if (oh.move) await oh.move(newO); else await copyRename(r.dir, await oh.getFile(), t.origName, newO);
                t.origName = newO;
              }
            } catch {} // the original keeps its old name if it can't be renamed; nothing is lost
          } catch (e) { { toast('Could not rename the file: ' + (e?.message || e), 'error'); return false; } }
        }
      }
      if (t.video === 'folder' && t.videoName) { // the Mac-camera video gets the same new name
        const ext = /\.[a-z0-9]+$/i.exec(t.videoName)?.[0] || '.mp4';
        const newV = safeFileName(label, { ...t, audio: 'none' }).replace(/\.mp3$/i, '') + ext;
        if (newV !== t.videoName) {
          const r = await takeVideoFile(t), dir = await takeDir(t);
          if (r.file && dir) {
            try {
              if (await dir.getFileHandle(newV).then(() => true, () => false)) { toast(`A file called “${newV}” already exists in that folder.`, 'error'); return false; }
              const fh = await dir.getFileHandle(t.videoName);
              if (fh.move) { try { await fh.move(newV); } catch { await copyRename(dir, r.file, t.videoName, newV); } }
              else await copyRename(dir, r.file, t.videoName, newV);
              t.videoName = newV;
            } catch (e) { { toast('Could not rename the video: ' + (e?.message || e), 'error'); return false; } }
          }
        }
      }
      t.label = label; saveTakes(); renderTakes(); toast('Take renamed.', 'ok');
    return true;
  }
  // The card's pencil opens the take popup with the name ready to edit (one popup for preview and rename).
  function renameTake(t) { openTakeModal(t, { edit: true }); }
  async function copyRename(dir, file, oldName, newName) {
    const w = await (await dir.getFileHandle(newName, { create: true })).createWritable();
    await file.stream().pipeTo(w);
    await dir.removeEntry(oldName);
  }

  // ---- "Script part" in the take popup: which part of which script, and when each paragraph starts (click = jump there)
  function renderScriptPart(t, pane) {
    const sc = t.script; if (!sc) return;
    const cur = window.spaceCamMarks?.script(sc.id), paras = window.spaceCamMarks?.paras(sc.id) || [];
    const same = cur && cur.sig === sc.sig, n = Math.max(1, sc.count || paras.length || 1);
    const from = Math.min(sc.from, sc.to), to = Math.max(sc.from, sc.to);
    const pct = Math.round((to - from + 1) / n * 100);
    const box = h(`<div class="sc-sp">
      <div class="sc-sp-head"><span>Script part · <b></b></span><span class="sc-sp-range"></span></div>
      <div class="sc-sp-bar"><i style="left:${from / n * 100}%;width:${(to - from + 1) / n * 100}%"></i></div>
      <div class="sc-sp-rows"></div></div>`);
    box.querySelector('b').textContent = cur?.name || sc.name || 'Script';
    box.querySelector('.sc-sp-range').textContent = (from === to ? `paragraph ${from + 1}` : `paragraphs ${from + 1}–${to + 1}`) + ` · ${pct}%` + (same ? '' : ' · script edited since');
    const rows = box.querySelector('.sc-sp-rows');
    const words = p => same && paras[p] ? paras[p].replace(/\s+/g, ' ').slice(0, 60) + (paras[p].length > 60 ? '…' : '') : `Paragraph ${p + 1}`;
    for (const x of sc.paras || []) {
      const r = h(`<button type="button" class="sc-sp-row"><span class="sc-sp-t">${esc(fmt(Math.floor(x.t)))}</span><span class="sc-sp-w"></span></button>`);
      r.querySelector('.sc-sp-w').textContent = words(x.p);
      r.onclick = () => { if (!player) return; player.audio.currentTime = x.t; player.audio.play().catch(() => {}); };
      rows.append(r);
    }
    const end = h(`<div class="sc-sp-row end"><span class="sc-sp-t">${esc(fmt(t.seconds || 0))}</span><span class="sc-sp-w">stopped</span></div>`);
    rows.append(end);
    pane.querySelector('.sc-modal-row')?.before(box);
  }
  // the prompter asks for names and coverage by take id, so a rename or delete shows there too
  window.spaceCamTakeName = id => { const t = takes.find(x => x.id === id); return t ? takeLabel(t) : null; };
  window.spaceCamCoverage = scriptId => takes.filter(t => t.script && t.script.id === scriptId)
    .map(t => ({ id: t.id, label: takeLabel(t), sig: t.script.sig, from: Math.min(t.script.from, t.script.to), to: Math.max(t.script.from, t.script.to), paras: t.script.paras || [] }));

  // ---- Take card thumbnail (see fillThumb for the rules)
  // Thumbnail rules:
  //  - video saved on this device (Mac camera): its frame; a faint waveform on top when audio was recorded, plain if not
  //  - video on the camera's memory card (USB camera): just a video icon
  //  - audio only: a waveform
  function drawThumbWave(cv, box, t, faint) {
    requestAnimationFrame(() => {
      const dpr = window.devicePixelRatio || 1, w = box.clientWidth || 64, hgt = box.clientHeight || 40;
      cv.width = w * dpr; cv.height = hgt * dpr;
      const g = cv.getContext('2d'); g.scale(dpr, dpr);
      const n = faint ? 40 : 30;
      const src = Array.isArray(t.peaks) && t.peaks.length ? resamplePeaks(Float32Array.from(t.peaks), n) : Float32Array.from({ length: n }, (_, i) => 0.3 + 0.5 * Math.abs(Math.sin(i * 0.7) * Math.cos(i * 0.23)));
      // scale to this take's own quiet..loud range, so pauses look short and speech looks tall (not a flat block)
      const sorted = Array.from(src).sort((a, b) => a - b), lo = sorted[Math.floor(n * 0.08)], hi = sorted[Math.floor(n * 0.96)] || 1;
      const lvl = v => 0.1 + 0.9 * Math.pow(Math.max(0, Math.min(1, (v - lo) / ((hi - lo) || 1))), 1.15);
      const step = w / n, bw = Math.max(1.2, step * (faint ? 0.55 : 0.5));
      const mid = faint ? hgt - 7 : hgt / 2, amp = faint ? 5 : hgt / 2 - 7;
      if (faint) g.fillStyle = 'rgba(255,255,255,.85)';
      else { const gr = g.createLinearGradient(0, mid - amp, 0, mid + amp); gr.addColorStop(0, 'rgba(240,240,238,.55)'); gr.addColorStop(0.5, 'rgba(250,250,248,.95)'); gr.addColorStop(1, 'rgba(240,240,238,.55)'); g.fillStyle = gr; }
      if (faint) { // over a picture: one thin, smooth, soft mirrored shape — a hint that audio was recorded
        const sm = Array.from(src, (v, i) => (src[Math.max(0, i - 1)] + v * 2 + src[Math.min(n - 1, i + 1)]) / 4);
        const pts = sm.map((v, i) => [i * step + step / 2, Math.max(0.5, lvl(v) * amp * 0.7)]);
        g.beginPath(); g.moveTo(0, mid);
        pts.forEach(([x, v]) => g.lineTo(x, mid - v)); g.lineTo(w, mid);
        for (let i = pts.length - 1; i >= 0; i--) g.lineTo(pts[i][0], mid + pts[i][1]);
        g.closePath(); g.fillStyle = 'rgba(255,255,255,.62)'; g.fill();
        return;
      }
      for (let i = 0; i < n; i++) {
        const v = Math.max(1, lvl(src[i]) * amp), x = i * step + (step - bw) / 2;
        g.beginPath(); if (g.roundRect) g.roundRect(x, mid - v, bw, v * 2, bw / 2); else g.rect(x, mid - v, bw, v * 2); g.fill();
      }
    });
  }
  function fillThumb(box, t, hasVideo) {
    const hasAudio = ['folder', 'browser', 'sample', 'kept', 'saved'].includes(t.audio);
    if (hasVideo) {
      box.classList.add('vid'); box.title = hasAudio ? 'Video and audio saved with this take' : 'Video saved with this take (no audio)';
      idb.get('thumb:' + t.id).then(src => {
        if (!src) { box.innerHTML = ICON.video; return; }
        const im = new Image(); im.alt = ''; im.src = src; box.replaceChildren(im);
        if (hasAudio) { const cv = document.createElement('canvas'); cv.className = 'sc-thumb-wave'; box.append(cv); drawThumbWave(cv, box, t, true); }
      }).catch(() => { box.innerHTML = ICON.video; });
      return;
    }
    if (t.camera) { // USB camera: the video is on its memory card → video icon (+ faint waveform when audio was recorded)
      box.classList.add('card'); box.title = 'The video is on the camera’s memory card' + (hasAudio ? '; audio saved here' : '');
      box.innerHTML = ICON.video;
      if (hasAudio) { const cv = document.createElement('canvas'); cv.className = 'sc-thumb-wave'; box.append(cv); drawThumbWave(cv, box, t, true); }
      return;
    }
    box.classList.add('wave'); box.title = 'Audio take';
    const cv = document.createElement('canvas'); box.append(cv); drawThumbWave(cv, box, t, false);
  }
  // Mac-camera take: keep one small frame from the live preview for its card (IndexedDB, not localStorage: size)
  function grabThumb(id) {
    setTimeout(() => {
      try {
        const v = ui.vid; if (!v.videoWidth) return;
        const c = document.createElement('canvas'); c.width = 160; c.height = Math.round(160 * v.videoHeight / v.videoWidth);
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        idb.set('thumb:' + id, c.toDataURL('image/jpeg', 0.7)).then(() => renderTakes()).catch(() => {});
      } catch {}
    }, 1000);
  }

  function deleteTake(t) {
    const inFolder = t.audio === 'folder' || t.audio === 'saved';
    const unsaved = t.audio === 'browser' || t.audio === 'sample', kept = t.audio === 'kept';
    const m = modal(`
      <div class="sc-modal-head"><div class="sc-modal-title">Delete “${esc(takeLabel(t))}”?</div><button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button></div>
      <p class="sc-modal-p">${t.video === 'browser' ? 'Its Mac-camera video was never saved. Deleting removes it for good. ' : ''}${unsaved ? 'This audio was never saved to a folder. Deleting it removes it for good.' :
        kept ? 'This removes it from Space Cam. The copy in your Downloads folder stays.' :
        inFolder ? 'This only removes it from the list. The WAV file stays in your folder.' : 'This removes it from the list.'}</p>
      <div class="sc-modal-row"><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary sc-ok${unsaved ? ' danger' : ''}">${unsaved ? 'Delete audio' : kept ? 'Delete' : 'Remove from list'}</button></div>`);
    m.wrap.querySelector('.sc-ok').onclick = async () => {
      if (unsaved || kept) await audio.deleteStored(t.name).catch(() => {});
      if (t.videoName && (t.video === 'browser' || t.video === 'kept')) await web.deleteStored(t.videoName).catch(() => {});
      if (openTakeId === t.id) { stopPlayer(); openTakeId = null; }
      takes = takes.filter(x => x !== t); saveTakes(); renderTakes(); m.close();
    };
  }

  function whenLabel(ms) {
    const d = new Date(ms), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
    const same = (a, b) => a.toDateString() === b.toDateString();
    const day = same(d, now) ? 'Today' : same(d, y) ? 'Yesterday' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    return `${day} ${hhmm(d)}`;
  }
  function renderTakes() {
    try { window.spaceCamMarks?.refresh(); } catch {}
    t_ids();
    const list = takes.slice().reverse();
    ui.saveAll.hidden = true;
    if (!list.length) { ui.takeList.innerHTML = '<div class="sc-none">No takes yet. Press <kbd>R</kbd> to record.</div>'; return; }
    ui.takeList.replaceChildren(...list.map(t => {
      const hasAudio = ['folder', 'browser', 'sample', 'kept'].includes(t.audio);
      const vNote = t.saving ? '' : t.video === 'browser' ? 'video not saved' : '';
      // notes: red only when something needs attention (not saved / file moved); otherwise plain
      const alarm = !t.saving && (t.missing || t.audio === 'browser' || !!vNote);
      const note = t.saving ? '' : [t.missing ? 'file moved' : t.audio === 'browser' ? 'not saved' : !hasAudio && t.audio !== 'saved' && !t.videoName ? 'no audio' : '', vNote].filter(Boolean).join(' · ');
      const hasVideo = !!(t.videoName && t.video && t.video !== 'none');
      const kind = t.saving || note ? '' : takeKind(t).short;
      const el = h(`<div class="script-tab sc-take${t.audio === 'browser' ? ' unsaved' : ''}${t.saving ? ' saving' : ''}" data-id="${esc(t.id)}">
        <div class="sc-take-head" role="button" tabindex="0">
          <span class="sc-take-thumb"></span>
          <span class="sc-take-main">
            <span class="sc-take-title"><span class="script-tab-name">${esc(takeLabel(t))}</span></span>
            <span class="sc-take-sub">${t.saving ? `<span class="sc-take-saving">Saving…${t.savePct != null ? ' ' + t.savePct + '%' : ''}</span>` : `${esc(whenLabel(t.startedAt))}${t.seconds != null ? ' · ' + fmt(t.seconds) : ''}${note ? ` · <em${alarm ? ' class="alarm"' : ''}>${note}</em>` : ''}`}</span>
            ${kind ? `<span class="sc-take-kind">${esc(kind)}</span>` : ''}
            ${t.saving ? `<span class="sc-take-prog"><i style="width:${t.savePct || 0}%"></i></span>` : ''}
          </span>
          <span class="script-tab-actions"></span>
        </div></div>`);
      fillThumb(el.querySelector('.sc-take-thumb'), t, hasVideo);
      const actions = el.querySelector('.script-tab-actions');
      const mk = (icon, title, fn) => { const b = h(`<span class="script-tab-act" role="button" title="${title}" aria-label="${title}">${ICON[icon]}</span>`); b.onclick = e => { e.stopPropagation(); fn(); }; return b; };
      actions.append(mk('rename', 'Rename', () => renameTake(t)));
      actions.append(mk('del', 'Delete take (deletes its files)', () => deleteTakeFiles(t)));
      const head = el.querySelector('.sc-take-head');
      // click a take: popup with video (if any), audio player, Download take at the bottom
      head.onclick = () => openTakeModal(t);
      head.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTakeModal(t); } };
      head.title = 'Open';
      return el;
    }));
  }

  // Save a take still in browser storage: audio as MP3 (the WAV stays until the MP3 is written), video as it is.
  async function saveTake(t) {
    try {
      if (t.audio === 'browser') {
        const dest = t.label ? safeFileName(t.label, t) : toMp3Name(t.name);
        const wav = await audio.getStoredFile(t.name);
        const cw = await cleanedWav(t, wav);
        await keepPeaks(t, cw || wav);
        const mp3 = await wavToMp3(cw || wav, syncTrimMs(t));
        const orig = cw ? await wavToMp3(wav, syncTrimMs(t)) : null;
        if (await folderOk(true)) {
          const fin = await freeName(folder, dest);
          await writeToFolder(folder, fin, mp3);
          if (orig) { const on = await freeName(folder, origMp3Name(fin)); await writeToFolder(folder, on, orig); t.origName = on; }
          await audio.deleteStored(t.name).catch(() => {});
          t.name = fin; t.audio = 'folder'; t.folderName = folder.name; await idb.set('dir:' + t.id, folder);
        } else {
          const fin = await saveBlobAs(mp3, dest, 'MP3 audio', 'audio/mpeg', '.mp3');
          await audio.deleteStored(t.name).catch(() => {});
          t.name = fin; t.audio = 'saved';
        }
      }
      if (t.video === 'browser') await saveVideo(t);
      delete t.recovered; delete t.missing; saveTakes(); renderTakes(); toast(`${t.label || t.name || 'Take'} saved.`, 'ok');
    } catch (e) { if (e?.name !== 'AbortError') toast('Could not save: ' + (e?.message || e), 'error'); }
  }
  async function saveVideo(t, onProgress = null) {
    if (isPhone) { await downloadVideo(t, true); t.video = 'kept'; return; } // phone: one MP4 (picture + sound) saved once, by itself; Save to Photos from the card
    if (await folderOk(false)) {
      const fin = await freeName(folder, t.videoName);
      await web.moveToFolder(t.videoName, folder, fin, t.avShiftMs || 0, onProgress); t.videoName = fin; t.video = 'folder'; t.folderName = folder.name; await idb.set('dir:' + t.id, folder);
    } else { if (await downloadVideo(t, true)) t.video = 'kept'; }
  }
  // ---- "Take saved" card: the take's thumbnail, ✓, length and where it went, centered over a dimmed screen
  // (same dim as the popups). Closes by itself, on ✕ / Esc / a click outside, or when the next take starts.
  // ---- "Recording saved" card, with the name box open so it can be renamed straight away.
  // Normal stop: keeps the name by itself after 8 s if nobody touches it; the first click or key in the card stops
  // that timer for good, then it waits for Save / Enter (rename) or Esc / ✕ / a click outside (keep the name).
  // Stopped by an error: one card with the red warning on top, no timer, it waits for OK.
  // While the name box has the cursor, R types into it (the R shortcut ignores text boxes).
  let savedT = null, savedEl = null, savedFor = null; const cardShown = new WeakSet(); // takes whose saved card already opened at stop
  function closeSaved() { clearTimeout(savedT); savedEl?.remove(); savedEl = savedFor = null; document.removeEventListener('keydown', savedKey, true); }
  function savedKey(e) { if (e.key === 'Escape' && savedEl) { e.preventDefault(); e.stopPropagation(); closeSaved(); } }
  function savedCard(t, where, { error = '', ms = 8000 } = {}) {
    closeSaved(); clearTimeout(toastT); toastEl.hidden = true;
    const hasVideo = !!(t.videoName && t.video && t.video !== 'none');
    const kinds = t.saving ? (hasVideo && t.micInVideo && !store.get('mp3WithVideo', false) ? 'picture and sound in one file' : t.camera ? 'audio, lined up with the camera clip' : '') : takeKind(t).long;
    savedEl = h(`<div class="sc-saved${error ? ' err' : ''}${t.saving ? ' busy' : ''}" role="dialog" aria-modal="true" aria-label="Recording saved">
      <div class="sc-saved-card" style="--saved-ms:${ms}ms">
        ${error ? `<div class="sc-saved-warn"><svg viewBox="0 0 24 24"><path d="M12 2 1 21h22L12 2zm1 15h-2v-2h2v2zm0-4h-2V9h2v4z"/></svg><span><b>Recording stopped</b><span>${esc(error)}</span></span></div>` : ''}
        <div class="sc-saved-row">
          <span class="sc-saved-media"><span class="sc-take-thumb sc-saved-thumb"></span><span class="sc-saved-ok"><svg viewBox="0 0 24 24"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg></span></span>
          <span class="sc-saved-txt">
            <b class="sc-saved-title">${error ? 'Saved up to here' : t.saving ? 'Saving recording' : 'Recording saved'}</b>
            <span class="sc-saved-meta">${esc(fmt(t.seconds || 0))}${kinds ? ' · ' + esc(kinds) : ''}</span>
            <span class="sc-saved-where">${esc(where)}</span>
            <span class="sc-saved-prog" hidden><i></i></span>
          </span>
          ${error ? '' : '<button type="button" class="sc-modal-x" aria-label="Close">✕</button>'}
        </div>
        <label class="sc-saved-lab">Name this take</label>
        <input class="sc-saved-in" value="${esc(takeLabel(t))}" maxlength="80" spellcheck="false" aria-label="Recording name">
        ${isPhone && t.videoName ? '<button type="button" class="btn primary sc-saved-photos">Save to Photos</button>' : ''}
        ${error ? '<div class="sc-saved-foot"><span class="sc-saved-hint"><kbd>Enter</kbd> OK</span><button type="button" class="btn primary sc-saved-save">OK</button></div>'
                : `<div class="sc-saved-foot"><span class="sc-saved-hint"><kbd>Enter</kbd> save · <kbd>Esc</kbd> keep name</span><button type="button" class="btn sc-saved-keep">Keep ${esc(takeLabel(t))}</button><button type="button" class="btn primary sc-saved-save">Save name</button></div><i class="sc-saved-bar"></i>`}
      </div></div>`);
    savedFor = t;
    const card = savedEl.querySelector('.sc-saved-card'), input = savedEl.querySelector('.sc-saved-in');
    fillThumb(savedEl.querySelector('.sc-saved-thumb'), t, hasVideo);
    let held = false;
    const hold = () => { // first touch: the timer stops for good
      if (held || error) return; held = true; clearTimeout(savedT);
      savedEl?.classList.add('held'); const l = savedEl?.querySelector('.sc-saved-left'); if (l) l.textContent = 'waiting for you';
    };
    const commit = async () => {
      const v = input.value.trim(); closeSaved();
      if (!v || v === takeLabel(t)) return;
      if (t.saving) await saveChain.catch(() => {}); // rename once the files are in place
      await applyRename(t, v);
    };
    card.addEventListener('pointerdown', hold);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key !== 'Escape') hold(); });
    input.addEventListener('input', hold);
    savedEl.querySelector('.sc-saved-save').onclick = commit;
    savedEl.querySelector('.sc-saved-photos')?.addEventListener('click', () => { hold(); saveToPhotos(t); });
    savedEl.querySelector('.sc-modal-x')?.addEventListener('click', closeSaved);
    savedEl.querySelector('.sc-saved-keep')?.addEventListener('click', closeSaved);
    if (!error) savedEl.addEventListener('mousedown', e => { if (e.target === savedEl) closeSaved(); });
    document.addEventListener('keydown', savedKey, true);
    document.body.append(savedEl);
    input.focus(); input.select();
    if (!error) savedT = setTimeout(closeSaved, ms);
  }
  function updateSavedText(txt) { const w = savedEl?.querySelector('.sc-saved-where'); if (w) w.textContent = txt; }
  // the save finished while its card is still open: fill in where the files went
  function updateSaved(t, where) {
    if (!savedEl || savedFor !== t) return false;
    savedEl.querySelector('.sc-saved-where').textContent = where;
    const meta = savedEl.querySelector('.sc-saved-meta'); if (meta) meta.textContent = `${fmt(t.seconds || 0)} · ${takeKind(t).long}`;
    const bar = savedEl.querySelector('.sc-saved-prog'); if (bar) bar.hidden = true;
    savedEl.classList.remove('busy'); const ti = savedEl.querySelector('.sc-saved-title'); if (ti && !savedEl.classList.contains('err')) ti.textContent = 'Recording saved';
    return true;
  }

  // ---- Saving progress: the take's card in Recordings and the "Recording saved" card show it live.
  // p = 0..1 of the current step; a 30-min 4K take takes ~20–60 s to copy, a short take is done before anyone looks.
  function saveProgress(t, p) {
    const now = performance.now();
    if (!t.saveStart) t.saveStart = now;
    const pct = Math.max(0, Math.min(99, Math.floor(p * 100)));
    if (pct === t.savePct) return; t.savePct = pct;
    const el = ui.takeList.querySelector(`.sc-take[data-id="${t.id}"]`);
    if (el) {
      const sub = el.querySelector('.sc-take-saving'); if (sub) sub.textContent = `Saving… ${pct}%`;
      const bar = el.querySelector('.sc-take-prog i'); if (bar) bar.style.width = pct + '%';
    }
    if (savedEl && savedFor === t) {
      const secs = p > 0.04 ? Math.round((now - t.saveStart) / 1000 * (1 - p) / p) : 0;
      updateSavedText(`Saving… ${pct}%${secs >= 3 ? ` · about ${secs} s left` : ''}`);
      const bar = savedEl.querySelector('.sc-saved-prog'); if (bar) { bar.hidden = false; bar.firstElementChild.style.width = pct + '%'; }
    }
  }
  // What the take is, in words: the meta line under "Recording saved" and the short kind in the Recordings list.
  function takeKind(t) {
    const hasVideo = !!(t.videoName && t.video && t.video !== 'none');
    const mp3 = t.audio !== 'none' && t.name ? (/\.mp3$/i.test(t.name) ? t.name : toMp3Name(t.name)) : '';
    const res = t.videoH >= 2160 ? '4K video' : t.videoH >= 1080 ? '1080p video' : 'video';
    if (hasVideo && !mp3) return { long: `${t.videoName} · ${t.micInVideo ? 'picture and sound in one file' : 'no sound'}`, short: res };
    if (hasVideo && mp3) return { long: `${t.videoName} + ${mp3}`, short: res + ' + audio' };
    if (t.camera && mp3) return { long: `${mp3} · lined up with the camera clip`, short: 'audio + camera card' };
    if (t.camera) return { long: 'Clip on the camera card', short: 'camera card' };
    return { long: mp3 || 'Nothing recorded', short: mp3 ? 'audio' : '' };
  }

  // Right after a take stops: audio → MP3 into the folder (or Downloads), video → folder (or Downloads).
  // Runs in the background, one take at a time, so the next take can start straight away.
  let saveChain = Promise.resolve();
  function finishTake(t) {
    t.saving = true; delete t.savePct; delete t.saveStart; renderTakes();
    saveChain = saveChain.then(async () => {
      const shownFrom = Date.now(); // a short take saves in a blink: keep "Saving…" up ~1 s so people see it happen
      // Mac camera / capture card with the mic on: the MP4 already carries the mic sound, so the take is one MP4.
      // Video first; only if it's safely saved does the WAV go (its waveform is kept for the card). If the video
      // can't be saved, the MP3 is saved as before, so the sound is never lost. store 'mp3WithVideo' = also keep the MP3.
      // Clean up voice on: the MP4 keeps the raw sound and the cleaned MP3 is saved next to it (t.clean).
      if (t.video === 'browser' && t.audio === 'browser' && !isPhone && !store.get('mp3WithVideo', false) && !t.clean) {
        try { await saveVideo(t, p => saveProgress(t, p)); }
        catch (e) { toast('Could not save the video — it is still safe in the browser: ' + (e?.message || e), 'error'); }
        if (t.video === 'folder' || t.video === 'kept') {
          try { await keepPeaks(t, await audio.getStoredFile(t.name)); } catch {}
          await audio.deleteStored(t.name).catch(() => {});
          t.audio = 'none'; t.name = null;
        }
      }
      if (t.audio === 'browser') {
        try {
          const wavFile = await audio.getStoredFile(t.name);
          // Clean up voice: cleaned WAV first (60% of the bar), then its MP3, then the original's MP3
          const cw = await cleanedWav(t, wavFile, p => saveProgress(t, p * 0.6));
          await keepPeaks(t, cw || wavFile); // the card's wave shows what's in the MP3 (cleaned: silence is flat)
          const mp3 = await wavToMp3(cw || wavFile, syncTrimMs(t), p => saveProgress(t, cw ? 0.6 + p * 0.25 : p));
          const orig = cw ? await wavToMp3(wavFile, syncTrimMs(t), p => saveProgress(t, 0.85 + p * 0.15)) : null;
          if (await folderOk(false)) {
            const fin = await freeName(folder, toMp3Name(t.name));
            await writeToFolder(folder, fin, mp3);
            if (orig) { const on = await freeName(folder, origMp3Name(fin)); await writeToFolder(folder, on, orig); t.origName = on; }
            await audio.deleteStored(t.name).catch(() => {});
            t.name = fin; t.audio = 'folder'; t.folderName = folder.name; await idb.set('dir:' + t.id, folder);
          } else {
            // No folder: keep the WAV in the browser (for playback) and download the MP3 to Downloads.
            downloadBlob(mp3, toMp3Name(t.name)); if (orig) downloadBlob(orig, origMp3Name(toMp3Name(t.name)));
            t.audio = 'kept';
          }
        } catch (e) { toast('Could not save the MP3 — the audio is still safe in the browser: ' + (e?.message || e), 'error'); }
      }
      if (t.video === 'browser') {
        try { await saveVideo(t, p => saveProgress(t, p)); }
        catch (e) { toast('Could not save the video — it is still safe in the browser: ' + (e?.message || e), 'error'); }
      }
      await new Promise(r => setTimeout(r, Math.max(0, 1000 - (Date.now() - shownFrom))));
      delete t.saving; delete t.savePct; delete t.saveStart; saveTakes(); renderTakes();
      // where the files went: "in “Folder”" (+ "video on the camera card" for a USB camera)
      const fname = `“${t.folderName || folder?.name || 'the folder'}”`;
      const at = { folder: [], kept: [] };
      if (t.audio === 'folder' || t.audio === 'kept') at[t.audio].push('MP3');
      if (t.video === 'folder' || t.video === 'kept') at[t.video].push('video');
      const parts = [];
      for (const [k, place] of [['folder', fname], ['kept', 'Downloads']]) {
        if (!at[k].length) continue;
        const onlyHere = !at[k === 'folder' ? 'kept' : 'folder'].length;
        parts.push(onlyHere ? `in ${place}` : `${at[k].join(' + ')} in ${place}`);
      }
      if (t.camera) parts.push('video on the camera card');
      if (isPhone && t.video === 'kept') parts.splice(0, parts.length, /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? 'Saved to Downloads (Files) · Save to Photos puts it in Photos' : 'Saved to Downloads (shows in the gallery)');
      const whereText = parts.length ? parts.join(' · ') : 'Nothing recorded';
      if (updateSaved(t, whereText)) return; // its card (error stop) is open: just fill in the line
      if (cardShown.delete(t)) return; // its card was already shown and closed: no second box
      if (take || document.querySelector('.sc-modal')) toast(`${t.label || 'Take'} — ${parts.join(' · ') || 'nothing recorded'}.`, 'ok'); // a take is rolling or a warning is open: don't cover it
      else savedCard(t, whereText);
    });
    return saveChain;
  }
  ui.saveAll.onclick = async () => { for (const t of takes.filter(t => t.audio === 'browser' || t.video === 'browser')) await saveTake(t); };
  async function flushWaiting() {
    if (!(await folderOk(false))) return;
    for (const t of takes.filter(t => (t.audio === 'browser' || t.video === 'browser') && !t.recovered && !t.saving)) await saveTake(t);
  }

  // ---- Space for recordings: how much fits, and one click to clear takes left in Chrome's storage ----
  // Every take is written into Chrome's storage on this Mac first (crash-safe), even when the folder is on a card.
  // bytes a second: Mac-camera video at its real bitrate (what WebcamCore uses), or the camera's current picture before recording
  const vidBps = () => (web.recording && web.bytesPerSec) || (() => { const vs = web.stream?.getVideoTracks()[0]?.getSettings() || {}; return (Math.min(50e6, Math.max(8e6, (vs.width || 1920) * (vs.height || 1080) * (vs.frameRate || 30) * 0.2)) + 192_000) / 8; })();
  const audioBps = () => audio.sampleRate * audio.channels * 3;
  const storageFree = async () => { const { quota = 0, usage = 0 } = await navigator.storage.estimate(); return Math.max(0, quota - usage); };
  const gb = b => b < 1e9 ? Math.max(1, Math.round(b / 1e6)) + ' MB' : (b / 1e9).toFixed(b < 10e9 ? 1 : 0) + ' GB';
  const PIECES_RESERVE = 2.3e9; // browser storage a take needs when its video goes to the folder piece by piece
  // The space line and Free up space under Save location were removed (Shovon, 24 Nov 2026).
  // The space check at Record and the low-space warnings while recording stay.

  // Takes left in browser storage by a crash or an unsaved session
  if (AudioCore.supported) audio.listStored().then(files => {
    const known = new Set(takes.map(t => t.name));
    let added = 0;
    for (const f of files) if (!known.has(f.name)) { takes.push({ name: f.name, startedAt: f.modified, audio: 'browser', recovered: true, seconds: null }); added++; }
    takes.forEach(t => { if ((t.audio === 'browser' || t.audio === 'kept') && !files.some(f => f.name === t.name)) t.audio = 'none'; });
    if (added) toast(`${added} unsaved audio take${added > 1 ? 's' : ''} recovered. Download them from the Takes list.`);
    saveTakes(); renderTakes();
  }).catch(() => renderTakes()); else renderTakes();
  // Mac-camera videos left in browser storage by a crash or an unsaved session
  takes.forEach(t => { delete t.saving; });
  if (WebcamCore.supported) web.listStored().then(files => {
    const known = new Set(takes.map(t => t.videoName).filter(Boolean));
    let added = 0;
    for (const f of files) if (!known.has(f.name)) { takes.push({ videoName: f.name, video: 'browser', name: null, startedAt: f.modified, audio: 'none', recovered: true, seconds: null, label: 'Recovered video' }); added++; }
    takes.forEach(t => { if (t.videoName && (t.video === 'browser' || t.video === 'kept') && !files.some(f => f.name === t.videoName)) t.video = 'none'; });
    if (added) toast(`${added} unsaved video${added > 1 ? 's' : ''} recovered. Download from the Takes list.`);
    takes.sort((a, b) => a.startedAt - b.startedAt); saveTakes(); renderTakes();
  }).catch(() => {});

  // ------------------------------------------------------------------ sample data (quick check; remove before launch)
  const sampleBtn = $('scSample');
  $('scSaveAll').before(sampleBtn); // Spotlight is the only page: sample data lives in the Takes header
  const SAMPLE_SCRIPTS = [
    { name: 'Sample · Quick hello', text: "Hi, I'm testing Space Cam.\n\nThis is a short script to check the prompter, the camera and the microphone together.\n\nIf you can read this on the glass, everything works." },
    { name: 'Sample · Product intro', text: "Welcome back to the channel.\n\nToday I'm going to show you a tool that changed how I record my videos.\n\nIt runs in the browser. No install, no account.\n\nIt controls my camera, records my voice and scrolls my script, all from one window.\n\nLet me show you how it works, step by step.\n\nIf this helps you, you know what to do. See you in the next one." },
    { name: 'Sample · Long tutorial', text: Array.from({ length: 14 }, (_, i) => `Step ${i + 1}. ` + [
      'Open the app and check camera, audio and save folder in the right rail.',
      'Connect the camera over USB. Make sure it is set to PC Remote.',
      'Pick your microphone and watch the meter while you speak at your normal level.',
      'Choose the folder where your audio takes should go.',
      'Press + New, paste your script and save it.',
      'Connect the stage window and drag it to the teleprompter screen.',
      'Adjust the speed and the text size until it reads comfortably.',
      'Hold A to focus on your face, or use the arrows if the camera is on manual focus.',
      'Press R to start recording. The camera and the audio start together.',
      'Press Space to start the prompter. Read at your own pace.',
      'Press R again to stop. The take appears in the Takes list.',
      'Open the take to listen back and check the sound.',
      'Rename the take so you can find it later in Premiere.',
      'In Premiere, sync the camera clip and the audio with Synchronize, then Audio.'][i]).join('\n\n') },
  ];

  // speech-like test audio: bursts of tone + breath noise with pauses (48 kHz, 24-bit mono WAV)
  function makeSampleWav(seconds, seed) {
    const rate = 48000, n = Math.floor(seconds * rate), data = new Uint8Array(44 + n * 3), v = new DataView(data.buffer);
    const str = (o, x) => { for (let i = 0; i < x.length; i++) v.setUint8(o + i, x.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + n * 3, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 3, true); v.setUint16(32, 3, true); v.setUint16(34, 24, true);
    str(36, 'data'); v.setUint32(40, n * 3, true);
    let r = seed * 9301 + 49297; const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
    let o = 44, env = 0, target = 0, nextSwitch = 0, f0 = 140 + seed * 30;
    for (let i = 0; i < n; i++) {
      if (i >= nextSwitch) { const talking = rnd() > 0.3; target = talking ? 0.25 + rnd() * 0.45 : 0; nextSwitch = i + Math.floor(rate * (talking ? 0.12 + rnd() * 0.35 : 0.08 + rnd() * 0.5)); f0 = 110 + rnd() * 120; }
      env += (target - env) * 0.0025;
      const t = i / rate;
      const x = env * (0.55 * Math.sin(2 * Math.PI * f0 * t) + 0.25 * Math.sin(2 * Math.PI * f0 * 2.01 * t) + 0.12 * Math.sin(2 * Math.PI * f0 * 3.02 * t) + 0.08 * (rnd() * 2 - 1));
      const q = Math.round(Math.max(-1, Math.min(1, x)) * 0x7fffff);
      data[o++] = q & 255; data[o++] = (q >> 8) & 255; data[o++] = (q >> 16) & 255;
    }
    return new Blob([data], { type: 'audio/wav' });
  }
  // sample helpers: the Space Cam logo (from the page) as a thumbnail and as a short "camera" clip
  function sampleLogoImg() { return document.querySelector('.brand-logo'); }
  function sampleLogoThumb() {
    try {
      const im = sampleLogoImg(); if (!im?.naturalWidth) return null;
      const c = document.createElement('canvas'); c.width = 160; c.height = 90; const g = c.getContext('2d');
      const gr = g.createLinearGradient(0, 0, 160, 90); gr.addColorStop(0, '#26262b'); gr.addColorStop(1, '#0e0e10'); g.fillStyle = gr; g.fillRect(0, 0, 160, 90);
      g.drawImage(im, 52, 9, 56, 56); g.fillStyle = '#E6E6E4'; g.font = '600 10px Archivo, sans-serif'; g.textAlign = 'center'; g.fillText('Space Cam', 80, 80);
      return c.toDataURL('image/jpeg', 0.8);
    } catch { return null; }
  }
  async function sampleLogoVideo(seconds) {
    const fmt = WebcamCore.format, im = sampleLogoImg();
    if (!fmt || !im?.naturalWidth) return null;
    const c = document.createElement('canvas'); c.width = 640; c.height = 360; const g = c.getContext('2d');
    const draw = t => {
      const gr = g.createLinearGradient(0, 0, 640, 360); gr.addColorStop(0, '#26262b'); gr.addColorStop(1, '#0e0e10'); g.fillStyle = gr; g.fillRect(0, 0, 640, 360);
      const sz = 170 + 14 * Math.sin(t * 2.2); g.drawImage(im, 320 - sz / 2, 150 - sz / 2, sz, sz);
      g.fillStyle = '#F0F0EE'; g.font = '700 34px Archivo, sans-serif'; g.textAlign = 'center'; g.fillText('Space Cam', 320, 300);
      g.fillStyle = '#E8463A'; g.beginPath(); g.arc(40, 40, 9, 0, 7); g.fill(); g.fillStyle = '#F0F0EE'; g.font = '600 16px ui-monospace, monospace'; g.textAlign = 'left'; g.fillText('SAMPLE ' + t.toFixed(1) + 's', 58, 46);
    };
    try {
      const rec = new MediaRecorder(c.captureStream(30), { mimeType: fmt.mime, videoBitsPerSecond: 2_000_000 });
      const parts = []; rec.ondataavailable = e => e.data?.size && parts.push(e.data);
      const t0 = performance.now(); let raf = 0; const loop = () => { draw((performance.now() - t0) / 1000); raf = requestAnimationFrame(loop); };
      loop(); rec.start(500);
      await new Promise(r => setTimeout(r, seconds * 1000));
      await new Promise(r => { rec.onstop = r; rec.stop(); }); cancelAnimationFrame(raf);
      return { blob: new Blob(parts, { type: fmt.mime.split(';')[0] }), ext: fmt.ext };
    } catch { return null; }
  }
  async function writeStoredVideo(name, blob) {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('videos', { create: true });
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(blob); await w.close();
  }
  async function writeStored(name, blob) {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('takes', { create: true });
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(blob); await w.close();
  }
  const hasSample = () => takes.some(t => t.demo) || !!window.spaceCamScripts?.hasDemo();
  // Sample data on the live site too, for first-timers. It goes away by itself (remembered in this browser):
  // after 3 takes of your own or 7 days after the first visit, or right away with its ×. While samples are
  // loaded, "Remove samples" always stays so they can be cleaned up.
  if (!store.get('firstSeen', 0)) store.set('firstSeen', Date.now());
  const sampleX = h(`<button type="button" class="sc-sample-x" title="Hide sample data for good" aria-label="Hide sample data for good">✕</button>`);
  sampleBtn.after(sampleX);
  sampleX.onclick = () => { store.set('samplesHidden', true); renderSampleBtn(); };
  const samplesRetired = () => store.get('samplesHidden', false)
    || takes.filter(t => !t.demo && !t.recovered).length >= 3
    || Date.now() - store.get('firstSeen', Date.now()) > 7 * 864e5;
  function renderSampleBtn() {
    const on = hasSample(), retired = samplesRetired();
    sampleBtn.hidden = !on && retired;
    sampleX.hidden = on || retired;
    sampleBtn.className = 'sc-sample-btn' + (on ? ' on' : '');
    sampleBtn.textContent = on ? 'Remove samples' : 'Sample data';
    sampleBtn.title = on ? 'Remove the sample takes and scripts' : 'Load sample takes and scripts to try Space Cam';
  }
  async function removeSamples(quiet = false) {
    for (const t of takes.filter(t => t.demo)) {
      if (t.name) await audio.deleteStored(t.name).catch(() => {});
      if (t.videoName) await web.deleteStored(t.videoName).catch(() => {});
      idb.set('thumb:' + t.id, null).catch(() => {});
    }
    takes = takes.filter(t => !t.demo); saveTakes(); renderTakes();
    window.spaceCamScripts?.removeDemo();
    if (!quiet) toast('Sample data removed. Your own takes and scripts are untouched.', 'ok');
  }
  // first real take: samples out, button gone
  async function retireSamples() {
    if (store.get('samplesDone', false)) return;
    store.set('samplesDone', true);
    if (hasSample()) await removeSamples(true);
    renderSampleBtn();
  }
  sampleBtn.onclick = async () => {
    sampleBtn.disabled = true;
    try {
      if (hasSample()) await removeSamples();
      else {
        window.spaceCamScripts?.addDemo(SAMPLE_SCRIPTS);
        toast('Making sample takes…');
        const now = Date.now(), min = 60e3;
        const thumb = sampleLogoThumb();
        const clip = await sampleLogoVideo(4); // one short logo clip, used by both Mac-camera samples
        // every kind of take card: Mac camera ± mic, USB camera ± mic, audio only
        const specs = [
          { label: 'Sample · Mac camera + mic', secs: 12, mic: true, mac: true },
          { label: 'Sample · Mac camera, no mic', secs: 8, mic: false, mac: true },
          { label: 'Sample · USB camera + mic', secs: 24, mic: true, usb: true },
          { label: 'Sample · USB camera, no mic', secs: 15, mic: false, usb: true },
          { label: 'Sample · Audio only', secs: 18, mic: true },
        ];
        for (let i = 0; i < specs.length; i++) {
          const sp = specs[i], startedAt = now - (specs.length - i) * 7 * min, id = 'demo' + i + startedAt.toString(36);
          const tk = { id, no: i + 1, label: sp.label, startedAt, seconds: sp.secs, camera: !!sp.usb, audio: 'none', demo: true };
          if (sp.mic) {
            const wav = makeSampleWav(sp.secs, i + 1), name = `Sample-Take-${pad(i + 1)}_${startedAt}.wav`;
            await writeStored(name, wav); tk.name = name; tk.audio = 'sample'; await keepPeaks(tk, wav);
          }
          if (sp.mac && clip) {
            const vname = `Sample-Video-${pad(i + 1)}_${startedAt}.${clip.ext}`;
            await writeStoredVideo(vname, clip.blob); tk.videoName = vname; tk.video = 'kept';
            if (thumb) await idb.set('thumb:' + id, thumb);
          }
          takes.push(tk);
        }
        takes.sort((a, b) => a.startedAt - b.startedAt); saveTakes(); renderTakes();
        toast('Sample data loaded: 3 scripts and 5 takes, one of each kind. Open a take to play it.', 'ok');
      }
    } catch (e) { toast('Sample data failed: ' + (e?.message || e), 'error'); }
    sampleBtn.disabled = false; renderSampleBtn();
  };
  setTimeout(renderSampleBtn, 0);

  // ------------------------------------------------------------------ record (camera + audio together)
  function renderRec() {
    const recording = !!take;
    const armed = (src === 'sony' && cam.state === 'connected') || (src === 'mac' && webOn()) || audio.state !== 'off';
    ui.rec.classList.toggle('on', recording);
    ui.rec.classList.toggle('unarmed', !armed && !recording);
    ui.rec.title = armed ? 'Record camera + audio (R)' : 'Connect the camera or enable a microphone first';
    const s = take ? Math.floor((Date.now() - take.startedAt) / 1000) : 0;
    ui.recLabel.textContent = recording ? fmt(s) : 'Record';
    ui.badge.hidden = !recording; ui.badgeTime.textContent = fmt(s);
    const warn = recording && !!take.limit && s >= take.limit.sec - 60;
    ui.badge.classList.toggle('warn', warn); ui.rec.classList.toggle('warn', warn);
    ui.ccBadge.hidden = true; sendStageRec();
    if (big) { big.rec.classList.toggle('on', recording); big.recLabel.textContent = recording ? fmt(s) : 'Record'; big.badge.hidden = !recording; big.time.textContent = fmt(s); big.badge.classList.toggle('warn', warn); }
    renderCam(); renderMic();
  }

  async function startTake() {
    closeBig(); closeMicSet(); // the settings windows step aside for the take
    const camOk = src === 'sony' && cam.state === 'connected' && cam.has('record');
    const vidOk = src === 'mac' && webOn();
    const micReady = audio.state === 'ready';
    const micOk = micReady && !(isPhone && vidOk); // phone: the mic goes into the MP4, no separate audio file
    if (!camOk && !micReady && !vidOk) return toast('Nothing to record yet — Turn on the camera or the mic first.', '', { action: { label: 'Open Mic', fn: () => openRailTab('mic') } });
    if (player && !player.audio.paused) { player.audio.pause(); } // a take playing back would end up in the new recording
    if (!isPhone && (micOk || vidOk) && !folder && !store.get('folderChoice', '')) { // first take: ask once where takes go
      if ((await askSaveLocation()) === 'cancel') return;
    }
    if (!isPhone && (micOk || vidOk) && folder) await folderOk(true); // ask once while we still have the key press / click
    // everything that's connected records, or nothing does: a connected USB camera that can't be started stops the take
    if (src === 'sony' && cam.state === 'connected' && !camOk) return stopWarning('The camera can’t record from here', 'The camera is connected, but Space Cam can’t start its recording. Put it in movie mode (PC Remote) and press Record again. Nothing was recorded.');
    // camera on, mic off: ask once whether the camera records the sound itself (then a camera-only take is fine)
    if (!micReady && (camOk || vidOk) && !sessionStorage.getItem('spaceCam.noMicOk')) {
      const ok = await new Promise(resolve => {
        let done = false; const finish = v => { if (!done) { done = true; resolve(v); } };
        const mac = vidOk;
        const m = modal(`
          <div class="sc-modal-head"><div class="sc-modal-title">Your mic is off</div><button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button></div>
          <p class="sc-modal-p">${mac ? `The ${MACCAM.toLowerCase()} will record video without sound. Record anyway, or turn on the mic first?` : 'Is your camera recording the sound itself (its own or a plugged-in mic)? Then you can record without Space Cam’s mic.'}</p>
          <div class="sc-modal-row"><button type="button" class="btn ghost sc-nomic-mic">Turn on the mic</button><button type="button" class="btn primary sc-ok">${mac ? 'Record without sound' : 'Yes, record without mic'}</button></div>`, { onClose: () => finish(false) });
        const okBtn = m.wrap.querySelector('.sc-ok'); okBtn.focus();
        okBtn.onclick = () => { finish(true); m.close(); };
        m.wrap.querySelector('.sc-nomic-mic').onclick = () => { finish(false); m.close(); try { setRailTab('audio'); } catch {} ui.micOn?.click(); };
      });
      if (!ok) return;
      sessionStorage.setItem('spaceCam.noMicOk', '1'); // asked once per session
    }
    // Mac-camera video goes to the chosen folder piece by piece while recording (Chrome caps a site at ~10 GiB),
    // so browser storage only needs room for about two pieces. No folder (Downloads) or no permission: it all
    // stays in browser storage, as before.
    web.partsDir = vidOk && folder && await folderOk(true) ? folder : null;
    // Less than one minute of room in browser storage: don't start (the take would break within seconds).
    // Checked before a take number is used, so a refused start doesn't skip a Take_N.
    try {
      const need = (vidOk ? (web.partsDir ? PIECES_RESERVE / 60 : vidBps()) : 0) * 60 + (micOk ? audioBps() * 60 : 0);
      if (need) { const free = await storageFree(); if (free < need) return stopWarning('Not enough space to record', `Chrome has room for less than a minute of recording (${gb(free)} left for Space Cam). Takes are written on this Mac first, even when the folder is on a card. Save or delete takes still waiting in Recordings, or free space on the Mac, then try again.`); }
    } catch {}
    closeSaved();
    const started = new Date(), no = nextNo(), label = `Take_${no}`;
    let base = label;
    if (takes.some(t => t.name === `${base}.wav` || t.name === `${base}.mp3` || (t.videoName || '').startsWith(base + '.'))) base = `${label} (${pad(started.getHours())}${pad(started.getMinutes())}${pad(started.getSeconds())})`;
    const name = `${base}.wav`;
    const micTrack = micReady ? audio.stream?.getAudioTracks()[0] : null;
    if (vidOk && !isPhone && !web.partsDir) lowSpaceCheck(); // a heads-up only; never blocks the take
    const [a, c, v] = await Promise.all([micOk ? audio.startRecording(name) : false, camOk ? cam.startRecording() : false, vidOk ? web.startRecording(base, micTrack) : null]);
    // Everything starts together or nothing does: a take with the camera rolling but no audio (or the other way round)
    // can't be synced later. Undo whatever did start, and say what failed.
    const failed = [camOk && !c && 'the camera', vidOk && !v && 'the Mac camera', micOk && !a && 'the audio'].filter(Boolean);
    if (failed.length) {
      await Promise.all([a ? audio.stopRecording().then(() => audio.deleteStored(name)).catch(() => {}) : null,
        c ? cam.stopRecording() : null,
        v ? web.stopRecording().then(() => web.deleteStored(v)).catch(() => {}) : null]);
      return stopWarning('Recording didn’t start', `${failed.join(' and ')} didn’t start, so nothing was recorded${c ? ' (a second or two may be on the camera card)' : ''}. Check ${failed.length > 1 ? 'them' : 'it'} and try again.`);
    }
    take = { id: 't' + started.getTime().toString(36), series: 'st', no, label, name: a ? name : null, startedAt: started.getTime(), camera: !!c, audio: a ? 'recording' : 'none', video: v ? 'recording' : undefined, videoName: v || undefined };
    if (a && c) { // for the audio trim on save
      take.camLagMs = Math.max(0, cam.recordStartedAt - audio.recordStartedAt); take.camDelayMs = store.get('camDelayMs', CAM_DELAY_DEFAULT);
      console.info(`[sync] ${label}: camera accepted Record ${take.camLagMs} ms after the audio started; MP3 start will be trimmed by ${take.camLagMs + take.camDelayMs} ms`);
    }
    if (v) grabThumb(take.id); // card thumbnail from the Mac camera, ~1 s in
    if (v) { take.videoH = web.stream?.getVideoTracks()[0]?.getSettings().height || 0; take.micInVideo = !!micTrack; }
    // capture card (Cam Link 4K & co.): the HDMI picture arrives after the mic sound. Clap tests 17 Nov 2026 (A7 III 4K25 →
    // Cam Link 4K): Take_84, 5 claps measured by hand motion, sound ~120 ms before the hands met (Take_82/83 agree).
    // Corrected when saving: the MP4's sound track is moved 120 ms later (WebcamCore.shiftAudio, no re-encoding),
    // and an MP3 (only if 'mp3WithVideo' is on) gets the same silence in front.
    if (v && /cam ?link|capture|hdmi|elgato|usb video/i.test(web.label || '')) take.avShiftMs = store.get('hdmiDelayMs', 120);
    take.mark = window.spaceCamMarks?.start() || null; // where the take starts in the script
    if (take.mark) { // which script, and when each paragraph comes up (for the Script part and Coverage views)
      const sc = window.spaceCamMarks.script(take.mark.id);
      take.script = { id: take.mark.id, name: sc?.name || '', sig: take.mark.sig, count: window.spaceCamMarks.paras(take.mark.id).length, from: take.mark.from.p, to: take.mark.from.p, paras: [{ p: take.mark.from.p, t: 0 }] };
    }
    take.limit = await takeLimit(take);
    try { wake = await navigator.wakeLock?.request('screen'); } catch {}
    timer = setInterval(tick, 250); tick();
    sfx('start');
  }

  async function stopTake(reason = '') {
    if (!take) return;
    const t = take; take = null; clearInterval(timer); timer = null;
    if (!stopping) sfx('stop');
    try { window.spaceCamPrompter?.pause(); } catch {} // the script stops scrolling the moment recording stops
    try { // marker line in the script where it stopped (linked by id, so renames follow)
      const r = window.spaceCamMarks?.stop(t.mark, t.label || 'Take', Math.round((Date.now() - t.startedAt) / 1000), t.id);
      if (t.script) { if (r) { t.script.from = r.from.p; t.script.to = r.to.p; } else delete t.script; }
    } catch {}
    delete t.mark;
    try { await wake?.release(); } catch {} wake = null;
    const [a, , v] = await Promise.all([t.audio === 'recording' ? audio.stopRecording() : null, cam.recording ? cam.stopRecording() : null, t.video === 'recording' ? web.stopRecording() : null]);
    t.seconds = Math.round((Date.now() - t.startedAt) / 1000);
    if (t.audio === 'recording') {
      // If the mic dropped, the audio engine already closed the WAV itself; it's still in browser storage, so keep it.
      let ok = !!a;
      if (!ok && t.name) ok = await audio.getStoredFile(t.name).then(f => f.size > 44, () => false);
      t.audio = ok ? 'browser' : 'none'; // WAV is safe in browser storage
    }
    if (t.video === 'recording') t.video = v ? 'browser' : 'none';
    if (t.videoName && web.lastFrames) t.frames = web.lastFrames; // frame health (camera fps, frames Chrome dropped), for checking later
    if (t.audio === 'browser' && cleanOn()) { t.clean = true; t.cleanSet = cleanSet(); } // Clean up voice, applied on save with these settings
    takes.push(t); saveTakes(); renderTakes(); renderRec();
    try { renderSampleBtn(); } catch {} // 3rd take of your own: sample data goes away
    if (reason) { /* stopped by an error or a limit: stopTogether shows one card with the warning */ }
    else if (t.camera && t.audio !== 'browser' && t.video !== 'browser') savedCard(t, 'Clip on the camera card');
    else if (t.audio === 'browser' || t.video === 'browser') (cardShown.add(t), t.saving = true, savedCard(t, 'Saving…')); // one card only: it fills in where the files went when the save is done
    else toast(`${t.label || 'Take'} done`, 'ok');
    if (t.audio === 'browser' || t.video === 'browser') finishTake(t);
    if (src === 'sony') setTimeout(() => cam.refreshInfo(), 800);
  }

  // ---- Start together, stop together ----
  // The take ends at the first limit any part has: the camera's own clip limit (only bodies that have one),
  // the WAV file limit (4 GB), or browser storage running out. One minute's warning first.
  const CLIP_LIMIT_MODELS = /^(ILCE-7M3|ILCE-7RM3A?|ILCE-9|ILCE-6000|ILCE-6100|ILCE-6300|ILCE-6400|ILCE-6500)\b/i;
  async function takeLimit(t) {
    const lim = [];
    if (t.camera && CLIP_LIMIT_MODELS.test(String(cam.model || '').trim())) lim.push({ sec: LIMIT, why: `the ${cameraName(cam.model).replace(/ ·.*/, '')} stops every clip at 29:59` });
    let bps = 0; // bytes per second written to browser storage
    if (t.audio === 'recording') {
      const ab = audio.sampleRate * audio.channels * 3;
      bps += ab;
      lim.push({ sec: Math.floor((2 ** 32 - 1 - 44) / ab), why: 'an audio file can’t grow past 4 GB' });
    }
    t.bps = bps + (t.video === 'recording' ? 1 : 0); // > 0: the space check runs (spaceLeft works out the real rate)
    if (t.bps) {
      try {
        const sec = spaceLeft(t, await storageFree());
        if (sec < Infinity) lim.push({ sec: Math.max(10, sec), why: 'this Mac’s space for recordings ran out', space: true });
      } catch {}
    }
    return lim.sort((x, y) => x.sec - y.sec)[0] || null;
  }
  // Seconds of recording left in browser storage. Video counts in full only when it all stays there; when its
  // pieces go to the folder, browser storage just keeps room for about two pieces (PIECES_RESERVE).
  function spaceLeft(t, free) {
    const pieces = t.video === 'recording' && web.partsActive;
    const bps = (t.audio === 'recording' ? audioBps() : 0) + (t.video === 'recording' && !pieces ? vidBps() : 0);
    const room = free - (pieces ? PIECES_RESERVE : 0);
    if (room <= 0) return 0;
    return bps ? Math.floor(room * 0.95 / bps) : Infinity;
  }
  // Video takes are big (4K ≈ 0.26 GB a minute) and sit in browser storage until saved, then briefly exist twice
  // while they're copied into the folder. Chrome's storage estimate tracks free disk space closely enough to warn.
  async function lowSpaceCheck() {
    try {
      const { quota = 0, usage = 0 } = await navigator.storage.estimate();
      const vs = web.stream?.getVideoTracks()[0]?.getSettings() || {};
      const bytesPerMin = Math.min(50e6, Math.max(8e6, (vs.width || 1920) * (vs.height || 1080) * (vs.frameRate || 30) * 0.2)) / 8 * 60;
      const mins = Math.floor((quota - usage) / (bytesPerMin * 2)); // ×2: the copy into the folder
      if (mins < 10) spaceBanner(`Low disk space: room for about ${Math.max(0, mins)} min of ${vs.height >= 2160 ? '4K ' : ''}video`);
    } catch {}
  }
  // Red banner, same place and shape as the "new version" banner: it never covers or blocks the recording. ✕ hides it
  // for this session.
  function spaceBanner(text) {
    try { if (sessionStorage.getItem('spaceCam.spaceBannerOff')) return; } catch {}
    let el = document.getElementById('sc-space-banner');
    if (!el) {
      el = h(`<div id="sc-space-banner" role="status" aria-live="polite"><span class="sc-sb-txt"></span><span class="sc-sb-x" role="button" aria-label="Close" title="Close">✕</span></div>`);
      el.querySelector('.sc-sb-x').onclick = () => { el.classList.remove('show'); try { sessionStorage.setItem('spaceCam.spaceBannerOff', '1'); } catch {} };
      document.body.append(el);
    }
    el.querySelector('.sc-sb-txt').textContent = text;
    el.classList.toggle('below', !!document.querySelector('#update-toast.show'));
    requestAnimationFrame(() => el.classList.add('show'));
  }
  let stopping = false;
  async function stopTogether(reason) {
    if (!take || stopping) return;
    stopping = true; sfx('error');
    const t = take;
    const parts = [t.camera && 'camera', t.video === 'recording' && 'Mac camera', t.audio === 'recording' && 'audio'].filter(Boolean);
    try { await stopTake(reason); } finally { stopping = false; }
    // one card: the warning on top, what was saved, and the name box (waits for OK)
    const where = t.saving ? 'Saving…' : t.camera ? 'Clip on the camera card' : 'Nothing was recorded';
    savedCard(t, where, { error: `${reason[0].toUpperCase() + reason.slice(1)}. ${parts.length > 1 ? `The ${parts.join(' and ')} stopped together to stay in sync.` : 'The recording stopped.'} Shoot again to carry on.` });
  }
  function stopWarning(title, text) {
    sfx('error');
    const m = modal(`
      <div class="sc-modal-head"><div class="sc-modal-title">${esc(title)}</div><button type="button" class="sc-modal-x" data-close aria-label="Close">✕</button></div>
      <p class="sc-modal-p">${esc(text)}</p>
      <div class="sc-modal-row"><button type="button" class="btn primary" data-close>OK</button></div>`);
    m.wrap.querySelector('.btn.primary')?.focus();
  }
  // a part that stops on its own (unplugged, blocked, crashed) stops the rest
  audio.addEventListener('state', () => { if (take && take.audio === 'recording' && audio.state !== 'recording' && !stopping) stopTogether('the microphone stopped (unplugged or blocked)'); });
  web.addEventListener('state', () => { if (take && take.video === 'recording' && !web.recording && !stopping) stopTogether('the Mac camera stopped'); });
  web.addEventListener('partsoff', e => { console.warn('[video] pieces stay in browser storage:', e.detail.message); toast('Couldn’t write the video to the folder (card full or removed?). The rest of this take stays on this Mac, up to about 10 GB.', 'error'); });
  web.dirResolver = async () => (await folderOk(false)) ? folder : null; // pieces of an earlier take, after a reload or crash
  web.addEventListener('frames', e => {
    const f = e.detail; console.warn('[video] frames missing:', f);
    toast(`The picture is missing frames: ${f.deliveredFps} of ${Math.round(f.settingsFps || f.cameraFps)} per second${f.droppedPct ? ` (${f.droppedPct}% dropped)` : ''}. The Mac is busy: close other apps, or turn off Camera behind text and the Stage camera while recording.`, 'error');
  });
  web.addEventListener('full', () => { if (take && take.video === 'recording' && !stopping) stopTogether('this Mac’s space for recordings ran out (everything up to now is kept)'); });
  cam.addEventListener('state', e => { if (take && take.camera && e.detail.state === 'disconnected' && !stopping) stopTogether('the USB camera disconnected'); });

  function tick() {
    if (!take) return;
    if (take.script && take.mark) { // log the second each new paragraph reaches the reading line
      try {
        const sp = window.spaceCamMarks.spot(take.mark), ps = take.script.paras;
        if (sp && sp.p !== ps[ps.length - 1].p) { ps.push({ p: sp.p, t: Math.round((Date.now() - take.startedAt) / 100) / 10 }); if (ps.length > 400) ps.shift(); }
      } catch {}
    }
    const s = Math.floor((Date.now() - take.startedAt) / 1000), lim = take.limit;
    // Free space can shrink while recording (other apps, Chrome's own share): re-check every 10 s.
    if (take.bps && s && s % 10 === 0 && take.spaceAt !== s) {
      take.spaceAt = s; const t0 = take;
      storageFree().then(free => {
        if (take !== t0) return;
        const left = spaceLeft(t0, free), end = left === Infinity ? Infinity : s + Math.max(10, left);
        const other = t0.limit && !t0.limit.space ? t0.limit : t0.otherLimit; // the camera's 29:59 / WAV 4 GB limit stays
        if (t0.limit && !t0.limit.space) t0.otherLimit = t0.limit;
        t0.limit = other && other.sec <= end ? other : end === Infinity ? null : { sec: end, why: 'this Mac’s space for recordings ran out', space: true };
        if (left < 60 && !t0.spaceWarned) { t0.spaceWarned = true; toast('About one minute of space left — the take will stop and save by itself.', 'error'); }
      }).catch(() => {});
    }
    if (lim && s >= lim.sec) { if (take.camera && /29:59/.test(lim.why)) cam.markStoppedByCamera(); stopTogether(lim.why); return; }
    if (lim && !lim.space && s === lim.sec - 60) toast(`One minute left: ${lim.why}.`, 'error');
    renderRec();
  }

  async function toggleTake() {
    if (busy) return;
    busy = true;
    try { take ? await stopTake() : await startTake(); } finally { busy = false; renderRec(); }
  }
  ui.rec.onclick = () => { ui.rec.blur(); toggleTake(); };
  window.addEventListener('beforeunload', e => { if (take || takes.some(t => t.saving)) { e.preventDefault(); e.returnValue = ''; } });
  // Cmd/Ctrl+R: close the camera session cleanly first, then reload, so it reconnects without a replug.
  // (Cmd+Shift+R is left alone: hard reload still starts disconnected.)
  window.addEventListener('keydown', async e => {
    if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'r') return;
    if (cam.state !== 'connected' || take) return;
    e.preventDefault(); e.stopImmediatePropagation();
    toast('Reloading…');
    await cam.release();
    location.reload();
  }, true);
  window.addEventListener('pagehide', () => { if (cam.state === 'connected') cam.disconnect(); });
  // Too many camera engines loaded (each stays in memory until a reload, see cam-core.js): reload to free the
  // memory, but never during a take or while a take is saving. Settings, scripts and the camera come back by themselves.
  let engineReload = false;
  cam.addEventListener('engines', () => { engineReload = true; });
  setInterval(async () => {
    if (!engineReload || take || busy || takes.some(t => t.saving) || document.querySelector('.sc-modal')) return;
    engineReload = false;
    toast('Reloading to keep Space Cam running smoothly…');
    try { await cam.release(); } catch {}
    setTimeout(() => location.reload(), 1200);
  }, 3000);

  // ------------------------------------------------------------------ keys (prompter keys stay as they are)
  const typing = e => { const t = e.target; return t && (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && t.type !== 'range')); };
  function onKeyDown(e) {
    if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'r') { e.preventDefault(); if (!e.repeat) toggleTake(); }
    else if (k === 'a') { e.preventDefault(); if (!e.repeat) afDown(); }
    else if (k === 'arrowleft' || k === 'arrowright') { if (cam.state === 'connected' && cam.has('mf')) { e.preventDefault(); focusBy(k === 'arrowleft' ? -1 : 1); } }
    else if (k === 'g') { e.preventDefault(); setGrid(ui.grid.hidden); } // any camera (or none yet: the choice is remembered)
  }
  function onKeyUp(e) { if (e.key.toLowerCase() === 'a') afUp(); }
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('keyup', onKeyUp);

  setInterval(() => { if (cam.state === 'connected' && !take) cam.refreshInfo(); }, 60000);
  renderCam(); renderMic(); renderRec();
  // ready: the body now carries the real panel state; drop the early ones and allow the slide animation again
  requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.remove('scp-l', 'scp-r', 'scp-loading')));
}
