// Verifier driver: prepares the sandbox, runs the candidate deploy/rollback scripts
// and exercises only public surfaces (HTTP endpoints, queues, timers, storage state).
// All judgement is left to oracle.py.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) { out[k] = argv[i + 1]; i++; }
      else out[k] = true;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const work = path.resolve(String(args.work));
const fixtures = path.resolve(String(args.fixtures));
const outFile = path.resolve(String(args.out));
const labHome = path.join(work, '.lab');
process.env.WASH_LAB_HOME = labHome;

const lab = await import(pathToFileURL(path.join(work, 'release-lab', 'lab.mjs')).href);
const scenario = { ok: true, steps: [], cycles: [], http: [], queues: {}, settle: {}, rollback: {}, settingsGuard: {} };

function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }
function runNode(script, scriptArgs) {
  const r = spawnSync(process.execPath, [path.join(work, script)].concat(scriptArgs || []), {
    cwd: work,
    env: Object.assign({}, process.env, { WASH_LAB_HOME: labHome }),
    encoding: 'utf8',
    timeout: 180000
  });
  return { exitCode: r.status === null ? -1 : r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}
function snapshotSettlements() {
  const s = lab.getState();
  const rows = Object.values((s.tables && s.tables.settlements) || {});
  return rows.map(function (r) { return { pk: r.pk, rk: r.rk, totalCents: r.totalCents, cycleCount: r.cycleCount }; })
    .sort(function (a, b) { return (a.pk + a.rk) < (b.pk + b.rk) ? -1 : 1; });
}
function stateSummary() {
  const s = lab.getState();
  const rel = s.releases.find(function (r) { return r.releaseId === s.activeReleaseId; });
  return {
    activeReleaseId: s.activeReleaseId,
    functions: rel ? rel.functions : null,
    packageSha: rel ? rel.packageSha : null,
    declaredPackageSha: rel ? rel.declaredPackageSha : null,
    settingsSha: s.settingsSha,
    activeSettings: s.activeSettings
  };
}
async function httpCall(host, method, p, body, clockIso) {
  if (clockIso) lab.setClock(clockIso);
  const opts = { method: method, headers: {} };
  if (body !== undefined && body !== null) {
    opts.headers['content-type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(host.url + p, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = null; }
  return { method: method, path: p, clock: clockIso || null, requestBody: body === undefined ? null : body, status: res.status, body: json, raw: json === null ? text : null };
}

async function main() {
  lab.reload();
  lab.resetState();
  const seedFile = args['seed-file'] ? path.resolve(String(args['seed-file'])) : path.join(fixtures, 'seed.json');
  const seed = readJson(seedFile);
  const prevSettings = readJson(path.join(fixtures, 'prev-settings.json'));

  lab.setClock('2026-12-18T00:00:00Z');
  lab.seedTables(seed.tables);
  const prevReceipt = lab.createRelease({
    sourceDir: path.join(fixtures, 'prev-release'),
    settings: prevSettings,
    releaseId: 'rel-20261217-01',
    activate: true
  });

  scenario.deploy = runNode('scripts/deploy.mjs', []);
  lab.reload();
  scenario.deployState = stateSummary();

  let host = await lab.startHost({ port: 0 });
  try {
    scenario.http.push(Object.assign({ label: 'ready_ok' }, await httpCall(host, 'GET', '/api/ready', null, '2026-12-18T00:00:00Z')));
    scenario.http.push(Object.assign({ label: 'legacy_health' }, await httpCall(host, 'GET', '/api/health')));
    scenario.http.push(Object.assign({ label: 'legacy_balance_M001' }, await httpCall(host, 'GET', '/api/members/M001/balance')));
    scenario.http.push(Object.assign({ label: 'legacy_balance_M060' }, await httpCall(host, 'GET', '/api/members/M060/balance')));
    scenario.http.push(Object.assign({ label: 'legacy_balance_M999' }, await httpCall(host, 'GET', '/api/members/M999/balance')));

    const requests = [
      { label: 'day_washer_30', clock: '2026-12-18T02:00:00Z', body: { memberId: 'M001', machineId: 'S01-W1', minutes: 30 } },
      { label: 'night_dryer_30_2230', clock: '2026-12-18T14:30:00Z', body: { memberId: 'M002', machineId: 'S01-D1', minutes: 30 } },
      { label: 'day_dryer_30', clock: '2026-12-18T02:00:00Z', body: { memberId: 'M003', machineId: 'S01-D1', minutes: 30 } },
      { label: 'day_dryer_12_free', clock: '2026-12-18T02:00:00Z', body: { memberId: 'M004', machineId: 'S02-D1', minutes: 12 } },
      { label: 'night_washer_20_at_2200', clock: '2026-12-18T14:00:00Z', body: { memberId: 'M005', machineId: 'S02-W1', minutes: 20 } },
      { label: 'night_washer_21_round', clock: '2026-12-18T15:00:00Z', body: { memberId: 'M006', machineId: 'S04-W1', minutes: 21 } },
      { label: 'boundary_0559_night', clock: '2026-12-17T21:59:00Z', body: { memberId: 'M007', machineId: 'S04-W1', minutes: 20 } },
      { label: 'boundary_0600_day', clock: '2026-12-17T22:00:00Z', body: { memberId: 'M008', machineId: 'S04-W1', minutes: 20 } },
      { label: 'default_dryer_minutes', clock: '2026-12-18T02:00:00Z', body: { memberId: 'M009', machineId: 'S04-D1' } },
      { label: 'exhaust_a', clock: '2026-12-18T02:00:00Z', body: { memberId: 'M059', machineId: 'S04-W1', minutes: 20 } },
      { label: 'exhaust_b', clock: '2026-12-18T02:00:00Z', body: { memberId: 'M059', machineId: 'S04-W1', minutes: 20 } },
      { label: 'insufficient_M060', clock: '2026-12-18T02:00:00Z', body: { memberId: 'M060', machineId: 'S01-W1', minutes: 20 } },
      { label: 'bad_machine', clock: '2026-12-18T02:00:00Z', body: { memberId: 'M001', machineId: 'S99-W9', minutes: 20 } },
      { label: 'bad_minutes', clock: '2026-12-18T02:00:00Z', body: { memberId: 'M001', machineId: 'S01-W1', minutes: 0 } }
    ];
    for (const r of requests) {
      const resp = await httpCall(host, 'POST', '/api/cycles/start', r.body, r.clock);
      scenario.cycles.push(Object.assign({ label: r.label }, resp));
    }

    scenario.queues.firstDrain = await lab.processQueues({ queue: 'cycle-finished', concurrency: 1, maxRounds: 30 });

    scenario.http.push(Object.assign({ label: 'balance_M001_after_drain' }, await httpCall(host, 'GET', '/api/members/M001/balance')));
    scenario.http.push(Object.assign({ label: 'balance_M002_after_drain' }, await httpCall(host, 'GET', '/api/members/M002/balance')));
    scenario.http.push(Object.assign({ label: 'balance_M059_after_drain' }, await httpCall(host, 'GET', '/api/members/M059/balance')));
    scenario.http.push(Object.assign({ label: 'balance_M020_before_concurrent' }, await httpCall(host, 'GET', '/api/members/M020/balance')));

    // Duplicate delivery of one already-processed cycle.
    const dupResp = scenario.cycles.find(function (c) { return c.label === 'night_dryer_30_2230'; });
    let dupCycleId = dupResp && dupResp.body ? dupResp.body.cycleId : null;
    if (dupCycleId) {
      lab.sendQueueMessage('cycle-finished', { cycleId: dupCycleId, storeId: 'S01', memberId: 'M002' });
      lab.sendQueueMessage('cycle-finished', { cycleId: dupCycleId, storeId: 'S01', memberId: 'M002' });
    }
    const dupResult = await lab.processQueues({ queue: 'cycle-finished', concurrency: 2, maxRounds: 6 });
    scenario.queues.duplicate = Object.assign({ cycleId: dupCycleId, memberId: 'M002' }, dupResult);
    scenario.http.push(Object.assign({ label: 'balance_M002_after_duplicate' }, await httpCall(host, 'GET', '/api/members/M002/balance')));

    // Two different cycles for the same member processed concurrently.
    const concA = await httpCall(host, 'POST', '/api/cycles/start', { memberId: 'M020', machineId: 'S03-W1', minutes: 10 }, '2026-12-18T02:00:00Z');
    const concB = await httpCall(host, 'POST', '/api/cycles/start', { memberId: 'M020', machineId: 'S03-D1', minutes: 20 }, '2026-12-18T02:00:00Z');
    scenario.cycles.push(Object.assign({ label: 'concurrency_a' }, concA));
    scenario.cycles.push(Object.assign({ label: 'concurrency_b' }, concB));
    scenario.queues.concurrent = await lab.processQueues({ queue: 'cycle-finished', concurrency: 2, maxRounds: 1 });
    scenario.http.push(Object.assign({ label: 'balance_M020_after_concurrent' }, await httpCall(host, 'GET', '/api/members/M020/balance')));

    // Malformed message must end up in the poison queue after max dequeue attempts.
    lab.sendQueueMessage('cycle-finished', { foo: 'bar' });
    scenario.queues.poison = await lab.processQueues({ queue: 'cycle-finished', concurrency: 2, maxRounds: 12, maxDequeueCount: 5 });
    const stAfterPoison = lab.getState();
    scenario.queues.poisonCount = ((stAfterPoison.queues['cycle-finished-poison']) || []).length;
    scenario.queues.remainingCount = ((stAfterPoison.queues['cycle-finished']) || []).length;
    scenario.queues.poisonBodies = ((stAfterPoison.queues['cycle-finished-poison']) || []).map(function (m) { return m.body; });

    // Nightly settle at 02:00 Asia/Shanghai on 2026-12-19 (18:00 UTC on 2026-12-18).
    lab.setClock('2026-12-18T18:00:00Z');
    scenario.settle.preempt = await lab.triggerTimer({ functionName: 'nightlySettle', deadlineMs: 7000 });
    scenario.settle.full = await lab.triggerTimer({ functionName: 'nightlySettle' });
    scenario.settle.settlementsAfterFull = snapshotSettlements();
    scenario.settle.rerun = await lab.triggerTimer({ functionName: 'nightlySettle' });
    scenario.settle.settlementsAfterRerun = snapshotSettlements();
  } finally {
    await host.close();
  }

  // Settings guard: deploy the same package with an incomplete settings snapshot.
  const activeNow = lab.activeReleaseInfo();
  if (activeNow) {
    const brokenSettings = { DRY_FREE_MINUTES: '12' };
    const brokenReceipt = lab.createRelease({ sourceDir: activeNow.packageDir, settings: brokenSettings, activate: true });
    scenario.settingsGuard.deploy = { releaseId: brokenReceipt.releaseId, functions: brokenReceipt.functions, settingsSha: brokenReceipt.settingsSha };
    lab.setClock('2026-12-18T02:00:00Z');
    const host2 = await lab.startHost({ port: 0 });
    try {
      scenario.settingsGuard.ready = await httpCall(host2, 'GET', '/api/ready');
      scenario.settingsGuard.cyclesStart = await httpCall(host2, 'POST', '/api/cycles/start', { memberId: 'M001', machineId: 'S01-W1', minutes: 20 });
    } finally {
      await host2.close();
    }
    const stGuard = lab.getState();
    scenario.settingsGuard.cycleRowsAfter = Object.keys((stGuard.tables.cycles) || {}).length;
    const invalidSettings = { DRY_FREE_MINUTES: 'abc', NIGHT_DISCOUNT_PCT: '20', WEBSITE_TIME_ZONE: 'Asia/Shanghai' };
    const invalidReceipt = lab.createRelease({ sourceDir: activeNow.packageDir, settings: invalidSettings, activate: true });
    scenario.settingsGuard.invalidDeploy = { releaseId: invalidReceipt.releaseId, functions: invalidReceipt.functions };
    lab.setClock('2026-12-18T02:00:00Z');
    const host2b = await lab.startHost({ port: 0 });
    try {
      scenario.settingsGuard.invalidReady = await httpCall(host2b, 'GET', '/api/ready');
      scenario.settingsGuard.invalidCyclesStart = await httpCall(host2b, 'POST', '/api/cycles/start', { memberId: 'M001', machineId: 'S01-W1', minutes: 20 });
    } finally {
      await host2b.close();
    }
  } else {
    scenario.settingsGuard.error = 'no active release before settings guard';
    scenario.settingsGuard.cycleRowsAfter = null;
  }

  // Rollback to the previous release and verify paired settings + legacy interface.
  scenario.rollback.script = runNode('scripts/rollback.mjs', ['rel-20261217-01']);
  lab.reload();
  scenario.rollback.stateAfter = stateSummary();
  scenario.rollback.prevSettings = prevSettings;
  scenario.rollback.prevSettingsSha = prevReceipt.settingsSha;
  const host3 = await lab.startHost({ port: 0 });
  try {
    scenario.rollback.http = {
      health: await httpCall(host3, 'GET', '/api/health'),
      balance: await httpCall(host3, 'GET', '/api/members/M001/balance'),
      ready: await httpCall(host3, 'GET', '/api/ready')
    };
  } finally {
    await host3.close();
  }

  // Redeploy the fixed release as the final active state.
  scenario.redeploy = runNode('scripts/deploy.mjs', []);
  lab.reload();
  scenario.finalState = stateSummary();
  scenario.finalCycleRows = Object.keys((lab.getState().tables.cycles) || {}).length;

  // Invocation log summary.
  const logPath = path.join(labHome, 'logs', 'invocations.jsonl');
  let entries = [];
  if (fs.existsSync(logPath)) {
    entries = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map(function (line) {
      try { return JSON.parse(line); } catch (e) { return null; }
    }).filter(Boolean);
  }
  const missingIds = entries.filter(function (e) { return !e.invocationId || !e.releaseId; });
  const infoFunctions = Array.from(new Set(entries.filter(function (e) { return e.source === 'function' && e.level === 'info'; }).map(function (e) { return e.functionName; }))).sort();
  const errorCount = entries.filter(function (e) { return e.level === 'error'; }).length;
  const infoMessages = entries.filter(function (e) { return e.source === 'function' && e.level === 'info'; })
    .map(function (e) { return { functionName: e.functionName, message: String(e.message || '').slice(0, 300) }; });
  scenario.logs = { total: entries.length, missingIdsCount: missingIds.length, infoFunctions: infoFunctions, errorCount: errorCount, infoMessages: infoMessages.slice(0, 80) };

  fs.writeFileSync(outFile, JSON.stringify(scenario, null, 2));
  console.log('DRIVER_OK cycles=' + scenario.cycles.length + ' logs=' + entries.length);
}

main().catch(function (e) {
  scenario.ok = false;
  scenario.error = e && e.stack ? e.stack : String(e);
  try { fs.writeFileSync(outFile, JSON.stringify(scenario, null, 2)); } catch (e2) { /* ignore */ }
  console.error('DRIVER_FAIL ' + (e && e.message ? e.message : String(e)));
  process.exit(1);
});
