import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

function launch(label, args) {
  const child = spawn(npmCmd, args, {
    cwd: rootDir,
    stdio: 'pipe',
    shell: isWin,
    env: { ...process.env, NODE_NO_WARNINGS: '1' }
  });

  child.stdout.on('data', (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) console.log(`[${label}] ${line}`);
    }
  });
  child.stderr.on('data', (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim()) console.error(`[${label}] ${line}`);
    }
  });
  return child;
}

const api = launch('API', ['--workspace=apps/api', 'run', 'dev']);
const web = launch('WEB', ['--workspace=apps/web', 'run', 'dev']);

function shutdown() {
  api.kill();
  web.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
