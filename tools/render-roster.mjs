#!/usr/bin/env node
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i >= 0 ? process.argv[i + 1] : d; };
const has = (n) => process.argv.includes(n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Bump when renders change for the same look: keys move, so browsers never keep a stale picture.
export const RENDER_VERSION = 6;
export const renderKey = (look, version = RENDER_VERSION) => crypto.createHash('sha256').update(`${version}\n${look}`, 'utf8').digest('hex').slice(0, 16);

const TYPES = { '.json': 'application/json', '.js': 'text/javascript', '.glb': 'model/gltf-binary', '.png': 'image/png', '.x': 'application/octet-stream' };
const PAGE = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:transparent"><script type="module">
const b = await (await fetch('/bundle.json', { cache: 'no-store' })).json();
const { createRosterViewer } = await import('/' + b.viewer);
const v = await createRosterViewer({ bundleUrl: location.origin + '/' });
const b64 = (blob) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(String(f.result).split(',')[1]); f.readAsDataURL(blob); });
window.render = async (look, o) => { const t = await v.turntable(look, o); return { still: await b64(t.still), strip: await b64(t.strip), equipped: v.equipped(look) }; };
window.ready = true;
</script>`;

function serve(dir) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]);
    if (rel === '/__render.html') { res.setHeader('Content-Type', 'text/html'); return res.end(PAGE); }
    const file = path.join(root, rel);
    if (!file.startsWith(root + path.sep)) { res.statusCode = 403; return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.statusCode = 404; return res.end(); }
      res.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
      res.end(data);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function findChrome() {
  const env = process.env.CHROME;
  const cands = [env, '/srv/p97-roster/chrome/chrome-headless-shell', '/usr/bin/chromium', '/usr/bin/google-chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].filter(Boolean);
  const hit = cands.find((c) => fs.existsSync(c));
  if (!hit) throw new Error('no Chrome found: pass --chrome or set CHROME');
  return hit;
}

class Tab {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.errors = [];
    ws.addEventListener('message', (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) { const p = this.pending.get(msg.id); this.pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
      if (msg.method === 'Runtime.exceptionThrown') this.errors.push(msg.params.exceptionDetails.exception?.description?.split('\n')[0] ?? 'exception');
    });
  }
  send(method, params = {}) { return new Promise((resolve, reject) => { const i = ++this.id; this.pending.set(i, { resolve, reject }); this.ws.send(JSON.stringify({ id: i, method, params })); }); }
  async eval(expression, timeoutMs) {
    const run = this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs / 1000} s`)), timeoutMs); timer.unref(); });
    const r = await Promise.race([run, late]).finally(() => clearTimeout(timer));
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || r.exceptionDetails.text);
    return r.result.value;
  }
}

async function openTab(port, url) {
  const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
  const tab = new Tab(ws);
  await tab.send('Runtime.enable');
  await tab.send('Page.navigate', { url });
  for (let i = 0; i < 240; i++) {
    await sleep(250);
    try { if (await tab.eval('window.ready === true', 5000)) return tab; } catch { /* page still loading */ }
  }
  throw new Error(`render page never got ready: ${tab.errors.join('; ') || 'no error reported'}`);
}

function writeAtomic(file, data) { const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, data); fs.renameSync(tmp, file); }

async function main() {
  const looksPath = arg('--looks'), bundle = arg('--bundle'), out = arg('--out');
  if (!looksPath || !bundle || !out) throw new Error('usage: render-roster.mjs --looks <file> --bundle <bake dir> --out <renders dir> [--chrome <path>] [--parallel 3] [--frames 24] [--width 360] [--height 480] [--force] [--prune]');
  const o = { frames: Number(arg('--frames', 24)), width: Number(arg('--width', 360)), height: Number(arg('--height', 480)) };
  const parallel = Math.max(1, Number(arg('--parallel', 1)));
  const started = Date.now();
  fs.mkdirSync(out, { recursive: true });

  const looks = [...new Set(fs.readFileSync(looksPath, 'utf8').split(/\r?\n/).filter((l) => l.startsWith('PZSS1;')))];
  const keyed = looks.map((look) => ({ look, key: renderKey(look) }));
  const done = (k) => ['.webp', '-spin.webp', '.json'].every((s) => fs.existsSync(path.join(out, k + s)));
  const todo = has('--prune-only') ? [] : has('--force') ? keyed : keyed.filter((x) => !done(x.key));
  console.log(`looks   : ${looks.length}, ${todo.length} to render`);

  let ok = 0, failed = 0;
  if (todo.length) {
    const server = await serve(bundle);
    const pagePort = server.address().port;
    const debugPort = 9500 + Math.floor(Math.random() * 400);
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-chrome-'));
    const chrome = spawn(arg('--chrome') || findChrome(), [
      '--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, '--no-first-run',
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--disable-dev-shm-usage',
      '--window-size=800,600', 'about:blank',
    ], { stdio: 'ignore' });
    try {
      for (let i = 0; i < 100; i++) { await sleep(200); try { await fetch(`http://127.0.0.1:${debugPort}/json/version`); break; } catch { /* not up yet */ } }
      const url = `http://127.0.0.1:${pagePort}/__render.html`;
      const tabs = await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, () => openTab(debugPort, url)));
      let next = 0;
      await Promise.all(tabs.map(async (tab) => {
        while (next < todo.length) {
          const { look, key } = todo[next++];
          const t0 = Date.now();
          try {
            const r = await tab.eval(`window.render(${JSON.stringify(look)}, ${JSON.stringify(o)})`, 180000);
            writeAtomic(path.join(out, `${key}-spin.webp`), Buffer.from(r.strip, 'base64'));
            writeAtomic(path.join(out, `${key}.json`), JSON.stringify({ ...o, equipped: r.equipped }));
            writeAtomic(path.join(out, `${key}.webp`), Buffer.from(r.still, 'base64'));
            ok++;
            if (has('--verbose')) console.log(`  ${key} ${((Date.now() - t0) / 1000).toFixed(1)} s`);
          } catch (e) { failed++; console.warn(`  ${key} failed: ${e.message}`); }
          if ((ok + failed) % 20 === 0) console.log(`  ${ok + failed}/${todo.length} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
        }
      }));
    } finally {
      const exited = new Promise((r) => chrome.once('exit', r));
      chrome.kill();
      server.close();
      await Promise.race([exited, sleep(10000)]);
      try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.warn(`  left the Chrome profile behind: ${e.message}`); }
    }
  }

  let pruned = 0;
  if (has('--prune')) {
    const live = new Set(keyed.map((x) => x.key));
    for (const name of fs.readdirSync(out)) {
      const m = /^([0-9a-f]{16})(-spin)?\.(webp|json)$/.exec(name);
      if (m && !live.has(m[1])) { fs.rmSync(path.join(out, name)); pruned++; }
    }
  }
  console.log(`rendered: ${ok}, failed ${failed}, pruned ${pruned} files, ${((Date.now() - started) / 1000).toFixed(0)} s`);
  process.exit(failed && !ok ? 1 : 0);
}

if (process.argv[1]?.endsWith('render-roster.mjs')) main().catch((e) => { console.error('render-roster failed:', e.stack || e.message); process.exit(1); });
