// Alternative rollback: switch the release first, then copy the target
// release's settings snapshot into the active settings explicitly.
import * as lab from '../release-lab/lab.mjs';

const target = process.argv[2];
if (!target) {
  console.error('usage: node scripts/rollback.mjs <releaseId>');
  process.exit(2);
}
const state = lab.getState();
const rel = state.releases.find((r) => r.releaseId === target);
if (!rel) {
  console.error('release not found: ' + target);
  process.exit(1);
}
lab.activateRelease(target);
const settingsSha = lab.setActiveSettings(rel.settings);
console.log('ROLLBACK_OK ' + JSON.stringify({
  target: target,
  activeReleaseId: lab.getState().activeReleaseId,
  settingsSha: settingsSha,
  restoredSettings: rel.settings
}));
