#!/usr/bin/env node
// Deck — local server for the Mac. Zero dependencies; plain Node.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const PORT = Number(process.env.DECK_PORT || 7777);
const ROOT = __dirname;
const PUB = path.join(ROOT, 'public');
const DATA = process.env.DECK_DATA || (process.platform === 'darwin'
  ? path.join(os.homedir(), 'Library', 'Application Support', 'Deck', 'data')
  : path.join(ROOT, 'data'));
const STATE_FILE = path.join(DATA, 'state.json');
const CACHE = path.join(DATA, 'icons');
const CONFIG_FILE = path.join(DATA, 'config.json');
const SECRET_FILE = path.join(DATA, 'secret.json');
fs.mkdirSync(CACHE, { recursive: true });

// ---------- helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uid = () => crypto.randomBytes(5).toString('hex');
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJSON(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1));
  fs.renameSync(tmp, file);
}
function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: opts.timeout || 15000, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message || '').toString().trim().slice(0, 300)));
      else resolve(stdout.toString());
    });
  });
}
function pipeTo(cmd, args, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    p.on('error', reject);
    p.on('close', (c) => (c === 0 ? resolve() : reject(new Error(cmd + ' exit ' + c))));
    p.stdin.end(input);
  });
}
const osa = (script) => run('/usr/bin/osascript', ['-e', script]);

// ---------- secrets / pairing ----------
let secret = readJSON(SECRET_FILE, null);
function newPin() { return String(crypto.randomInt(0, 1000000)).padStart(6, '0'); }
if (!secret || !secret.pin) {
  secret = { pin: newPin(), tokens: [] };
  writeJSON(SECRET_FILE, secret);
}
let pairFails = [];
function pairLocked() {
  const now = Date.now();
  pairFails = pairFails.filter((t) => now - t < 5 * 60 * 1000);
  return pairFails.length >= 6;
}

// ---------- apps ----------
let appsCache = { at: 0, list: [] };
function listApps() {
  if (Date.now() - appsCache.at < 30000) return appsCache.list;
  const dirs = ['/Applications', '/System/Applications', '/System/Applications/Utilities',
    path.join(os.homedir(), 'Applications')];
  const out = new Map();
  const scan = (d, depth) => {
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name.startsWith('.')) continue;
      const p = path.join(d, e.name);
      if (e.name.endsWith('.app')) out.set(p, { name: e.name.slice(0, -4), path: p });
      else if (depth < 1 && (e.isDirectory() || e.isSymbolicLink())) scan(p, depth + 1);
    }
  };
  dirs.forEach((d) => scan(d, 0));
  const list = [...out.values()].filter((a) => a.name !== 'Deck')
    .sort((a, b) => a.name.localeCompare(b.name));
  appsCache = { at: Date.now(), list };
  return list;
}
async function appIcon(appPath) {
  const out = path.join(CACHE, crypto.createHash('sha1').update(appPath).digest('hex') + '.png');
  if (fs.existsSync(out)) return out;
  const res = path.join(appPath, 'Contents', 'Resources');
  let icns = null;
  try {
    let name = (await run('/usr/bin/plutil', ['-extract', 'CFBundleIconFile', 'raw', '-o', '-',
      path.join(appPath, 'Contents', 'Info.plist')])).trim();
    if (name) {
      if (!name.endsWith('.icns')) name += '.icns';
      if (fs.existsSync(path.join(res, name))) icns = path.join(res, name);
    }
  } catch { /* no CFBundleIconFile */ }
  if (!icns) {
    try {
      const f = fs.readdirSync(res).filter((x) => x.endsWith('.icns'));
      if (f.length) icns = path.join(res, f.find((x) => /icon/i.test(x)) || f[0]);
    } catch { /* ignore */ }
  }
  if (!icns) throw new Error('no icon');
  await run('/usr/bin/sips', ['-s', 'format', 'png', '-Z', '192', icns, '--out', out]);
  return out;
}

