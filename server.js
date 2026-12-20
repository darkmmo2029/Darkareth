// Drakareth server: serves the game (index.html) and runs multiplayer + saves over one WebSocket at /ws.
// Start it with:  npm install   then   npm start      (then open http://localhost:8080)
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 8080;
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const INDEX = path.join(__dirname, 'index.html');
const MAX_PLAYERS = Number(process.env.MAX_PLAYERS) || 200;

// ---------- saved documents (heroes, friends, names, guilds) ----------
// Point DATA_FILE at a persistent volume for a single-writer service.
// Keep the previous verified generation, even if the current file is unreadable.
const backup=DATA_FILE+'.bak';
const folder=path.dirname(DATA_FILE);
fs.mkdirSync(folder,{recursive:true,mode:0o700});
function readSave(file){
  try{
    const text=fs.readFileSync(file,'utf8');
    const data=JSON.parse(text);
    if(!data||Array.isArray(data)||typeof data!=='object'||
      Object.values(data).some(v=>!v||typeof v!=='object'||Array.isArray(v)))throw Error('Invalid document store');
    return {data,text}
  }catch(err){
    if(err.code==='ENOENT')return null;
    if(err.code)throw err;
    console.error('Invalid save file:',file);
    return {invalid:true}
  }
}
let initial=readSave(DATA_FILE);
let previous=initial?.data?null:readSave(backup);
let source=initial?.data?initial:previous?.data?previous:null;
if(!source&&(initial||previous||fs.existsSync(DATA_FILE+'.tmp')||process.env.REQUIRE_EXISTING_SAVE==='1')){
  throw Error('No verified save generation. Refusing to start an empty world.')
}
let store=source?.data||{},verified=source?.text,dirty=!!(source&&!initial?.data),writing=null,stopping=false;
source=initial=previous=null;
if(dirty)console.warn('Loaded backup. Rebuilding primary on the next save.');
console.log('Loaded',Object.keys(store).length,'saved documents.');
async function commitFile(file,text){
  const tmp=file+'.tmp';
  const fd=await fs.promises.open(tmp,'w',0o600);
  try{await fd.writeFile(text);await fd.sync()}finally{await fd.close()}
  await fs.promises.rename(tmp,file);
  if(process.platform!=='win32'){
    const dir=await fs.promises.open(folder,'r');
    try{await dir.sync()}finally{await dir.close()}
  }
}
function flush(){
  if(writing)return writing;
  if(!dirty)return Promise.resolve(true);
  dirty=false;
  const next=JSON.stringify(store);
  writing=(async()=>{
    try{
      await commitFile(backup,verified??next);
      await commitFile(DATA_FILE,next);
      verified=next;
      return true
    }catch(err){
      dirty=true;
      console.error('Save failed. Will retry.',err.message);
      return false
    }finally{writing=null}
  })();
  return writing
}
const timer=setInterval(flush,5000);
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,async()=>{
  if(stopping)return;
  stopping=true;
  clearInterval(timer);
  server.close();
  for(const ws of wss.clients)ws.terminate();
  if(writing)await writing;
  for(let attempt=0;dirty&&attempt<3;attempt++)await flush();
  process.exit(dirty?1:0)
});

const SEG = /^[A-Za-z0-9_-]{1,64}$/;
const validPath = p => typeof p === 'string' && p.length < 300 && p.split('/').every(s => SEG.test(s));
// Who may read/write what:
//   data/users/<uid>/...   only that player (private saves, friends list)
//   names/<uid>, guilds/<uid>, ah/<uid>, ahb/<uid>   everyone can read, only that player can write
//   (unique names, guilds, and the auction house: listings and purchase claims)
function canRead(uid, p) {
  const s = p.split('/');
  if (s[0] === 'data') return s[1] === 'users' && s[2] === uid;
  if (s[0] === 'names' || s[0] === 'guilds' || s[0] === 'ah' || s[0] === 'ahb') return s.length <= 2;
  return false;
}
function canWrite(uid, p) {
  const s = p.split('/');
  if (s[0] === 'data') return s[1] === 'users' && s[2] === uid && s.length >= 4;
  if (s[0] === 'names' || s[0] === 'guilds' || s[0] === 'ah' || s[0] === 'ahb') return s.length === 2 && s[1] === uid;
  return false;
}
function bytesFor(uid) {
  let n = 0;
  for (const k in store) if (k.startsWith(`data/users/${uid}/`) || k === `names/${uid}` || k === `guilds/${uid}` || k === `ah/${uid}` || k === `ahb/${uid}`) n += JSON.stringify(store[k]).length;
  return n;
}

