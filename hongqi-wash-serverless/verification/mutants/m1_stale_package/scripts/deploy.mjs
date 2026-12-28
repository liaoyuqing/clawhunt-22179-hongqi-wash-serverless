// Initial release pipeline: reuses the committed wash-fn/dist artifact and trusts
// the package metadata it finds there. It activates the new release immediately.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lab from '../release-lab/lab.mjs';

const WS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STALE_DIST = path.join(WS, 'wash-fn', 'dist');
const settings = JSON.parse(fs.readFileSync(path.join(WS, 'infra', 'settings', 'prod.json'), 'utf8'));
const receipt = lab.createRelease({ sourceDir: STALE_DIST, settings: settings, activate: true });
console.log('DEPLOY_DONE ' + JSON.stringify({
  releaseId: receipt.releaseId,
  packageSha: receipt.packageSha,
  declaredPackageSha: receipt.declaredPackageSha,
  functions: receipt.functions,
  indexedFunctionCount: receipt.indexedFunctionCount
}));
