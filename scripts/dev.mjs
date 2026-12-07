/**
 * Runs both the FastAPI backend and the Vite frontend concurrently from the repo root.
 * Forwards SIGINT/SIGTERM to both process groups so neither server is left orphaned.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BACKEND_DIR = resolve(ROOT_DIR, 'backend');
const FRONTEND_DIR = resolve(ROOT_DIR, 'frontend');
const VENV_UVICORN = resolve(BACKEND_DIR, '.venv/bin/uvicorn');

const uvicornBin = existsSync(VENV_UVICORN) ? VENV_UVICORN : 'uvicorn';
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const useColor = process.stdout.isTTY;

const SERVICES = [
  {
    name: 'backend',
    color: '\x1b[36m',
    command: uvicornBin,
    args: ['app.main:app', '--reload', '--port', '8000'],
    cwd: BACKEND_DIR,
  },
  {
    name: 'frontend',
    color: '\x1b[35m',
    command: npmBin,
    args: ['run', 'dev'],
    cwd: FRONTEND_DIR,
  },
];

const children = [];
let shuttingDown = false;

/** Pipes a stream line-by-line with a service prefix. */
function prefixStream(stream, target, label) {
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  rl.on('line', (line) => {
    target.write(`${label} ${line}\n`);
  });
}

/** Terminates all running child process groups cleanly. */
function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    try {
      // Negative PID signals the entire detached process group on POSIX systems.
      if (process.platform !== 'win32' && child.pid) {
        process.kill(-child.pid, 'SIGTERM');
      } else {
        child.kill('SIGTERM');
      }
    } catch {
      // Process may have already exited.
    }
  }

  setTimeout(() => {
    for (const child of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      try {
        if (process.platform !== 'win32' && child.pid) {
          process.kill(-child.pid, 'SIGKILL');
        } else {
          child.kill('SIGKILL');
        }
      } catch {
        // Ignore already-exited processes.
      }
    }
    process.exit(exitCode);
  }, 1500).unref();
}

for (const svc of SERVICES) {
  const reset = useColor ? '\x1b[0m' : '';
  const color = useColor ? svc.color : '';
  const label = `${color}[${svc.name}]${reset}`;

  const child = spawn(svc.command, svc.args, {
    cwd: svc.cwd,
    env: process.env,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  children.push(child);
  prefixStream(child.stdout, process.stdout, label);
  prefixStream(child.stderr, process.stderr, label);

  child.on('error', (err) => {
    process.stderr.write(`${label} Failed to start: ${err.message}\n`);
    shutdown(1);
  });

  child.on('exit', (code, signal) => {
    if (!shuttingDown) {
      const reason = signal ? `signal ${signal}` : `code ${code}`;
      process.stderr.write(`${label} Exited unexpectedly (${reason}). Stopping remaining services.\n`);
      shutdown(code ?? 1);
    } else if (children.every((c) => c.exitCode !== null || c.signalCode !== null)) {
      process.exit(code ?? 0);
    }
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