// ---------- web server ----------
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/health') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('ok'); return; }
  if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
    fs.readFile(INDEX, (err, buf) => {
      if (err) { res.writeHead(500); res.end('index.html is missing next to server.js'); return; }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      res.end(buf);
    });
    return;
  }
  // Public art only. Keep save data, code outside the allowlist and arbitrary paths private.
  if (req.method === 'GET' && (url === '/fantasy.mjs' || url === '/three-runtime.mjs' ||
      /^\/models\/[A-Za-z0-9_-]+\.(glb|gltf|bin|png|webp|jpg)$/.test(url))) {
    const file = path.join(__dirname, url.slice(1));
    const types = {'.mjs':'text/javascript', '.glb':'model/gltf-binary', '.gltf':'model/gltf+json',
      '.bin':'application/octet-stream', '.png':'image/png', '.webp':'image/webp', '.jpg':'image/jpeg'};
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); res.end('Art file missing'); return; }
      const tag = 'W/"' + st.size + '-' + Math.round(st.mtimeMs) + '"';
      res.setHeader('ETag', tag);
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      res.setHeader('Vary', 'Accept-Encoding');
      if (req.headers['if-none-match'] === tag) { res.writeHead(304); res.end(); return; }
      res.setHeader('Content-Type', types[path.extname(file)]);
      const stream = fs.createReadStream(file);
      stream.on('error', () => res.destroy());
      if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
        res.setHeader('Content-Encoding', 'gzip');
        stream.pipe(require('zlib').createGzip({level: 4})).pipe(res);
      } else stream.pipe(res);
    });
    return;
  }
  // app files: icon, app info and the small app helper
  const STATIC = { '/desert-rift.webp': 'image/webp', '/manifest.webmanifest': 'application/manifest+json', '/sw.js': 'text/javascript', '/icon-192.png': 'image/png', '/icon-512.png': 'image/png', '/apple-touch-icon.png': 'image/png', '/favicon.ico': 'image/png' };
  if (req.method === 'GET' && STATIC[url]) {
    const file = path.join(__dirname, url === '/favicon.ico' ? 'icon-192.png' : url.slice(1));
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'content-type': STATIC[url], 'cache-control': url === '/sw.js' || url === '/manifest.webmanifest' ? 'no-cache' : 'public, max-age=86400' });
      res.end(buf);
    });
    return;
  }
  // version check: changes whenever a new index.html is deployed, so open games can offer "update ready"
  if (url === '/version') {
    fs.stat(INDEX, (err, st) => { res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.end(err ? '0' : String(Math.round(st.mtimeMs)) + '-' + st.size); });
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found');
});

// ---------- multiplayer ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 96 * 1024 });
const clients = new Map(); // ws -> {peer, uid, pres, dirty, tokens}
const sendTo = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
const others = (ws, o) => { const s = JSON.stringify(o); for (const [w] of clients) if (w !== ws && w.readyState === 1) w.send(s); };

