import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
}

/** The real server on a new database, with sign-up open and its mail written to the log. */
export async function startServer(signup: 'open' | 'closed' = 'open') {
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const dir = mkdtempSync(join(tmpdir(), 'boardom-browser-'));
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/src/index.ts'], {
    cwd: ROOT,
    env: {
      // None of the developer's own settings.
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('BOARDOM_'))),
      BOARDOM_PORT: String(port),
      BOARDOM_ORIGIN: origin,
      BOARDOM_DATA_DIR: dir,
      BOARDOM_WEB_DIST: join(ROOT, 'web', 'dist'),
      BOARDOM_SIGNUP: signup,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let log = '';
  child.stdout.on('data', (chunk) => (log += String(chunk)));
  async function until(found: () => string | undefined): Promise<string> {
    for (;;) {
      const value = found();
      if (value) return value;
      if (child.exitCode !== null) throw new Error(`the server stopped:\n${log}`);
      await Promise.race([once(child.stdout, 'data'), once(child, 'exit')]);
    }
  }
  await until(() => /Server listening/.exec(log)?.[0]);
  return {
    origin,
    /** Does something that sends a mail with a code, and gives back the code. */
    async mailedCode(act: () => Promise<void>): Promise<string> {
      const start = log.length;
      await act();
      return until(() => /"subject":"(\w+) is your/.exec(log.slice(start))?.[1]);
    },
    async stop() {
      const gone = once(child, 'exit');
      child.kill();
      await gone;
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
