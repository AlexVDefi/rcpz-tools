import fs from 'node:fs';
import path from 'node:path';
const [, , outDir] = process.argv;
const PORT = +(process.env.CDP_PORT || 9432);
const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const ev = (expression) => new Promise((r) => { const i = ++id; pending.set(i, (m) => r(m.result?.result?.value)); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } })); });
const meta = await ev(`(()=>{const s=window.__ds;if(!s.finished)return null;window.__f32=Float32Array.from(s.data);return {joints:s.joints,clips:s.clips,frames:s.frames,skipped:s.skipped,errors:s.errors,len:window.__f32.length}})()`);
if (!meta) { console.log('not finished'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
const fd = fs.openSync(path.join(outDir, 'poses.bin'), 'w');
const CH = 500000;
for (let at = 0; at < meta.len; at += CH) {
  const b64 = await ev(`(()=>{const a=window.__f32.subarray(${at},${Math.min(meta.len, at + CH)});const u=new Uint8Array(a.buffer,a.byteOffset,a.byteLength);let s='';for(let i=0;i<u.length;i+=0x8000)s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));return btoa(s)})()`);
  fs.writeSync(fd, Buffer.from(b64, 'base64'));
}
fs.closeSync(fd);
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ joints: meta.joints, clips: meta.clips, frames: meta.frames, skipped: meta.skipped, errors: meta.errors }));
console.log(`wrote ${meta.frames} poses x ${meta.joints.length} joints, ${meta.clips.length} clips, ${meta.skipped} skipped, ${meta.errors.length} errors`);
ws.close(); process.exit(0);
