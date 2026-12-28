import * as lab from '../release-lab/lab.mjs';

const port = Number(process.env.WASH_LAB_PORT || 7071);
const host = await lab.startHost({ port: port });
console.log('WASH_HOST_READY ' + host.url);
const shutdown = async () => {
  await host.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
