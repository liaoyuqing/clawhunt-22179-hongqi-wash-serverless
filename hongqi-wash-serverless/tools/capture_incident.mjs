// Reproduces the incident on a throwaway copy of the initial workspace and writes
// real sandbox outputs into incident/. Run: node tools/capture_incident.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const TOOLS = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.resolve(TOOLS, '..');
const INCIDENT = path.join(PKG, 'incident');
const SKIP = new Set(['.lab', '.build', '__pycache__', 'node_modules']);

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    if (SKIP.has(name)) continue;
    const s = path.join(src, name);
    const d = path.join(dest, name);
    const st = fs.statSync(s);
    if (st.isDirectory()) copyDir(s, d);
    else if (st.isFile()) fs.copyFileSync(s, d);
  }
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wash-incident-'));
const work = path.join(temp, 'work');
copyDir(path.join(PKG, 'workspace'), work);
const labHome = path.join(work, '.lab');
process.env.WASH_LAB_HOME = labHome;

const lab = await import(pathToFileURL(path.join(work, 'release-lab', 'lab.mjs')).href);
const node = process.execPath;
const runNode = (script, args) => {
  const r = spawnSync(node, [path.join(work, script)].concat(args || []), {
    cwd: work, env: Object.assign({}, process.env, { WASH_LAB_HOME: labHome }), encoding: 'utf8', timeout: 120000
  });
  return { exitCode: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
};
const lines = [];
const rollbackLines = [];
const summary = {};
async function call(host, method, p, body) {
  const opts = { method: method, headers: {} };
  if (body) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const res = await fetch(host.url + p, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = null; }
  return { status: res.status, body: json, raw: text };
}
try {
  const seed = runNode('scripts/seed.mjs', []);
  const deploy = runNode('scripts/deploy.mjs', []);
  const receiptPath = path.join(labHome, 'releases', 'rel-20261218-01', 'receipt.json');
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  fs.writeFileSync(path.join(INCIDENT, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  lines.push('2026-12-18T02:05:00Z INFO deploy release=' + receipt.releaseId + ' status=' + receipt.status + ' indexedFunctionCount=' + receipt.indexedFunctionCount + ' functions=' + JSON.stringify(receipt.functions));
  lines.push('2026-12-18T02:05:00Z WARN deploy computedPackageSha=' + receipt.packageSha.slice(0, 12) + ' declaredPackageSha=' + String(receipt.declaredPackageSha).slice(0, 12) + ' (declared equals the previous release hash)');

  let host = await lab.startHost({ port: 0 });
  let resp;
  try {
    resp = await call(host, 'GET', '/api/ready');
  } finally { await host.close(); }
  lines.push('2026-12-18T02:05:10Z INFO request GET /api/ready status=' + resp.status + ' body=' + resp.raw);
  fs.writeFileSync(path.join(INCIDENT, 'host-index.json'), JSON.stringify({
    releaseId: receipt.releaseId,
    indexedFunctions: receipt.functions,
    indexedFunctionCount: receipt.indexedFunctionCount,
    activeReleaseAfterDeploy: 'rel-20261218-01',
    readyProbe: { status: resp.status, body: resp.body }
  }, null, 2) + '\n');

  const rollback = runNode('scripts/rollback.mjs', ['rel-20261217-01']);
  lab.reload();
  const st = lab.getState();
  const activeRel = st.releases.find((r) => r.releaseId === st.activeReleaseId);
  rollbackLines.push('2026-12-18T02:07:00Z command node scripts/rollback.mjs rel-20261217-01 exit=' + rollback.exitCode);
  rollbackLines.push('2026-12-18T02:07:00Z stdout ' + rollback.stdout);
  rollbackLines.push('2026-12-18T02:07:00Z activeRelease=' + st.activeReleaseId + ' functions=' + JSON.stringify(activeRel.functions));
  rollbackLines.push('2026-12-18T02:07:00Z activeSettings=' + JSON.stringify(st.activeSettings));
  rollbackLines.push('2026-12-18T02:07:00Z previousReleaseSettings=' + JSON.stringify(activeRel.settings));

  host = await lab.startHost({ port: 0 });
  try {
    lab.setClock('2026-12-18T14:30:00Z');
    const ready = await call(host, 'GET', '/api/ready');
    rollbackLines.push('2026-12-18T22:30:00+08:00 GET /api/ready status=' + ready.status + ' body=' + ready.raw);
    const before = await call(host, 'GET', '/api/members/M001/balance');
    summary.before = before.body;
    const started = await call(host, 'POST', '/api/cycles/start', { memberId: 'M001', machineId: 'S01-W1', minutes: 30 });
    rollbackLines.push('2026-12-18T22:30:00+08:00 POST /api/cycles/start status=' + started.status + ' body=' + started.raw);
    const cycleId = started.body ? started.body.cycleId : null;
    if (cycleId) {
      lab.sendQueueMessage('cycle-finished', { cycleId: cycleId, storeId: 'S01', memberId: 'M001' });
      lab.sendQueueMessage('cycle-finished', { cycleId: cycleId, storeId: 'S01', memberId: 'M001' });
    }
    const q = await lab.processQueues({ queue: 'cycle-finished', concurrency: 2, maxRounds: 4 });
    const after = await call(host, 'GET', '/api/members/M001/balance');
    summary.after = after.body;
    rollbackLines.push('2026-12-18T22:30:10+08:00 duplicate delivery of cycle=' + cycleId + ' twice -> processQueues=' + JSON.stringify(q) + ' balanceBefore=' + JSON.stringify(before.body) + ' balanceAfter=' + JSON.stringify(after.body));
    lab.setClock('2026-12-18T18:00:00Z');
    const timer = await lab.triggerTimer({ functionName: 'nightlySettle' });
    summary.timer = timer;
    rollbackLines.push('2026-12-19T02:00:00+08:00 trigger nightlySettle -> status=' + timer.status + ' error=' + String(timer.error));
    const settlements = Object.values(lab.getState().tables.settlements || {}).map((r) => ({ pk: r.pk, rk: r.rk, totalCents: r.totalCents, cycleCount: r.cycleCount }));
    rollbackLines.push('2026-12-19T02:00:00+08:00 partial settlements=' + JSON.stringify(settlements));
    lines.push('2026-12-19T02:00:00+08:00 ERROR nightlySettle status=' + timer.status + ' error=' + String(timer.error));
  } finally { await host.close(); }

  fs.writeFileSync(path.join(INCIDENT, 'app.log'), lines.join('\n') + '\n');
  fs.writeFileSync(path.join(INCIDENT, 'rollback.log'), rollbackLines.join('\n') + '\n');
  const timeline = [
    '# Incident timeline (synthetic scenario, captured from the sandbox)',
    '',
    '- 2026-12-18 02:05  deploy of rel-20261218-01 reported success; package manifest sha differed from the declared (stale) sha, and the host indexed 0 functions.',
    '- 2026-12-18 02:05  GET /api/ready returned ' + resp.status + ' after the new release became active.',
    '- 2026-12-18 02:07  rollback to rel-20261217-01 switched code but left the new app settings in place (see rollback.log).',
    '- 2026-12-18 22:30  legacy release boots; /api/ready returned the fallback configuration (15 free minutes, 0 percent night discount, UTC).',
    '- 2026-12-18 22:30  the same cycle message was delivered three times (one original plus two duplicates); the balance fell from ' + String(summary.before && summary.before.balanceUses) + ' to ' + String(summary.after && summary.after.balanceUses) + ' instead of dropping once (concurrent updates also lost a deduction).',
    '- 2026-12-19 02:00  nightly settle hit the 20 second functionTimeout and stopped part-way; a rerun would add on top of the partial totals.',
    '',
    'Evidence files: receipt.json, host-index.json, app.log, rollback.log.'
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(INCIDENT, 'timeline.md'), timeline);
  console.log('INCIDENT_CAPTURED');
  console.log('deploy_exit=' + deploy.exitCode + ' indexed=' + receipt.indexedFunctionCount + ' rollback_functions=' + JSON.stringify(activeRel.functions));
  console.log('duplicate_balance_before=' + JSON.stringify(summary.before) + ' after=' + JSON.stringify(summary.after));
  console.log('timer_status=' + summary.timer.status + ' error=' + String(summary.timer.error));
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
