'use strict';
// Runs a suite's test files side by side, each in its own process, and prints each file's output in one piece when it ends.
//
//   node scripts/run-tests.js unit                  every unit and API test, plus the type check
//   node scripts/run-tests.js browser               every Playwright test
//   node scripts/run-tests.js browser --shard 2/3   the second of three balanced parts (for CI machines)
//   node scripts/run-tests.js unit --jobs 1         one file at a time
//   node scripts/run-tests.js browser e2e-join      only the files whose name contains "e2e-join"
//
// Test files are found by name: test/e2e-*.test.js (and test/e2e.test.js) are the browser suite, every other
// test/*.test.js is the unit suite, which also runs the type check. A new test file is picked up without editing anything.
//
// Every test listens on fixed ports (see test/helpers/ports.js); each worker slot gets its own TEST_PORT_OFFSET so files
// running at the same time never share one. A file that fails is reported with its full output; the run carries on so one
// failure does not hide others, and the exit code is 1 if anything failed.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');

// Roughly how many seconds a file takes on its own on a CI machine (measured December 2026). Only used to start long files
// first and to split the browser suite into shards of similar length, so it need not be exact. Unlisted files count as
// DEFAULT_WEIGHT; it is worth adding a file here once it takes much longer than that.
const WEIGHTS = {
  'test/engine.test.js': 24, 'test/longrun.test.js': 7, 'scripts/typecheck.js': 8, 'test/blend-scenarios.test.js': 4,
  'test/fight-api.test.js': 4, 'test/accounts.test.js': 4, 'test/playlist.test.js': 4, 'test/picks.test.js': 2, 'test/api.test.js': 2,
  'test/e2e-fight.test.js': 30, 'test/e2e-presence.test.js': 25, 'test/e2e-avatars.test.js': 25, 'test/e2e-youtube.test.js': 22,
  'test/e2e-account.test.js': 14, 'test/e2e-restore.test.js': 10, 'test/e2e.test.js': 9, 'test/e2e.test.js own': 9,
  'test/e2e-localfs.test.js': 10, 'test/e2e-playlists.test.js': 9, 'test/e2e-house.test.js': 9, 'test/e2e-join.test.js': 8,
  'test/e2e-holiday.test.js': 8, 'test/e2e-wardrobe-account.test.js': 8, 'test/e2e-dressing.test.js': 7, 'test/e2e-recap.test.js': 7,
  'test/e2e-picks.test.js': 7, 'test/e2e-genres.test.js': 7, 'test/e2e-sync.test.js': 7, 'test/e2e-sources.test.js': 6,
  'test/e2e-catalog.test.js': 4, 'test/e2e-played.test.js': 4, 'test/e2e-landing.test.js': 3, 'test/e2e-goto.test.js': 3,
  'test/e2e-share.test.js': 3, 'test/e2e-search-browse.test.js': 2, 'test/e2e-youtube-nokey.test.js': 2,
};
const DEFAULT_WEIGHT = { unit: 1, browser: 8 };
// Files that run more than once, with different arguments.
const VARIANTS = { 'test/e2e.test.js': [[], ['own']] }; // 'own': the service has no Spotify app; the host brings their own

const isBrowserTest = (f) => /^e2e(-.*)?\.test\.js$/.test(f);
function discover(suite) {
  const files = fs.readdirSync(path.join(ROOT, 'test')).filter((f) => f.endsWith('.test.js') && isBrowserTest(f) === (suite === 'browser')).sort();
  const runs = [];
  for (const f of files) for (const args of VARIANTS['test/' + f] || [[]]) runs.push({ file: 'test/' + f, args });
  if (suite === 'unit') runs.push({ file: 'scripts/typecheck.js', args: [] });
  return runs.map((r) => {
    const name = [r.file, ...r.args].join(' ');
    return { ...r, name, weight: WEIGHTS[name] ?? DEFAULT_WEIGHT[suite] };
  });
}

// A browser test that hard-codes its ports would collide with another file using the same ones.
function checkPorts(tasks) {
  const bad = [...new Set(tasks.map((t) => t.file))].filter((f) => f.startsWith('test/') && !fs.readFileSync(path.join(ROOT, f), 'utf8').includes("require('./helpers/ports')"));
  if (!bad.length) return;
  console.error('These tests must take their ports from test/helpers/ports.js, so they can run side by side:\n  ' + bad.join('\n  '));
  console.error("  e.g. const { port } = require('./helpers/ports'); const PORT = port(4950);");
  process.exit(2);
}