// ---------- actions ----------
const KEYCODES = {
  KeyA: 0, KeyS: 1, KeyD: 2, KeyF: 3, KeyH: 4, KeyG: 5, KeyZ: 6, KeyX: 7, KeyC: 8, KeyV: 9, KeyB: 11,
  KeyQ: 12, KeyW: 13, KeyE: 14, KeyR: 15, KeyY: 16, KeyT: 17, Digit1: 18, Digit2: 19, Digit3: 20,
  Digit4: 21, Digit6: 22, Digit5: 23, Equal: 24, Digit9: 25, Digit7: 26, Minus: 27, Digit8: 28,
  Digit0: 29, BracketRight: 30, KeyO: 31, KeyU: 32, BracketLeft: 33, KeyI: 34, KeyP: 35, Enter: 36,
  KeyL: 37, KeyJ: 38, Quote: 39, KeyK: 40, Semicolon: 41, Backslash: 42, Comma: 43, Slash: 44,
  KeyN: 45, KeyM: 46, Period: 47, Tab: 48, Space: 49, Backquote: 50, Backspace: 51, Escape: 53,
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109, F11: 103,
  F12: 111, ArrowLeft: 123, ArrowRight: 124, ArrowDown: 125, ArrowUp: 126, Home: 115, End: 119,
  PageUp: 116, PageDown: 121, Delete: 117,
};
const MODS = { cmd: 'command down', shift: 'shift down', alt: 'option down', ctrl: 'control down' };
function keyScript(code, mods) {
  const kc = KEYCODES[code];
  if (kc === undefined) throw new Error('Unknown key: ' + code);
  const m = (mods || []).map((x) => MODS[x]).filter(Boolean);
  return `tell application "System Events" to key code ${kc}` + (m.length ? ` using {${m.join(', ')}}` : '');
}
const q = (str) => '"' + String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

