const $ = s => document.querySelector(s);
const icon = { Running: '●', Zombie: '▲', Orphan: '◆', Terminated: '✕' };
const text = {
  zombie: { idle: 'Create a parent to begin.', parent: 'The parent is running. Call fork() by creating a child.', child: 'Parent and child are both running.',
    zombie: 'What happened? The child finished, but its parent has not collected the exit status. The kernel keeps its process table entry until wait() or waitpid().',
    reaped: 'The parent collected the child’s exit status. The zombie has been reaped.' },
  orphan: { idle: 'Create a parent to begin.', parent: 'The parent is running. Create a child.', child: 'The child stays alive for up to 120 seconds. Now terminate the parent.',
    orphaning: 'The parent is exiting. Waiting for the child to see its new PPID.',
    orphan: 'What happened? The parent ended while the child was still running, so Linux reparented the child to init, systemd or a subreaper.',
    done: 'The child has finished.' } };
const enabled = {
  zombie: { 'create-child': ['parent'], 'terminate-child': ['child'], reap: ['zombie'] },
  orphan: { 'create-child': ['parent'], 'terminate-parent': ['child'], 'terminate-child': ['child', 'orphan'] } };
const seen = {};

function node(n, x, y) {
  return `<g transform="translate(${x},${y})"><rect width="160" height="80" rx="12" fill="#fff" stroke="var(--${n.state})" stroke-width="3"/>
  <text x="12" y="20" font-weight="bold">${n.type}: ${n.type === 'Adopter' ? n.name.replace(/[<>&]/g, '') : n.name}</text><text x="12" y="39">PID ${n.pid}</text><text x="12" y="55">PPID ${n.ppid}</text>
  <text x="12" y="71">${icon[n.state]} ${n.state}</text></g>`;
}
const line = (x1, y1, x2, y2) => `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="#6558E8" stroke-width="2" fill="none"/>`;

function render(state) {
  const all = [];
  for (const mode of ['zombie', 'orphan']) {
    const s = state[mode] || { phase: 'idle' }, el = $(`[data-mode=${mode}]`);
    el.querySelector('.explain').textContent = text[mode][s.phase] || 'Starting…';
    for (const b of el.querySelectorAll('button')) b.disabled = b.dataset.a !== 'start' && !enabled[mode][b.dataset.a].includes(s.phase);
    let g = '';
    if (s.adopter) g += line(260, 90, 180, 220) + node(s.adopter, 180, 10) + node(s.parent, 10, 110);
    else if (s.parent) g += node(s.parent, 100, 30) + (s.child ? line(180, 110, 180, 220) : '');
    if (s.child) g += node(s.child, 100, 220);
    const svg = el.querySelector('svg');
    if (seen[mode] !== g) { seen[mode] = g; svg.innerHTML = `<g class="pop">${g}</g>`; }
    all.push(...[s.parent, s.child, s.adopter].filter(Boolean));
  }
  const live = all.filter(n => n.state !== 'Terminated');
  $('#stats').innerHTML = [['Total', live.length], ...['Running', 'Zombie', 'Orphan'].map(k => [k, live.filter(n => n.state === k).length])]
    .map(([k, v]) => `<div style="border-top:4px solid var(--${k},var(--accent))">${k} processes<b>${v}</b></div>`).join('');
  const rows = $('#rows'); rows.textContent = '';
  for (const n of live.sort((a, b) => a.pid - b.pid)) {
    const tr = rows.insertRow();
    for (const v of [n.pid, n.ppid, n.name, `${icon[n.state]} ${n.state} (${n.kernel})`, n.type]) tr.insertCell().textContent = v;
  }
}
function addLog(l) {
  const d = document.createElement('div'); d.className = l.level; d.textContent = `[${l.level}] ${l.text}`;
  $('#term').append(d); $('#term').scrollTop = $('#term').scrollHeight;
}
async function post(url) {
  $('#error').textContent = '';
  try { const r = await fetch(url, { method: 'POST' }); if (!r.ok) $('#error').textContent = (await r.json()).error; }
  catch { $('#error').textContent = 'Backend unreachable. Run npm start and try again.'; }
}
document.querySelectorAll('[data-a]').forEach(b => b.onclick = () => post(`/api/simulation/${b.closest('article').dataset.mode}/${b.dataset.a}`));
$('#reset').onclick = () => post('/api/simulation/reset');
const es = new EventSource('/api/simulation/events');
es.onopen = () => $('#conn').textContent = 'Live';
es.onerror = () => $('#conn').textContent = 'Disconnected';
es.addEventListener('state', e => render(JSON.parse(e.data)));
es.addEventListener('history', e => { $('#term').textContent = ''; JSON.parse(e.data).forEach(addLog); });
es.addEventListener('log', e => addLog(JSON.parse(e.data)));
render({});