// Browser tests each run a server, a Chromium and the test itself, and several check timing: keeping one core spare keeps
// them steady (a machine with four cores runs three at once, as CI does).
const CORES = os.availableParallelism();
const DEFAULT_JOBS = { unit: CORES, browser: Math.min(6, Math.max(2, CORES - 1)) };
const FILE_TIMEOUT_MS = { unit: 4 * 60_000, browser: 6 * 60_000 };
const PORT_STRIDE = 100; // wider than the span of base ports the tests use (4870-4942)

function parseArgs(argv) {
  const out = { suite: '', jobs: 0, shard: null, filters: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--jobs' || a === '-j') out.jobs = Number(argv[++i]);
    else if (a.startsWith('--jobs=')) out.jobs = Number(a.slice(7));
    else if (a === '--shard') out.shard = argv[++i];
    else if (a.startsWith('--shard=')) out.shard = a.slice(8);
    else if (!out.suite) out.suite = a;
    else out.filters.push(a);
  }
  return out;
}

/** Splits files into `count` parts of similar total weight (longest first, each into the lightest part so far). */
function shardOf(tasks, index, count) {
  const parts = Array.from({ length: count }, () => ({ weight: 0, tasks: [] }));
  for (const t of [...tasks].sort((a, b) => b.weight - a.weight)) {
    const lightest = parts.reduce((m, p) => (p.weight < m.weight ? p : m));
    lightest.weight += t.weight; lightest.tasks.push(t);
  }
  return parts[index - 1].tasks;
}

const fmt = (ms) => (ms / 1000).toFixed(1) + 's';
const GHA = !!process.env.GITHUB_ACTIONS;

function runOne(task, slot, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    const env = Object.assign({}, process.env, { TEST_PORT_OFFSET: String(slot * PORT_STRIDE) });
    const child = spawn(process.execPath, [task.file, ...task.args], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    child.stdout.on('data', (d) => chunks.push(d));
    child.stderr.on('data', (d) => chunks.push(d));
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ task, ok: code === 0 && !timedOut, code, signal, timedOut, ms: Date.now() - started, output: Buffer.concat(chunks).toString() });
    });
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.suite !== 'unit' && opts.suite !== 'browser') { console.error('usage: node scripts/run-tests.js <unit|browser> [--jobs N] [--shard i/n] [filter ...]'); process.exit(2); }
  let tasks = discover(opts.suite);
  if (opts.suite === 'browser') checkPorts(tasks);
  if (opts.filters.length) tasks = tasks.filter((t) => opts.filters.some((f) => t.name.includes(f)));
  if (opts.shard) {
    const m = /^(\d+)\/(\d+)$/.exec(opts.shard);
    if (!m || +m[1] < 1 || +m[1] > +m[2]) { console.error('--shard must look like 2/3'); process.exit(2); }
    tasks = shardOf(tasks, +m[1], +m[2]);
  }
  tasks.sort((a, b) => b.weight - a.weight); // long files first, so the run does not end waiting on one that started late
  const jobs = Math.max(1, Math.min(tasks.length, opts.jobs || DEFAULT_JOBS[opts.suite]));
  const timeoutMs = FILE_TIMEOUT_MS[opts.suite];
  console.log(`${opts.suite}: ${tasks.length} files, ${jobs} at a time${opts.shard ? ', shard ' + opts.shard : ''}`);

  const t0 = Date.now();
  const results = [];
  let next = 0;
  const worker = async (slot) => {
    while (next < tasks.length) {
      const task = tasks[next++];
      const r = await runOne(task, slot, timeoutMs);
      results.push(r);
      const status = r.ok ? 'pass' : r.timedOut ? 'TIMEOUT' : 'FAIL';
      const title = `${status}  ${task.name}  (${fmt(r.ms)})`;
      if (GHA && r.ok) { process.stdout.write(`::group::${title}\n${r.output}::endgroup::\n`); continue; }
      if (r.ok) { console.log(title); continue; }
      process.stdout.write(`\n---- ${title} ----\n${r.output}${r.timedOut ? `\n(killed after ${fmt(timeoutMs)})\n` : ''}---- end ${task.name} ----\n\n`);
      if (GHA) console.log(`::error title=${task.name} failed::exit ${r.code ?? r.signal}${r.timedOut ? ' (timed out)' : ''}`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, (_, slot) => worker(slot)));

  const failed = results.filter((r) => !r.ok);
  const slowest = [...results].sort((a, b) => b.ms - a.ms).slice(0, 5).map((r) => `${r.task.name} ${fmt(r.ms)}`).join(', ');
  console.log(`\n${results.length - failed.length}/${results.length} files passed in ${fmt(Date.now() - t0)}. Slowest: ${slowest}`);
  if (failed.length) { console.log('Failed: ' + failed.map((r) => r.task.name).join(', ')); process.exit(1); }
}

main().catch((e) => { console.error(e); process.exit(1); });
