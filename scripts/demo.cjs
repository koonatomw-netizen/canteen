// Starts the demo backend and the Vite dev server together: `npm run demo`.
// Open http://127.0.0.1:5199 and sign in with admin@example.test / Test-1234 (see docs/local-demo.md).
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');

const appPort = process.env.DEMO_APP_PORT || '5199';
const backendPort = process.env.DEMO_BACKEND_PORT || '54321';
const env = { ...process.env, DEMO_BACKEND_PORT: backendPort, VITE_SUPABASE_URL: `http://localhost:${backendPort}`, VITE_SUPABASE_PUBLISHABLE_KEY: 'demo-key' };

const backend = spawn(process.execPath, [path.join(__dirname, 'demo-backend.cjs')], { stdio: 'inherit', env });
const app = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', appPort, '--strictPort'], { stdio: 'inherit', env, shell: true });

let stopping = false;
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill('SIGTERM');
  } catch { /* already gone */ }
}
function stop(code = 0) {
  if (stopping) return; stopping = true;
  killTree(app); killTree(backend); process.exit(code);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
app.on('exit', (code) => stop(code ?? 0));
backend.on('exit', (code) => { if (!stopping) { console.error('demo backend stopped'); stop(code ?? 1); } });