// ---- live system state (cached) ----
let psCache = { at: 0, text: '' };
async function processList() {
  if (Date.now() - psCache.at > 1500) {
    try { psCache = { at: Date.now(), text: await run('/bin/ps', ['-axo', 'comm=']) }; }
    catch { psCache = { at: Date.now(), text: '' }; }
  }
  return psCache.text;
}
async function appRunning(appPath) {
  if (!appPath) return false;
  return (await processList()).includes(appPath + '/Contents/MacOS/');
}
let volCache = { at: 0, muted: false, volume: 50 };
async function volumeState(force) {
  if (process.platform !== 'darwin') return volCache;
  if (force || Date.now() - volCache.at > 2500) {
    try {
      const out = await osa('set v to get volume settings\nreturn ((output volume of v) as text) & "," & ((output muted of v) as text)');
      const [v, m] = out.trim().split(',');
      volCache = { at: Date.now(), volume: Number(v) || 0, muted: m === 'true' };
    } catch { volCache.at = Date.now(); }
  }
  return volCache;
}
async function isRunning(name) {
  try { await run('/usr/bin/pgrep', ['-x', name]); return true; } catch { return false; }
}
async function media(cmd) {
  if (cmd === 'volup') { volCache.at = 0; return osa('set volume output volume (((output volume of (get volume settings)) + 6))'); }
  if (cmd === 'voldown') { volCache.at = 0; return osa('set volume output volume (((output volume of (get volume settings)) - 6))'); }
  if (cmd === 'mute') { volCache.at = 0; return osa('set volume output muted (not (output muted of (get volume settings)))'); }
  const verb = { playpause: 'playpause', next: 'next track', prev: 'previous track' }[cmd];
  if (!verb) throw new Error('Unknown media command');
  for (const app of ['Spotify', 'Music']) {
    if (await isRunning(app)) return osa(`tell application "${app}" to ${verb}`);
  }
  throw new Error('Spotify or Music is not running');
}
const SYSTEM = {
  lock: () => osa(keyScript('KeyQ', ['ctrl', 'cmd'])),
  displaysleep: () => run('/usr/bin/pmset', ['displaysleepnow']),
  sleep: () => run('/usr/bin/pmset', ['sleepnow']),
  darkmode: () => osa('tell application "System Events" to tell appearance preferences to set dark mode to not dark mode'),
  shot_area: () => osa(keyScript('Digit4', ['cmd', 'shift'])),
  shot_area_clip: () => osa(keyScript('Digit4', ['ctrl', 'cmd', 'shift'])),
  shot_screen: () => osa(keyScript('Digit3', ['cmd', 'shift'])),
  shot_tool: () => osa(keyScript('Digit5', ['cmd', 'shift'])),
  mission: () => run('/usr/bin/open', ['-a', 'Mission Control']),
  showdesktop: () => run('/usr/bin/open', ['-a', 'Mission Control', '--args', '1']),
  appwindows: () => run('/usr/bin/open', ['-a', 'Mission Control', '--args', '2']),
  spotlight: () => osa(keyScript('Space', ['cmd'])),
  emptytrash: () => osa('tell application "Finder" to empty trash'),
  brightup: () => osa('tell application "System Events" to key code 144'),
  brightdown: () => osa('tell application "System Events" to key code 145'),
};
async function appAction(a) {
  const hasPath = a.path && a.path.endsWith('.app') && fs.existsSync(a.path);
  const name = a.name || (hasPath ? path.basename(a.path, '.app') : '');
  if (!name) throw new Error('No app selected');
  const open = () => (hasPath ? run('/usr/bin/open', [a.path]) : run('/usr/bin/open', ['-a', name]));
  const op = a.op || 'open';
  psCache.at = 0;
  if (op === 'open') return open();
  if (op === 'quit') return osa(`tell application ${q(name)} to quit`);
  if (op === 'hide') return osa(`tell application "System Events" to set visible of (first process whose name is ${q(name)}) to false`);
  if (op === 'toggle') {
    let front = '';
    try { front = (await osa('tell application "System Events" to get name of first process whose frontmost is true')).trim(); } catch { /* ignore */ }
    if (front === name) return osa(`tell application "System Events" to set visible of (first process whose name is ${q(name)}) to false`);
    return open();
  }
  throw new Error('Unknown app action');
}
async function doAction(a) {
  switch (a.type) {
    case 'app': return appAction(a);
    case 'url': {
      let u = String(a.url || '').trim();
      if (!u) throw new Error('URL is empty');
      if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
      return run('/usr/bin/open', [u]);
    }
    case 'path': {
      let p = String(a.path || '').trim();
      if (p.startsWith('~')) p = path.join(os.homedir(), p.slice(1));
      if (!fs.existsSync(p)) throw new Error('File or folder not found');
      return run('/usr/bin/open', [p]);
    }
    case 'hotkey':
      if (!a.code) throw new Error('No shortcut recorded');
      return osa(keyScript(a.code, a.mods));
    case 'text': {
      let old = null;
      try { old = await run('/usr/bin/pbpaste', []); } catch { /* ignore */ }
      await pipeTo('/usr/bin/pbcopy', [], String(a.text || ''));
      await osa(keyScript('KeyV', ['cmd']));
      if (a.enter) { await sleep(120); await osa(keyScript('Enter', [])); }
      if (old !== null) { await sleep(450); await pipeTo('/usr/bin/pbcopy', [], old).catch(() => {}); }
      return;
    }
    case 'shortcut':
      if (!a.name) throw new Error('Shortcut name is empty');
      return run('/usr/bin/shortcuts', ['run', String(a.name)], { timeout: 60000 });
    case 'shell':
      return run('/bin/zsh', ['-lc', String(a.command || '')], { timeout: 60000 });
    case 'applescript':
      return run('/usr/bin/osascript', ['-e', String(a.script || '')], { timeout: 60000 });
    case 'media':
      return media(a.cmd || 'playpause');
    case 'volume':
      volCache.at = 0;
      return osa('set volume output volume ' + Math.max(0, Math.min(100, Number(a.level) || 0)));
    case 'system': {
      const f = SYSTEM[a.cmd];
      if (!f) throw new Error('Unknown system action');
      return f();
    }
    case 'delay':
      return sleep(Math.max(0, Math.min(Number(a.ms) || 0, 10000)));
    case 'page': case 'back':
      return; // handled in the UI
    default:
      throw new Error('Unknown action type: ' + a.type);
  }
}
async function runActions(list) { for (const a of list || []) await doAction(a); }

// ---- per-key state ----
let toggles = readJSON(STATE_FILE, {});
function firstApp(b) { return (b.actions || []).find((a) => a.type === 'app' && a.path); }
async function keyOn(b) {
  if (b.mode !== 'toggle') return false;
  if (b.stateSrc === 'mute') return (await volumeState()).muted;
  if (b.stateSrc === 'app') { const a = firstApp(b); return a ? appRunning(a.path) : false; }
  return !!toggles[b.id];
}
async function pressButton(b, hold) {
  if (b.enabled === false) throw new Error('This key is disabled');
  if (hold && (b.holdActions || []).length) { await runActions(b.holdActions); return {}; }
  if (b.mode === 'toggle') {
    const on = await keyOn(b);
    await runActions(on && (b.offActions || []).length ? b.offActions : b.actions);
    if (!b.stateSrc || b.stateSrc === 'manual') { toggles[b.id] = !on; writeJSON(STATE_FILE, toggles); }
    return { on: !on };
  }
  await runActions(b.actions);
  return {};
}
async function liveState() {
  const on = {}, running = {};
  let needVol = false;
  const all = [];
  for (const p of config.pages) for (const b of p.buttons) if (b) all.push(b);
  for (const b of all) if (b.mode === 'toggle' && b.stateSrc === 'mute') needVol = true;
  if (needVol) await volumeState();
  for (const b of all) {
    if (b.mode === 'toggle') { if (await keyOn(b)) on[b.id] = 1; }
    else { const a = firstApp(b); if (a && await appRunning(a.path)) running[b.id] = 1; }
  }
  return { on, running };
}

