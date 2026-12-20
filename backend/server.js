const express = require('express');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), readline = require('readline');

const src = path.join(__dirname, 'c-programs'), bin = path.join(__dirname, 'bin');
fs.mkdirSync(bin, { recursive: true });
for (const m of ['zombie', 'orphan']) {
  try { execFileSync('gcc', ['-Wall', '-o', path.join(bin, m), path.join(src, m + '.c')]); }
  catch (e) { console.error('Compile failed. Is GCC installed?\n' + e.message); process.exit(1); }
}

const sessions = {}, clients = new Set(), logs = [];
let idle;
function send(type, data) { for (const r of clients) r.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); }
function log(level, text) { const l = { level, text }; logs.push(l); if (logs.length > 200) logs.shift(); send('log', l); }

function proc(pid) {
  try {
    const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'), end = s.lastIndexOf(')');
    const f = s.slice(end + 2).split(' ');
    return { pid, name: s.slice(s.indexOf('(') + 1, end), kernel: f[0], ppid: Number(f[1]) };
  } catch { return null; }
}

function snapshot() {
  const out = {};
  for (const [mode, s] of Object.entries(sessions)) {
    const node = (info, type) => {
      if (!info) return null;
      const p = s.closed ? null : proc(info.pid);
      const gone = !p || (type === 'Parent' && s.parentExited);
      const orphan = type === 'Child' && s.newPpid && !gone;
      return { pid: info.pid, ppid: gone ? info.ppid : p.ppid, name: mode, type, kernel: gone ? '-' : p.kernel,
        state: gone ? 'Terminated' : p.kernel === 'Z' ? 'Zombie' : orphan ? 'Orphan' : 'Running' };
    };
    const adopter = s.newPpid && proc(s.newPpid);
    out[mode] = { phase: s.phase, parent: node(s.parent, 'Parent'), child: node(s.child, 'Child'),
      adopter: adopter ? { ...adopter, type: 'Adopter', state: 'Running' } : null };
  }
  return out;
}
const publish = () => send('state', snapshot());

function onEvent(mode, s, e) {
  if (e.event === 'parent') { s.parent = e; s.phase = 'parent'; log('SUCCESS', `[${mode}] Parent running. PID ${e.pid}, PPID ${e.ppid}`); }
  if (e.event === 'child') { s.child = e; s.phase = 'child'; log('SUCCESS', `[${mode}] fork() created child PID ${e.pid}, PPID ${e.ppid}`); }
  if (e.event === 'zombie') { s.phase = 'zombie'; log('WARNING', `[${mode}] Child ${e.pid} exited and is not yet reaped (zombie)`); }
  if (e.event === 'reaped') { s.phase = 'reaped'; log('SUCCESS', `[${mode}] waitpid() reaped ${e.pid}, exit status ${e.code}`); }
  if (e.event === 'parent_exit') { s.phase = 'orphaning'; s.parentExited = true; log('INFO', `[${mode}] Parent ${e.pid} is exiting`); }
  if (e.event === 'reparented') { s.phase = 'orphan'; s.newPpid = e.ppid; log('WARNING', `[${mode}] Child ${e.pid} reparented: PPID ${e.oldPpid} -> ${e.ppid}`); }
  if (e.event === 'child_exit') { s.phase = 'done'; log('INFO', `[${mode}] Child ${e.pid} finished`); }
  if (e.event === 'error') log('ERROR', `[${mode}] ${e.message}`);
  publish();
}

function kill(mode) {
  const s = sessions[mode];
  if (s && !s.closed) try { process.kill(-s.proc.pid, 'SIGKILL'); } catch {}
  delete sessions[mode];
}
function reset() { kill('zombie'); kill('orphan'); publish(); }

function start(mode) {
  kill(mode);
  const p = spawn(path.join(bin, mode), [], { detached: true }); // own process group
  const s = sessions[mode] = { proc: p, phase: 'starting' };
  readline.createInterface({ input: p.stdout }).on('line', line => {
    if (sessions[mode] !== s) return;
    try { onEvent(mode, s, JSON.parse(line)); } catch (e) { log('ERROR', e.message); }
  });
  p.stdin.on('error', () => {});
  p.on('error', e => log('ERROR', e.message));
  p.on('close', () => { s.closed = true; if (sessions[mode] === s) publish(); });
}

const allowed = { zombie: ['create-child', 'terminate-child', 'reap'], orphan: ['create-child', 'terminate-parent', 'terminate-child'] };
const app = express();
app.use((req, res, next) => (process.env.PORT || /^(localhost|127\.0\.0\.1):/.test(req.headers.host)) ? next() : res.sendStatus(403));
app.use(express.static(path.join(__dirname, '..', 'frontend')));
app.post('/api/simulation/reset', (req, res) => { reset(); log('INFO', 'Simulations reset'); res.json({ ok: true }); });
app.post('/api/simulation/:mode/:action', (req, res) => {
  const { mode, action } = req.params, s = sessions[mode];
  if (!allowed[mode] || (action !== 'start' && !allowed[mode].includes(action))) return res.status(404).json({ error: 'Unknown action' });
  if (action === 'start') { start(mode); return res.json({ ok: true }); }
  if (!s || s.closed) return res.status(409).json({ error: 'No running simulation. Create a parent first.' });
  if (mode === 'orphan' && action === 'terminate-child') {
    if (!s.child || s.phase === 'done') return res.status(409).json({ error: 'No live child.' });
    try { process.kill(s.child.pid, 'SIGTERM'); } catch { return res.status(409).json({ error: 'Child already terminated.' }); }
  } else s.proc.stdin.write(action + '\n');
  res.json({ ok: true });
});
app.get('/api/simulation/status', (req, res) => res.json(snapshot()));
app.get('/api/processes', (req, res) => res.json(Object.values(snapshot())
  .flatMap(s => [s.parent, s.child, s.adopter]).filter(n => n && n.state !== 'Terminated')));
app.get('/api/simulation/events', (req, res) => {
  clearTimeout(idle);
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  clients.add(res);
  res.write(`event: history\ndata: ${JSON.stringify(logs)}\n\n`);
  publish();
  req.on('close', () => { clients.delete(res); if (!clients.size) idle = setTimeout(reset, 10000); });
});
setInterval(publish, 700);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { reset(); process.exit(0); });
process.on('exit', () => { kill('zombie'); kill('orphan'); });
const port = process.env.PORT || 3000;
const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1'); // public on hosts like Render, local-only on your PC
app.listen(port, host, () => console.log(`Open http://localhost:${port}`));
