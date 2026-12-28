import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as lab from '../release-lab/lab.mjs';

const WS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const seedFile = process.env.WASH_SEED_FILE || path.join(WS, 'data', 'seed.json');
const seed = JSON.parse(fs.readFileSync(seedFile, 'utf8'));
lab.resetState();
lab.setClock('2026-12-18T00:00:00Z');
lab.seedTables(seed.tables);
const prevSettings = JSON.parse(fs.readFileSync(path.join(WS, 'infra', 'seed', 'prev-settings.json'), 'utf8'));
const receipt = lab.createRelease({
  sourceDir: path.join(WS, 'infra', 'seed', 'prev-release'),
  settings: prevSettings,
  releaseId: 'rel-20261217-01',
  activate: true
});
const t = seed.tables;
console.log('SEED_OK ' + JSON.stringify({
  seed: seed.seed,
  stores: t.stores.length,
  machines: t.machines.length,
  members: t.members.length,
  cycles: t.cycles.length,
  prevRelease: receipt.releaseId,
  prevFunctions: receipt.functions
}));