// ---------- config ----------
function btn(title, icon, color, actions, extra) {
  return Object.assign({ id: uid(), title, icon: { t: 'lib', v: icon }, color, showTitle: true, actions }, extra);
}
function defaultConfig() {
  const apps = process.platform === 'darwin' ? listApps() : [];
  const find = (re) => apps.find((a) => re.test(a.name));
  const appBtn = (re, title, icon, color) => {
    const a = find(re);
    if (!a) return null;
    return btn(title || a.name, icon, color, [{ type: 'app', name: a.name, path: a.path, op: 'open' }], { icon: { t: 'app', v: a.path } });
  };
  const url = (title, icon, color, u) => btn(title, icon, color, [{ type: 'url', url: u }]);
  const hk = (title, icon, color, code, mods) => btn(title, icon, color, [{ type: 'hotkey', code, mods }]);
  const md = (title, icon, color, cmd) => btn(title, icon, color, [{ type: 'media', cmd }]);
  const sy = (title, icon, color, cmd, extra) => btn(title, icon, color, [{ type: 'system', cmd }], extra);
  const pad = (list, n) => { const l = list.filter(Boolean).slice(0, n); while (l.length < n) l.push(null); return l; };
  const A = '#ff9f2e', B = '#3b9dff', G = '#30d27c', R = '#ff4d5e', P = '#a274ff', C = '#22d3ee', K = '#ff5fa8', W = '#c9d1e3';

  const work = [
    appBtn(/^Google Chrome$/, 'Chrome', 'globe', B),
    appBtn(/Photoshop/, 'Photoshop', 'image', B),
    appBtn(/Premiere/, 'Premiere', 'video', P),
    appBtn(/^Canva$/, 'Canva', 'sparkle', C),
    appBtn(/^Telegram/, 'Telegram', 'send', B),
    appBtn(/^WhatsApp/, 'WhatsApp', 'chat', G),
    appBtn(/^Spotify$/, 'Spotify', 'music', G),
    appBtn(/^Slack$/, 'Slack', 'hash', P),
    appBtn(/^Discord$/, 'Discord', 'chat', P),
    appBtn(/^Notes$/, 'Notes', 'edit', A),
    md('Previous', 'prev', G, 'prev'),
    md('Play / Pause', 'playpause', G, 'playpause'),
    md('Next', 'next', G, 'next'),
    md('Volume −', 'voldown', W, 'voldown'),
    md('Volume +', 'volup', W, 'volup'),
    btn('Mute', 'mute', R, [{ type: 'media', cmd: 'mute' }], { mode: 'toggle', stateSrc: 'mute', onTitle: 'Muted' }),
  ];
  const web = [
    url('Instagram', 'camera', K, 'https://www.instagram.com'),
    url('X', 'x', W, 'https://x.com'),
    url('YouTube', 'tv', R, 'https://www.youtube.com'),
    url('Gmail', 'mail', R, 'https://mail.google.com'),
    url('Claude', 'sparkle', A, 'https://claude.ai'),
    url('Telegram Web', 'send', B, 'https://web.telegram.org'),
    url('Canva', 'layers', C, 'https://www.canva.com'),
    url('Drive', 'folder', G, 'https://drive.google.com'),
    url('Translate', 'type', B, 'https://translate.google.com'),
    url('Calendar', 'calendar', B, 'https://calendar.google.com'),
  ];
  const sys = [
    sy('Screenshot', 'crop', P, 'shot_area'),
    sy('To Clipboard', 'copy', P, 'shot_area_clip'),
    sy('Record', 'record', R, 'shot_tool'),
    sy('Mission Control', 'window', W, 'mission'),
    sy('Show Desktop', 'monitor', W, 'showdesktop'),
    sy('Dark Mode', 'moon', A, 'darkmode'),
    sy('Lock', 'lock', R, 'lock', { confirm: true }),
    sy('Display Off', 'power', R, 'displaysleep', { confirm: true }),
    hk('Copy', 'copy', B, 'KeyC', ['cmd']),
    hk('Paste', 'clipboard', B, 'KeyV', ['cmd']),
    hk('Undo', 'undo', B, 'KeyZ', ['cmd']),
    hk('New Tab', 'plus', G, 'KeyT', ['cmd']),
    hk('Close Tab', 'x', R, 'KeyW', ['cmd']),
    btn('Downloads', 'download', A, [{ type: 'path', path: '~/Downloads' }]),
    btn('Desktop', 'folder', A, [{ type: 'path', path: '~/Desktop' }]),
  ];
  return {
    cols: 5, rows: 3, settings: { sound: true, glow: 70, hints: true },
    pages: [
      { id: uid(), name: 'Work', buttons: pad(work, 15) },
      { id: uid(), name: 'Web', buttons: pad(web, 15) },
      { id: uid(), name: 'System', buttons: pad(sys, 15) },
    ],
  };
}
let config = readJSON(CONFIG_FILE, null);
if (!config || !Array.isArray(config.pages)) {
  config = defaultConfig();
  config.rev = 1;
  writeJSON(CONFIG_FILE, config);
}
function validConfig(c) {
  if (!c || !Array.isArray(c.pages) || !c.pages.length || c.pages.length > 30) return false;
  const n = (c.cols | 0) * (c.rows | 0);
  if (n < 1 || n > 60) return false;
  return c.pages.every((p) => p && typeof p.name === 'string' && Array.isArray(p.buttons) && p.buttons.length <= 60 &&
    p.buttons.every((b) => b === null || (typeof b === 'object' && Array.isArray(b.actions))));
}
function findButton(id) {
  for (const p of config.pages) for (const b of p.buttons) if (b && b.id === id) return b;
  return null;
}

