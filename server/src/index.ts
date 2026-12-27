import { join } from 'node:path';
import { buildApp, closeWithin, hasWebBuild } from './app.ts';
import { readConfig } from './config.ts';
import { openDb } from './db.ts';
import { HOUR } from './limits.ts';
import { purge } from './purge.ts';

const config = readConfig(process.env);
// Before the database: a start refused for a missing build must not upgrade it first, or the build
// before this one could no longer open it. (A taken port is only found after, but each container
// has its own.)
hasWebBuild(config);
const db = openDb(join(config.dataDir, 'boardom.db'));
const app = buildApp({ config, db, logStream: process.stdout });
purge(db, Date.now());
const purging = setInterval(() => {
  purge(db, Date.now());
}, HOUR);
app.addHook('onClose', () => {
  clearInterval(purging);
  db.close();
});

/** Docker kills the process 10 seconds after asking it to stop. */
const STOP_GRACE_MS = 5000;

/** Finish the requests under way, close the database, and leave. */
function stop(signal: string): void {
  app.log.info({ signal }, 'stopping');
  closeWithin(app, STOP_GRACE_MS).then(
    () => process.exit(0),
    (err: unknown) => {
      app.log.error({ err }, 'stopping failed');
      process.exit(1);
    },
  );
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);

await app.listen({ host: config.host, port: config.port });
