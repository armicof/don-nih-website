import { spawn, execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(frontend, '..');
const python = process.env.E2E_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

const mongoUri = (process.env.MONGODB_URI || '').trim();
const dbName = (process.env.MONGODB_DB_NAME || '').trim();
const protectedDbNames = new Set(
  [process.env.APP_MONGODB_DB_NAME, process.env.PROD_MONGODB_DB_NAME]
    .map(v => (v || '').trim())
    .filter(Boolean)
);

const env = {
  ...process.env,
  PYTHONDONTWRITEBYTECODE: '1',
  PYTHONUTF8: '1',
  COOKIE_SECURE: 'false',
  MONGODB_URI: mongoUri,
  MONGODB_DB_NAME: dbName,
};

const nycOutputDir = join(frontend, '.nyc_output');
let backend;
let tests;
let stopping;

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function start(command, args, options) {
  const child = spawn(command, args, options);
  child.finished = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  child.finished.catch(() => {});
  return child;
}

async function killTree(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    await execFileAsync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { timeout: 10000 }).catch(() => {});
  } else {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
    await Promise.race([child.finished, delay(3000)]);
    if (child.exitCode === null && child.signalCode === null) {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }
  }
  await Promise.race([child.finished.catch(() => {}), delay(3000)]);
}

async function dropMongoTestDatabase() {
  if (!mongoUri || !dbName) return;
  const cleanupScript = [
    'import os',
    'from pymongo import MongoClient',
    'uri = os.environ["MONGODB_URI"]',
    'db_name = os.environ["MONGODB_DB_NAME"]',
    'client = MongoClient(uri, serverSelectionTimeoutMS=5000)',
    'try:',
    '    client.drop_database(db_name)',
    'finally:',
    '    client.close()',
  ].join('\n');
  await execFileAsync(python, ['-c', cleanupScript], {
    cwd: root,
    env,
    timeout: 15000,
  }).catch(err => {
    console.error(`[e2e] Failed to drop MongoDB database '${dbName}': ${err.message}`);
  });
}

function cleanup() {
  return stopping ??= (async () => {
    await killTree(tests);
    if (backend) {
      backend.stdin.end();
      await Promise.race([backend.finished.catch(() => {}), delay(5000)]);
      await killTree(backend);
    }
    if (mongoUri && dbName) {
  await dropMongoTestDatabase();
  console.log(`[e2e] MongoDB cleanup completed for '${dbName}'.`);
} else {
  console.log('[e2e] MongoDB cleanup skipped: database configuration is missing.');
}
  })();
}

async function interrupt(code, message) {
  console.error(message);
  try { await cleanup(); } finally { process.exit(code); }
}

process.once('SIGINT', () => void interrupt(130, '[e2e] Interrupted; stopping owned processes.'));
process.once('SIGTERM', () => void interrupt(143, '[e2e] Terminated; stopping owned processes.'));
const deadline = setTimeout(() => void interrupt(1, '[e2e] Seven-minute runner deadline exceeded.'), 420000);

async function cli(...args) {
  const result = await execFileAsync(python, ['-m', 'backend.cli', ...args], {
    cwd: root,
    env,
    timeout: 30000,
    maxBuffer: 1024 * 1024,
  });
  if (result.stdout.trim()) console.log(`[e2e] ${result.stdout.trim()}`);
}

async function ready(child) {
  let output = '';
  let timer;
  try {
    return await Promise.race([
      new Promise(resolve => child.stdout.on('data', chunk => {
        output += chunk.toString();
        const match = output.match(/E2E_READY (http:\/\/127\.0\.0\.1:\d+)/);
        if (match) resolve(match[1]);
      })),
      child.finished.then(result => { throw new Error(`Backend exited before readiness (${JSON.stringify(result)}).`); }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Backend startup exceeded 30 seconds.')), 30000); }),
    ]);
  } finally { clearTimeout(timer); }
}

try {
  if (!mongoUri) {
    throw new Error('MONGODB_URI environment variable is required to run E2E.');
  }
  if (!dbName) {
    throw new Error('MONGODB_DB_NAME environment variable is required to run E2E.');
  }
  if (protectedDbNames.has(dbName)) {
    throw new Error(`Refusing to run E2E against protected MongoDB database '${dbName}'.`);
  }

  await mkdir(nycOutputDir, { recursive: true });
  console.log(`[e2e] Initializing MongoDB database '${dbName}' using MONGODB_URI and MONGODB_DB_NAME from env.`);
  await cli('init', '--demo');

  backend = start(
    python,
    ['-u', join(frontend, 'e2e', 'serve.py')],
    {
      cwd: root,
      env,
      stdio: ['pipe', 'pipe', 'inherit'],
      detached: process.platform !== 'win32',
    }
  );

  const baseURL = await ready(backend);
  
  const health = await fetch(`${baseURL}/api/health`, {
    signal: AbortSignal.timeout(10000),
  });

  const healthText = await health.text();

  let healthData;

  try {
    healthData = JSON.parse(healthText);
  } catch {
    throw new Error(
      `Health endpoint returned invalid JSON. ` +
      `HTTP ${health.status}. Response: ${healthText.slice(0, 1000)}`
    );
  }

  console.log(
    '[e2e] Backend health response:',
    JSON.stringify(healthData, null, 2)
  );

  if (!health.ok) {
    throw new Error(
      `Backend health endpoint failed: HTTP ${health.status}. ` +
      JSON.stringify(healthData)
    );
  }

  if (healthData.storage !== 'mongodb') {
    throw new Error(
      `Expected MongoDB storage, received: ${JSON.stringify(healthData.storage)}`
    );
  }

  console.log(
    `[e2e] Backend healthy. Demo data: ${healthData.demo_data}`
  );


  const tag = randomUUID().replaceAll('-', '').slice(0, 14);
  const adminEmail = `admin-${tag}@example.test`;
  const adminPassword = randomBytes(32).toString('hex');
  const registration = await fetch(`${baseURL}/api/auth/register`, {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'donnih-web', Origin: baseURL },
    body: JSON.stringify({
      email: adminEmail,
      password: adminPassword,
      fullname: 'E2E Administrator',
      username: `admin_${tag}`,
      phone_number: '',
    }),
  });
  if (registration.status !== 201) {
    throw new Error(`Admin registration failed (${registration.status}): ${await registration.text()}`);
  }
  await cli('promote-admin', '--email', adminEmail);
  console.log(`[e2e] Real production app ready at ${baseURL}; generated admin provisioned through CLI.`);

  const cypressBin = join(frontend, 'node_modules', '.bin', process.platform === 'win32' ? 'cypress.cmd' : 'cypress');
  tests = start(
    cypressBin,
    ['run', '--browser', 'electron', ...process.argv.slice(2)],
    {
      cwd: frontend,
      env: {
        ...env,
        CYPRESS_BASE_URL: baseURL,
        E2E_BASE_URL: baseURL,
        E2E_ADMIN_EMAIL: adminEmail,
        E2E_ADMIN_PASSWORD: adminPassword,
      },
      stdio: 'inherit',
      detached: process.platform !== 'win32',
    }
  );

  const result = await Promise.race([
    tests.finished,
    backend.finished.then(result => { throw new Error(`Backend stopped during tests (${JSON.stringify(result)}).`); }),
  ]);
  process.exitCode = result.code ?? 1;
} catch (error) {
  console.error(`[e2e] ${error.message}`);
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  await cleanup();
}