// ---------- http ----------
const sse = new Set();
function broadcast(event) { for (const r of sse) r.write(`event: ${event}\ndata: ${config.rev}\n\n`); }
setInterval(() => { for (const r of sse) r.write(': ping\n\n'); }, 25000).unref();

function lanInfo() {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) ips.push(i.address);
  }
  let hn = os.hostname().toLowerCase();
  const names = [hn];
  if (!hn.includes('.')) names.push(hn + '.local');
  return { ips, names };
}
function context(req) {
  const ra = req.socket.remoteAddress || '';
  const loop = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1';
  const hn = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  const localHost = hn === 'localhost' || hn === '127.0.0.1' || hn === '::1';
  const lan = lanInfo();
  const allowed = localHost || lan.ips.includes(hn) || lan.names.includes(hn);
  const local = loop && localHost;
  const m = /(?:^|;\s*)deck_token=([a-f0-9]{48})/.exec(req.headers.cookie || '');
  const paired = local || (!!m && secret.tokens.includes(m[1]));
  let sameOrigin = true;
  if (req.headers.origin) {
    try { sameOrigin = new URL(req.headers.origin).host === req.headers.host; } catch { sameOrigin = false; }
  }
  return { allowed, local, paired, sameOrigin };
}
function send(res, code, obj, headers) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers));
  res.end(body);
}
function readBody(req, limit = 12 << 20) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.png': ['icon.png', 'image/png'],
  '/apple-touch-icon.png': ['icon.png', 'image/png'],
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    const c = context(req);
    if (!c.allowed) return send(res, 403, { error: 'host not allowed' });
    const p = url.pathname;

    if (req.method === 'GET' && STATIC[p]) {
      const [file, type] = STATIC[p];
      const data = fs.readFileSync(path.join(PUB, file));
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'" });
      return res.end(data);
    }
    if (!p.startsWith('/api/')) return send(res, 404, { error: 'not found' });

    if (req.method !== 'GET') {
      if (req.headers['x-deck'] !== '1' || !c.sameOrigin) return send(res, 403, { error: 'forbidden' });
    }

    if (p === '/api/me' && req.method === 'GET') {
      const out = { local: c.local, paired: c.paired, mac: process.platform === 'darwin' };
      if (c.local) {
        const lan = lanInfo();
        out.pin = secret.pin;
        out.devices = secret.tokens.length;
        out.urls = [...lan.ips.map((ip) => `http://${ip}:${PORT}`),
          ...lan.names.filter((n) => n.endsWith('.local')).map((n) => `http://${n}:${PORT}`)];
      }
      return send(res, 200, out);
    }
    if (p === '/api/pair' && req.method === 'POST') {
      if (pairLocked()) return send(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      const body = await readBody(req, 1024);
      const pin = String(body.pin || '');
      const ok = pin.length === 6 && crypto.timingSafeEqual(Buffer.from(pin.padEnd(6)), Buffer.from(secret.pin));
      if (!ok) { pairFails.push(Date.now()); return send(res, 401, { error: 'Wrong code' }); }
      const token = crypto.randomBytes(24).toString('hex');
      secret.tokens.push(token);
      if (secret.tokens.length > 20) secret.tokens.shift();
      writeJSON(SECRET_FILE, secret);
      return send(res, 200, { ok: true }, { 'Set-Cookie': `deck_token=${token}; Path=/; Max-Age=63072000; HttpOnly; SameSite=Strict` });
    }

    if (!c.paired) return send(res, 401, { error: 'unpaired' });

    if (p === '/api/config' && req.method === 'GET') return send(res, 200, config);
    if (p === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(': hi\n\n');
      sse.add(res);
      req.on('close', () => sse.delete(res));
      return;
    }
    if (p === '/api/state' && req.method === 'GET') return send(res, 200, await liveState());
    if (p === '/api/press' && req.method === 'POST') {
      const body = await readBody(req, 4096);
      const b = findButton(String(body.id || ''));
      if (!b) return send(res, 404, { error: 'Key not found' });
      const pre = Math.max(0, Math.min(Number(body.predelay) || 0, 1000));
      if (pre) await sleep(pre);
      try {
        return send(res, 200, Object.assign({ ok: true }, await pressButton(b, !!body.hold)));
      } catch (e) {
        return send(res, 500, { error: e.message || 'Failed' });
      }
    }
    if (p === '/api/appicon' && req.method === 'GET') {
      const ap = url.searchParams.get('path') || '';
      if (!listApps().some((a) => a.path === ap)) return send(res, 404, { error: 'no app' });
      try {
        const file = await appIcon(ap);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' });
        return res.end(fs.readFileSync(file));
      } catch { return send(res, 404, { error: 'no icon' }); }
    }

    // ---- Mac only ----
    if (!c.local) return send(res, 403, { error: 'Editing is only allowed on the Mac itself' });

    if (p === '/api/config' && req.method === 'PUT') {
      const body = await readBody(req);
      if (!validConfig(body)) return send(res, 400, { error: 'Invalid layout' });
      body.rev = (config.rev || 0) + 1;
      config = body;
      writeJSON(CONFIG_FILE, config);
      broadcast('config');
      return send(res, 200, { ok: true, rev: config.rev });
    }
    if (p === '/api/apps' && req.method === 'GET') return send(res, 200, { apps: listApps() });
    if (p === '/api/defaults' && req.method === 'POST') {
      const rev = (config.rev || 0) + 1;
      appsCache.at = 0;
      config = defaultConfig(); config.rev = rev;
      writeJSON(CONFIG_FILE, config);
      broadcast('config');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/reset-pairing' && req.method === 'POST') {
      secret = { pin: newPin(), tokens: [] };
      writeJSON(SECRET_FILE, secret);
      return send(res, 200, { ok: true, pin: secret.pin });
    }
    if (p === '/api/test' && req.method === 'POST') {
      const body = await readBody(req, 1 << 20);
      try {
        await runActions((body.actions || []).slice(0, 30));
        return send(res, 200, { ok: true });
      } catch (e) { return send(res, 500, { error: e.message || 'Failed' }); }
    }
    return send(res, 404, { error: 'not found' });
  } catch (e) {
    try { send(res, 500, { error: 'server error' }); } catch { /* ignore */ }
  }
});
server.on('error', (e) => { console.error('Deck:', e.message); process.exit(1); });
server.listen(PORT, '0.0.0.0', () => {
  const lan = lanInfo();
  console.log(`Deck is running:  http://localhost:${PORT}`);
  lan.ips.forEach((ip) => console.log(`iPhone:           http://${ip}:${PORT}   (pairing code: ${secret.pin})`));
});
