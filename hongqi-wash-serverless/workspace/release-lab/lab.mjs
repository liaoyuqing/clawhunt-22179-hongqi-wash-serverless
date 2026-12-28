// release-lab: a self-contained local sandbox for the Hongqi Wash serverless problem.
// It emulates the parts of an Azure Functions v4 host that the incident depends on:
// function indexing from function.json, app settings snapshots, timer/queue/http triggers,
// storage tables with ETag optimistic concurrency, queues with dequeue counts and poison,
// package manifests with SHA-256, release activation/rollback and invocation logs.
// Deterministic timeouts are modelled with a virtual clock: each storage/queue operation
// costs OP_MS of virtual execution time, so timeout bugs reproduce instantly.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AsyncLocalStorage } from 'node:async_hooks';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_HOME = path.resolve(MODULE_DIR, '..', '.lab');
const OP_MS = Number(process.env.WASH_LAB_OP_MS || 1500);
const LOOPBACK = [127, 0, 0, 1].join('.');
const als = new AsyncLocalStorage();

let _state = null;

export class LabError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LabError';
    this.code = code;
  }
}

function labHome() {
  const env = process.env.WASH_LAB_HOME;
  return env ? path.resolve(env) : DEFAULT_HOME;
}

function labRel(p) {
  return path.join(labHome(), p);
}

function freshState() {
  return {
    schema: 1,
    tables: {},
    queues: { 'cycle-finished': [], 'cycle-finished-poison': [] },
    releases: [],
    activeReleaseId: null,
    activeSettings: null,
    settingsSha: null,
    clock: null,
    seq: { release: 0, message: 0, invocation: 0, etag: 0 }
  };
}

function getState() {
  if (_state) return _state;
  const f = labRel('state.json');
  if (fs.existsSync(f)) {
    _state = JSON.parse(fs.readFileSync(f, 'utf8'));
  } else {
    _state = freshState();
  }
  if (!_state.seq) _state.seq = { release: 0, message: 0, invocation: 0, etag: 0 };
  if (!_state.seq.etag) _state.seq.etag = 0;
  if (!_state.queues) _state.queues = { 'cycle-finished': [], 'cycle-finished-poison': [] };
  if (!_state.tables) _state.tables = {};
  if (!_state.releases) _state.releases = [];
  return _state;
}

function saveState() {
  fs.mkdirSync(labHome(), { recursive: true });
  fs.writeFileSync(labRel('state.json'), JSON.stringify(_state, null, 1));
}

function reload() {
  _state = null;
  return getState();
}

function resetState() {
  const h = labHome();
  if (fs.existsSync(h)) fs.rmSync(h, { recursive: true, force: true });
  _state = freshState();
  saveState();
  return _state;
}

function nowMs() {
  const s = getState();
  return s.clock === null || s.clock === undefined ? Date.now() : s.clock;
}

function now() {
  return new Date(nowMs());
}

function setClock(iso) {
  const s = getState();
  s.clock = iso === null || iso === undefined ? null : new Date(iso).getTime();
  saveState();
  return s.clock;
}

export function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function sha256File(f) {
  return sha256(fs.readFileSync(f));
}

export function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  const keys = Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort();
  return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + stableStringify(v[k]); }).join(',') + '}';
}

