// Roll back to a target release and restore that release's paired settings snapshot.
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
const res = lab.activateRelease(target, { restoreSettings: true });
console.log('ROLLBACK_OK ' + JSON.stringify({
  target: target,
  activeReleaseId: res.activeReleaseId,
  settingsSha: res.settingsSha,
  restoredSettings: rel.settings
}));
