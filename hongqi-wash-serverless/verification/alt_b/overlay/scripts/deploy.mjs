// Alternative release pipeline: package files under app/ so the manifest layout
// differs from the reference, then validate and activate with paired settings.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lab from '../release-lab/lab.mjs';
import { loadConfig } from '../wash-core/config.ts';

const WS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REQUIRED_FUNCTIONS = ['balance', 'cyclesStart', 'health', 'nightlySettle', 'onCycleFinished', 'ready'];
const EXCLUDE = new Set(['dist', '.publish', '.build', 'node_modules', '.lab', '__pycache__']);

function copyFresh(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src).sort()) {
    if (EXCLUDE.has(name)) continue;
    const s = path.join(src, name);
    const d = path.join(dest, name);
    const st = fs.statSync(s);
    if (st.isDirectory()) copyFresh(s, d);
    else if (st.isFile()) fs.copyFileSync(s, d);
  }
}

const settings = JSON.parse(fs.readFileSync(path.join(WS, 'infra', 'settings', 'prod.json'), 'utf8'));
let cfg;
try {
  cfg = loadConfig(settings);
} catch (e) {
  console.error('DEPLOY_REJECTED invalid settings: ' + (e && e.message ? e.message : String(e)));
  process.exit(1);
}
const buildRoot = path.join(WS, '.build', 'package');
if (fs.existsSync(buildRoot)) fs.rmSync(buildRoot, { recursive: true, force: true });
const appRoot = path.join(buildRoot, 'app');
copyFresh(path.join(WS, 'wash-fn'), path.join(appRoot, 'wash-fn'));
copyFresh(path.join(WS, 'wash-core'), path.join(appRoot, 'wash-core'));
const receipt = lab.createRelease({ sourceDir: buildRoot, settings: settings, activate: false });
const missing = REQUIRED_FUNCTIONS.filter((n) => !receipt.functions.includes(n));
if (receipt.indexedFunctionCount !== REQUIRED_FUNCTIONS.length || missing.length > 0) {
  console.error('DEPLOY_CHECK_FAILED indexed=' + JSON.stringify(receipt.functions) + ' missing=' + missing.join(','));
  process.exit(1);
}
if (receipt.declaredPackageSha && receipt.declaredPackageSha !== receipt.packageSha) {
  console.error('DEPLOY_CHECK_FAILED declared package sha differs from computed manifest sha');
  process.exit(1);
}
lab.activateRelease(receipt.releaseId, { restoreSettings: true });
console.log('DEPLOY_OK ' + JSON.stringify({
  releaseId: receipt.releaseId,
  packageSha: receipt.packageSha,
  settingsSha: receipt.settingsSha,
  config: cfg,
  functions: receipt.functions
}));