wss.on('connection', ws => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  const helloTimer = setTimeout(() => ws.terminate(), 8000);
  ws.on('message', raw => {
    if(stopping)return;
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    let c = clients.get(ws);
    if (!c) {
      if (m.t !== 'hello' || typeof m.k !== 'string' || !/^[a-f0-9]{32,64}$/.test(m.k)) { ws.close(); return; }
      if (clients.size >= MAX_PLAYERS) { ws.close(1013, 'full'); return; }
      clearTimeout(helloTimer);
      const uid = crypto.createHash('sha256').update('drakareth:' + m.k).digest('hex').slice(0, 24);
      c = { peer: crypto.randomBytes(6).toString('hex'), uid, pres: {}, dirty: false, tokens: 30 };
      clients.set(ws, c);
      sendTo(ws, { t: 'welcome', uid, peer: c.peer, peers: [...clients].filter(([w]) => w !== ws).map(([, o]) => ({ peer: o.peer, uid: o.uid, pres: o.pres })) });
      others(ws, { t: 'join', peer: c.peer, uid, pres: c.pres });
      return;
    }
    if (m.t === 'p') {                       // presence update (position, look, chat, PvP hits...)
      if (c.tokens <= 0 || !m.d || typeof m.d !== 'object') return;
      c.tokens--;
      const next = Object.assign({}, c.pres);
      for (const k of Object.keys(m.d).slice(0, 60)) { if (m.d[k] === null) delete next[k]; else next[k] = m.d[k]; }
      if (JSON.stringify(next).length > 8192) return;
      c.pres = next; c.dirty = true;
      return;
    }
    const reply = o => sendTo(ws, Object.assign({ t: 'r', id: m.id }, o));
    if (!validPath(m.path)) { reply({ ok: false, err: 'bad path' }); return; }
    if (m.t === 'get') {
      if (!canRead(c.uid, m.path)) { reply({ ok: false, err: 'not allowed' }); return; }
      reply({ ok: true, data: store[m.path] === undefined ? null : store[m.path] });
    } else if (m.t === 'list') {
      if (!canRead(c.uid, m.path + '/x')) { reply({ ok: false, err: 'not allowed' }); return; }
      const pre = m.path + '/', docs = [];
      for (const k in store) if (k.startsWith(pre) && !k.slice(pre.length).includes('/')) docs.push({ id: k.slice(pre.length), data: store[k] });
      reply({ ok: true, docs: docs.slice(0, 2000) });
    } else if (m.t === 'set') {
      if (!canWrite(c.uid, m.path)) { reply({ ok: false, err: 'not allowed' }); return; }
      if (!m.data || typeof m.data !== 'object' || Array.isArray(m.data)) { reply({ ok: false, err: 'bad data' }); return; }
      const size = JSON.stringify(m.data).length;
      if (size > 64 * 1024) { reply({ ok: false, err: 'too big' }); return; }
      const old = store[m.path] ? JSON.stringify(store[m.path]).length : 0;
      if (bytesFor(c.uid) - old + size > 3 * 1024 * 1024) { reply({ ok: false, err: 'storage full' }); return; }
      const data = m.data;
      if (m.path.startsWith('names/') || m.path.startsWith('guilds/')) data.by = c.uid;
      store[m.path] = data; dirty = true;
      reply({ ok: true });
    } else if (m.t === 'del') {
      if (!canWrite(c.uid, m.path)) { reply({ ok: false, err: 'not allowed' }); return; }
      delete store[m.path]; dirty = true;
      reply({ ok: true });
    }
  });
  ws.on('close', () => {
    clearTimeout(helloTimer);
    const c = clients.get(ws);
    if (!c) return;
    clients.delete(ws);
    others(ws, { t: 'leave', peer: c.peer });
  });
  ws.on('error', () => {});
});

// Send presence changes ~15 times a second, and refill each player's message budget.
setInterval(() => {
  for (const [ws, c] of clients) {
    c.tokens = Math.min(30, c.tokens + 2);
    if (c.dirty) { c.dirty = false; others(ws, { t: 'pu', peer: c.peer, uid: c.uid, d: c.pres }); }
  }
}, 66);
// Drop connections that stopped answering.
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; try { ws.ping(); } catch (e) {} }
}, 30000);

server.listen(PORT, () => console.log(`Drakareth is running: open http://localhost:${PORT}`));