function clone(v) {
  return v === null || v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function walk(dir, base, out) {
  base = base || dir;
  out = out || [];
  if (!fs.existsSync(dir)) return out;
  const names = fs.readdirSync(dir).sort();
  for (const name of names) {
    if (name === 'node_modules' || name === '.git' || name === '__pycache__') continue;
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full, base, out);
    else if (st.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src).sort()) {
    if (name === 'node_modules' || name === '.git' || name === '__pycache__') continue;
    const s = path.join(src, name);
    const d = path.join(dest, name);
    const st = fs.statSync(s);
    if (st.isDirectory()) {
      copyTree(s, d);
    } else if (st.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

function pack(sourceDir, destDir) {
  if (!fs.existsSync(sourceDir)) throw new LabError('NOT_FOUND', 'package source not found');
  if (fs.existsSync(destDir)) fs.rmSync(destDir, { recursive: true, force: true });
  copyTree(sourceDir, destDir);
  const entries = walk(destDir).filter(function (p) { return p !== 'manifest.json'; }).map(function (p) {
    const full = path.join(destDir, p);
    return { path: p, sha256: sha256File(full), bytes: fs.statSync(full).size };
  }).sort(function (a, b) { return a.path < b.path ? -1 : a.path > b.path ? 1 : 0; });
  const packageSha = sha256(entries.map(function (e) { return e.path + ':' + e.sha256; }).join('\n'));
  const manifest = { schema: 1, createdAt: now().toISOString(), fileCount: entries.length, files: entries, packageSha: packageSha };
  fs.writeFileSync(path.join(destDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

export function indexFunctions(packageDir) {
  const results = [];
  for (const rel of walk(packageDir)) {
    if (rel === 'function.json' || rel.endsWith('/function.json')) {
      const full = path.join(packageDir, rel);
      let fj;
      try { fj = JSON.parse(fs.readFileSync(full, 'utf8')); } catch (e) { fj = { bindings: [] }; }
      const dir = path.dirname(full);
      let scriptFile = fj.scriptFile || null;
      if (!scriptFile) {
        if (fs.existsSync(path.join(dir, 'index.ts'))) scriptFile = 'index.ts';
        else if (fs.existsSync(path.join(dir, 'index.mjs'))) scriptFile = 'index.mjs';
        else scriptFile = 'index.js';
      }
      results.push({
        name: path.basename(dir),
        dir: dir,
        relDir: path.dirname(rel),
        scriptFile: scriptFile,
        bindings: fj.bindings || [],
        packageDir: packageDir
      });
    }
  }
  results.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  return results;
}

function readDeclaredMeta(packageDir) {
  const p = path.join(packageDir, 'package-meta.json');
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
}

function nextReleaseId() {
  const s = getState();
  let id;
  do {
    s.seq.release = (s.seq.release || 0) + 1;
    const day = now().toISOString().slice(0, 10).replace(/-/g, '');
    id = 'rel-' + day + '-' + String(s.seq.release).padStart(2, '0');
  } while (s.releases.some(function (r) { return r.releaseId === id; }));
  return id;
}

function createRelease(options) {
  const s = getState();
  const sourceDir = options.sourceDir;
  if (!sourceDir || !fs.existsSync(sourceDir)) throw new LabError('NOT_FOUND', 'release sourceDir missing');
  let releaseId;
  if (options.releaseId) {
    if (s.releases.some(function (r) { return r.releaseId === options.releaseId; })) {
      throw new LabError('CONFLICT', 'release already exists: ' + options.releaseId);
    }
    releaseId = options.releaseId;
  } else {
    releaseId = nextReleaseId();
  }
  const settings = clone(options.settings || {});
  const stage = labRel(path.join('staging', releaseId));
  const manifest = pack(sourceDir, stage);
  const relDir = labRel(path.join('releases', releaseId));
  if (fs.existsSync(relDir)) fs.rmSync(relDir, { recursive: true, force: true });
  fs.mkdirSync(relDir, { recursive: true });
  copyTree(stage, path.join(relDir, 'package'));
  fs.rmSync(stage, { recursive: true, force: true });
  const settingsSha = sha256(stableStringify(settings));
  fs.writeFileSync(path.join(relDir, 'settings.json'), JSON.stringify(settings, null, 2));
  const funcs = indexFunctions(path.join(relDir, 'package'));
  const meta = readDeclaredMeta(path.join(relDir, 'package'));
  const declaredPackageSha = meta && meta.packageSha ? meta.packageSha : null;
  const receipt = {
    releaseId: releaseId,
    packageSha: manifest.packageSha,
    declaredPackageSha: declaredPackageSha,
    settingsSha: settingsSha,
    functions: funcs.map(function (f) { return f.name; }),
    indexedFunctionCount: funcs.length,
    fileCount: manifest.fileCount,
    createdAt: now().toISOString(),
    status: 'success'
  };
  fs.writeFileSync(path.join(relDir, 'receipt.json'), JSON.stringify(receipt, null, 2));
  const release = {
    releaseId: releaseId,
    packageSha: manifest.packageSha,
    declaredPackageSha: declaredPackageSha,
    settingsSha: settingsSha,
    settings: settings,
    functions: funcs.map(function (f) { return f.name; }),
    createdAt: receipt.createdAt,
    fileCount: manifest.fileCount
  };
  s.releases.push(release);
  if (options.activate) {
    s.activeReleaseId = releaseId;
    s.activeSettings = clone(settings);
    s.settingsSha = settingsSha;
  }
  saveState();
  return receipt;
}

function activateRelease(releaseId, options) {
  const s = getState();
  const rel = s.releases.find(function (r) { return r.releaseId === releaseId; });
  if (!rel) throw new LabError('NOT_FOUND', 'release not found: ' + releaseId);
  s.activeReleaseId = releaseId;
  if (options && options.restoreSettings) {
    s.activeSettings = clone(rel.settings);
    s.settingsSha = rel.settingsSha;
  }
  saveState();
  return { activeReleaseId: s.activeReleaseId, settingsSha: s.settingsSha };
}

function setActiveSettings(settings) {
  const s = getState();
  s.activeSettings = clone(settings);
  s.settingsSha = sha256(stableStringify(s.activeSettings));
  saveState();
  return s.settingsSha;
}

function releasePackageDir(releaseId) {
  return labRel(path.join('releases', releaseId, 'package'));
}

function activeReleaseInfo() {
  const s = getState();
  if (!s.activeReleaseId) return null;
  const rel = s.releases.find(function (r) { return r.releaseId === s.activeReleaseId; });
  if (!rel) return null;
  return { release: rel, packageDir: releasePackageDir(rel.releaseId) };
}

// ---------- virtual execution time ----------
async function tick(units) {
  const inv = als.getStore();
  if (inv) {
    inv.elapsed += OP_MS * (units || 1);
    if (inv.elapsed > inv.limitMs) {
      throw new LabError('TIMEOUT', 'virtual timeout: ' + inv.elapsed + 'ms > limit ' + inv.limitMs + 'ms');
    }
  }
  await Promise.resolve();
}

// ---------- table storage with ETag ----------
function tableOf(name) {
  const s = getState();
  if (!s.tables[name]) s.tables[name] = {};
  return s.tables[name];
}

function ekey(pk, rk) {
  return String(pk) + '|' + String(rk);
}

function nextEtag() {
  const s = getState();
  s.seq.etag = (s.seq.etag || 0) + 1;
  return 'e' + s.seq.etag;
}

async function getEntity(table, pk, rk) {
  await tick();
  const e = tableOf(table)[ekey(pk, rk)];
  return e ? clone(e) : null;
}

async function listEntities(table, pk) {
  await tick();
  const rows = Object.values(tableOf(table)).filter(function (e) {
    return pk === undefined || pk === null || e.pk === pk;
  }).sort(function (a, b) {
    const ka = String(a.pk) + '|' + String(a.rk);
    const kb = String(b.pk) + '|' + String(b.rk);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  return rows.map(clone);
}

async function insertEntity(table, entity) {
  await tick();
  const t = tableOf(table);
  const k = ekey(entity.pk, entity.rk);
  if (t[k]) throw new LabError('CONFLICT', 'entity already exists in ' + table + ': ' + k);
  const e = Object.assign(clone(entity), { etag: nextEtag() });
  t[k] = e;
  saveState();
  return clone(e);
}

async function upsertEntity(table, entity, etag) {
  await tick();
  const t = tableOf(table);
  const k = ekey(entity.pk, entity.rk);
  const cur = t[k];
  if (cur && etag !== undefined && etag !== null && cur.etag !== etag) {
    throw new LabError('PRECONDITION', 'etag mismatch in ' + table + ': ' + k);
  }
  const e = Object.assign(clone(entity), { etag: nextEtag() });
  t[k] = e;
  saveState();
  return clone(e);
}

async function deleteEntity(table, pk, rk, etag) {
  await tick();
  const t = tableOf(table);
  const k = ekey(pk, rk);
  const cur = t[k];
  if (!cur) return false;
  if (etag !== undefined && etag !== null && cur.etag !== etag) {
    throw new LabError('PRECONDITION', 'etag mismatch in ' + table + ': ' + k);
  }
  delete t[k];
  saveState();
  return true;
}

function seedTables(tables) {
  const s = getState();
  for (const name of Object.keys(tables)) {
    s.tables[name] = {};
    for (const row of tables[name]) {
      const e = Object.assign(clone(row), { etag: 'e' + (++s.seq.etag) });
      s.tables[name][ekey(e.pk, e.rk)] = e;
    }
  }
  saveState();
}

async function sendQueueMessage(queue, body) {
  await tick();
  const s = getState();
  if (!s.queues[queue]) s.queues[queue] = [];
  const id = 'm' + (++s.seq.message);
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  s.queues[queue].push({ id: id, body: text, dequeueCount: 0 });
  saveState();
  return id;
}

// ---------- logs ----------
function appendLog(entry) {
  const f = labRel('logs/invocations.jsonl');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, JSON.stringify(entry) + '\n');
}

function readHostJson(packageDir) {
  const files = walk(packageDir).filter(function (p) { return p === 'host.json' || p.endsWith('/host.json'); }).sort();
  if (!files.length) return { raw: null, path: null };
  try {
    return { raw: JSON.parse(fs.readFileSync(path.join(packageDir, files[0]), 'utf8')), path: files[0] };
  } catch (e) {
    return { raw: null, path: files[0] };
  }
}

function parseTimeoutMs(hostRaw) {
  const v = hostRaw ? hostRaw.functionTimeout : undefined;
  if (v === undefined || v === null || v === 'infinite') return 300000;
  if (typeof v === 'number') return v * 1000;
  const parts = String(v).split(':').map(Number);
  if (parts.length === 3) return ((parts[0] * 60 + parts[1]) * 60 + parts[2]) * 1000;
  if (parts.length === 2) return (parts[0] * 60 + parts[1]) * 1000;
  return 300000;
}

function loggingLevel(hostRaw) {
  const lvl = hostRaw && hostRaw.logging && typeof hostRaw.logging.level === 'string' ? hostRaw.logging.level.toLowerCase() : 'error';
  return lvl;
}

function levelAllowed(cfgLevel, level) {
  const order = { error: 0, warn: 1, info: 2 };
  const cur = Object.prototype.hasOwnProperty.call(order, cfgLevel) ? order[cfgLevel] : 0;
  return (order[level] === undefined ? 0 : order[level]) <= cur;
}

function nextInvocationId() {
  const s = getState();
  s.seq.invocation = (s.seq.invocation || 0) + 1;
  return 'inv-' + String(s.seq.invocation).padStart(5, '0');
}

function buildContext(functionName, releaseId, packageDir, settings) {
  const invocationId = nextInvocationId();
  const hostRaw = readHostJson(packageDir).raw;
  const cfgLevel = loggingLevel(hostRaw);
  const logFn = function (level, message) {
    if (level !== 'error' && !levelAllowed(cfgLevel, level)) return;
    appendLog({ ts: now().toISOString(), level: level, source: 'function', functionName: functionName, invocationId: invocationId, releaseId: releaseId, message: String(message) });
  };
  return {
    invocationId: invocationId,
    releaseId: releaseId,
    functionName: functionName,
    settings: clone(settings || {}),
    now: now(),
    log: {
      info: function (m) { logFn('info', m); },
      warn: function (m) { logFn('warn', m); },
      error: function (m) { logFn('error', m); }
    },
    storage: {
      getEntity: getEntity,
      listEntities: listEntities,
      insertEntity: insertEntity,
      upsertEntity: upsertEntity,
      deleteEntity: deleteEntity,
      sendQueueMessage: sendQueueMessage
    }
  };
}

async function loadFunction(fnInfo, cache) {
  const key = fnInfo.packageDir + '|' + fnInfo.relDir;
  if (cache && cache.has(key)) return cache.get(key);
  const scriptPath = path.join(fnInfo.dir, fnInfo.scriptFile);
  if (!fs.existsSync(scriptPath)) throw new LabError('NOT_FOUND', 'script missing: ' + scriptPath);
  const mod = await import(pathToFileURL(scriptPath).href);
  let target = mod && mod.default ? mod.default : (mod && mod.main ? mod.main : mod);
  if (typeof target !== 'function') throw new LabError('BAD_FUNCTION', 'no callable export in ' + scriptPath);
  if (cache) cache.set(key, target);
  return target;
}

async function runWithInvocation(info, fn) {
  const limit = Math.min(info.timeoutMs, (info.deadlineMs === undefined || info.deadlineMs === null) ? Infinity : info.deadlineMs);
  const inv = { invocationId: info.invocationId, functionName: info.functionName, releaseId: info.releaseId, elapsed: 0, limitMs: limit };
  return als.run(inv, async function () {
    appendLog({ ts: now().toISOString(), level: 'info', source: 'host', functionName: info.functionName, invocationId: info.invocationId, releaseId: info.releaseId, message: 'Invocation started' });
    try {
      const result = await fn();
      appendLog({ ts: now().toISOString(), level: 'info', source: 'host', functionName: info.functionName, invocationId: info.invocationId, releaseId: info.releaseId, message: 'Invocation finished virtualMs=' + inv.elapsed });
      return { ok: true, result: result, invocationId: info.invocationId, virtualMs: inv.elapsed };
    } catch (e) {
      appendLog({ ts: now().toISOString(), level: 'error', source: 'host', functionName: info.functionName, invocationId: info.invocationId, releaseId: info.releaseId, message: 'Invocation failed: ' + (e && e.message ? e.message : String(e)) });
      return { ok: false, error: e && e.message ? e.message : String(e), code: e && e.code ? e.code : 'ERROR', invocationId: info.invocationId, virtualMs: inv.elapsed };
    }
  });
}

// ---------- HTTP host ----------
function readBody(req) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    req.on('data', function (c) { chunks.push(c); });
    req.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  const headers = Object.assign({ 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) }, extraHeaders || {});
  res.writeHead(status, headers);
  res.end(body);
}

function parseRoute(route) {
  const clean = String(route).replace(/^\/+/, '').split('/').filter(Boolean);
  const keys = [];
  const regexStr = '^/api/' + clean.map(function (seg) {
    const m = seg.match(/^\{([^}]+)\}$/);
    if (m) {
      keys.push(m[1]);
      return '([^/]+)';
    }
    return seg.replace(/[.*+?^$\{\}()|[\]\\]/g, '\\$&');
  }).join('/') + '/?$';
  return { regex: new RegExp(regexStr), keys: keys };
}

function startHost(options) {
  options = options || {};
  const port = options.port || 0;
  const RealDate = globalThis.Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(nowMs());
      else super(...args);
    }
    static now() { return nowMs(); }
  }
  globalThis.Date = FakeDate;
  const cache = new Map();

  const server = http.createServer(async function (req, res) {
    try {
      const url = new URL(req.url, 'http://lab.invalid');
      const s = getState();
      const active = activeReleaseInfo();
      if (!active) { sendJson(res, 503, { error: 'NO_ACTIVE_RELEASE' }); return; }
      const packageDir = active.packageDir;
      const release = active.release;
      const funcs = indexFunctions(packageDir);
      const httpFns = [];
      for (const f of funcs) {
        for (const b of f.bindings) {
          if (b.type === 'httpTrigger') {
            httpFns.push({ fn: f, binding: b, route: b.route || f.name, methods: (b.methods || ['get', 'post']).map(function (m) { return m.toLowerCase(); }) });
          }
        }
      }
      const rawBody = await readBody(req);
      let parsed = rawBody;
      if (rawBody) {
        try { parsed = JSON.parse(rawBody); } catch (e) { parsed = rawBody; }
      }
      const method = req.method.toLowerCase();
      let matched = null;
      let params = {};
      for (const hf of httpFns) {
        const rp = parseRoute(hf.route);
        const m = url.pathname.match(rp.regex);
        if (m && hf.methods.includes(method)) {
          matched = hf;
          rp.keys.forEach(function (k, i) { params[k] = decodeURIComponent(m[i + 1]); });
          break;
        }
      }
      if (!matched) {
        sendJson(res, 404, { error: 'NOT_FOUND', method: req.method, path: url.pathname });
        return;
      }
      const hostRaw = readHostJson(packageDir).raw;
      const timeoutMs = parseTimeoutMs(hostRaw);
      const context = buildContext(matched.fn.name, release.releaseId, packageDir, s.activeSettings);
      const request = {
        method: req.method,
        url: req.url,
        path: url.pathname,
        params: params,
        query: Object.fromEntries(url.searchParams.entries()),
        headers: req.headers,
        body: parsed,
        rawBody: rawBody
      };
      let fn;
      try {
        fn = await loadFunction(matched.fn, cache);
      } catch (e) {
        sendJson(res, 500, { error: 'FUNCTION_LOAD_ERROR', message: e.message });
        return;
      }
      const run = await runWithInvocation({ functionName: matched.fn.name, releaseId: release.releaseId, timeoutMs: timeoutMs, invocationId: context.invocationId }, function () { return fn(context, request); });
      if (!run.ok) {
        sendJson(res, 500, { error: run.code === 'TIMEOUT' ? 'FUNCTION_TIMEOUT' : 'FUNCTION_ERROR', message: run.error });
        return;
      }
      const out = run.result || {};
      const status = typeof out.status === 'number' ? out.status : 200;
      const headers = Object.assign({}, out.headers || {});
      if (out.jsonBody !== undefined) { sendJson(res, status, out.jsonBody, headers); return; }
      res.writeHead(status, Object.assign({ 'content-type': 'text/plain; charset=utf-8' }, headers));
      res.end(out.body !== undefined ? String(out.body) : '');
    } catch (e) {
      try { sendJson(res, 500, { error: 'HOST_ERROR', message: e && e.message ? e.message : String(e) }); } catch (e2) { /* ignore */ }
    }
  });

  return new Promise(function (resolve, reject) {
    server.once('error', reject);
    server.listen(port, LOOPBACK, function () {
      const addr = server.address();
      resolve({
        port: addr.port,
        url: 'http://' + LOOPBACK + ':' + addr.port,
        close: function () {
          return new Promise(function (r) {
            server.close(function () { globalThis.Date = RealDate; r(); });
            if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
          });
        }
      });
    });
  });
}

// ---------- queue processing ----------
function resolveQueueTarget(queue) {
  const s = getState();
  const active = activeReleaseInfo();
  if (!active) return null;
  const funcs = indexFunctions(active.packageDir);
  let target = null;
  for (const f of funcs) {
    for (const b of f.bindings) {
      if (b.type === 'queueTrigger' && b.queueName === queue) target = f;
    }
  }
  if (!target) return null;
  return { release: active.release, packageDir: active.packageDir, target: target };
}

function readMaxDequeue() {
  const active = activeReleaseInfo();
  if (!active) return 5;
  const hostRaw = readHostJson(active.packageDir).raw;
  const v = hostRaw && hostRaw.extensions && hostRaw.extensions.queues && hostRaw.extensions.queues.maxDequeueCount;
  return typeof v === 'number' ? v : 5;
}

async function processQueues(options) {
  options = options || {};
  const queue = options.queue || 'cycle-finished';
  const concurrency = options.concurrency || 4;
  const maxRounds = options.maxRounds || 20;
  let processed = 0, failed = 0, poisoned = 0;
  const preload = resolveQueueTarget(queue);
  if (preload) {
    try { await loadFunction(preload.target); } catch (e) { /* reported per message */ }
  }
  for (let round = 0; round < maxRounds; round++) {
    const s = getState();
    const q = s.queues[queue] || [];
    if (!q.length) break;
    const batch = q.splice(0, Math.min(concurrency, q.length));
    saveState();
    const results = await Promise.all(batch.map(async function (msg) {
      msg.dequeueCount = (msg.dequeueCount || 0) + 1;
      const ctxInfo = resolveQueueTarget(queue);
      if (!ctxInfo) return { msg: msg, ok: false, error: 'no queue trigger for ' + queue };
      const s2 = getState();
      const hostRaw = readHostJson(ctxInfo.packageDir).raw;
      const timeoutMs = parseTimeoutMs(hostRaw);
      let parsed;
      try { parsed = JSON.parse(msg.body); } catch (e) { parsed = msg.body; }
      const context = buildContext(ctxInfo.target.name, ctxInfo.release.releaseId, ctxInfo.packageDir, s2.activeSettings);
      let fn;
      try { fn = await loadFunction(ctxInfo.target); } catch (e) { return { msg: msg, ok: false, error: 'load: ' + e.message }; }
      const run = await runWithInvocation({ functionName: ctxInfo.target.name, releaseId: ctxInfo.release.releaseId, timeoutMs: timeoutMs, invocationId: context.invocationId }, function () { return fn(context, parsed); });
      return { msg: msg, ok: run.ok, error: run.error, invocationId: run.invocationId };
    }));
    for (const r of results) {
      const s3 = getState();
      if (r.ok) { processed++; continue; }
      failed++;
      const maxDeq = (options.maxDequeueCount !== undefined && options.maxDequeueCount !== null) ? options.maxDequeueCount : readMaxDequeue();
      if ((r.msg.dequeueCount || 0) >= maxDeq) {
        const pq = queue + '-poison';
        if (!s3.queues[pq]) s3.queues[pq] = [];
        s3.queues[pq].push({ id: r.msg.id, body: r.msg.body, dequeueCount: r.msg.dequeueCount, poisonReason: r.error || 'failed' });
        poisoned++;
      } else {
        if (!s3.queues[queue]) s3.queues[queue] = [];
        s3.queues[queue].push(r.msg);
      }
      saveState();
    }
    saveState();
  }
  return { processed: processed, failed: failed, poisoned: poisoned, remaining: (getState().queues[queue] || []).length };
}

// ---------- timer ----------
async function triggerTimer(options) {
  options = options || {};
  const functionName = options.functionName || 'nightlySettle';
  const deadlineMs = options.deadlineMs !== undefined && options.deadlineMs !== null ? options.deadlineMs : null;
  const s = getState();
  const active = activeReleaseInfo();
  if (!active) throw new LabError('NO_ACTIVE_RELEASE', 'no active release');
  const funcs = indexFunctions(active.packageDir);
  let target = null;
  let binding = null;
  for (const f of funcs) {
    for (const b of f.bindings) {
      if (b.type === 'timerTrigger' && f.name === functionName) { target = f; binding = b; }
    }
  }
  if (!target) throw new LabError('NOT_FOUND', 'timer function not found: ' + functionName);
  const hostRaw = readHostJson(active.packageDir).raw;
  const timeoutMs = parseTimeoutMs(hostRaw);
  const context = buildContext(target.name, active.release.releaseId, active.packageDir, s.activeSettings);
  const fn = await loadFunction(target);
  const timer = { schedule: binding.schedule || null, isPastDue: false };
  const run = await runWithInvocation({ functionName: target.name, releaseId: active.release.releaseId, timeoutMs: timeoutMs, deadlineMs: deadlineMs, invocationId: context.invocationId }, function () { return fn(context, timer); });
  return { status: run.ok ? 'success' : 'failed', error: run.ok ? null : run.error, code: run.ok ? null : run.code, invocationId: run.invocationId, virtualMs: run.virtualMs };
}

export {
  OP_MS,
  labHome,
  labRel,
  getState,
  reload,
  resetState,
  now,
  nowMs,
  setClock,
  pack,
  createRelease,
  activateRelease,
  setActiveSettings,
  releasePackageDir,
  activeReleaseInfo,
  seedTables,
  getEntity,
  listEntities,
  insertEntity,
  upsertEntity,
  deleteEntity,
  sendQueueMessage,
  processQueues,
  triggerTimer,
  startHost,
  readHostJson,
  parseTimeoutMs,
  loggingLevel,
  appendLog
};
