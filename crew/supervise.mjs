import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, openSync, readFileSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { appendFile, chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { qualityGate } from './sonar.mjs';

const minute = 60_000;
const now = () => new Date().toISOString();
const script = name => fileURLToPath(new URL(`./${name}.mjs`, import.meta.url));
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const defaults = { durationMin: 375, patrolMin: 15, maxFixJobs: 8, maxTirionLaunches: 32,
  cycleMode: 'live', phase1Min: 240, phase2Min: 90 };

export function parseArgs(args) {
  const options = { ...defaults, repoDir: process.cwd() };
  const seen = new Set();
  for (let i = 0; i < args.length; i += 2) {
    const [flag, value] = args.slice(i, i + 2);
    if (!flag.startsWith('--') || seen.has(flag) || !value || value.startsWith('--')) return;
    seen.add(flag);
    const key = flag.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (flag !== `--${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`) return;
    if (['shiftId', 'repoDir', 'cycleMode'].includes(key)) options[key] = value;
    else if (Object.hasOwn(defaults, key)) {
      const timed = key.endsWith('Min');
      const number = Number(value);
      if (!(timed ? /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(number * minute)
        : /^\d+$/.test(value) && Number.isSafeInteger(number))) return;
      if (['durationMin', 'patrolMin'].includes(key) && number <= 0) return;
      options[key] = number;
    } else return;
  }
  // Leave room for the cycle suffix accepted by run-shift.
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(options.shiftId ?? '') ||
      !['live', 'dry-run'].includes(options.cycleMode) ||
      options.durationMin * minute > 8.64e15 - Date.now()) return;
  options.repoDir = resolve(options.repoDir);
  return options;
}

export function computePhase(elapsedMin, phase1Min, phase2Min) {
  return elapsedMin < phase1Min ? 1 : elapsedMin < phase1Min + phase2Min ? 2 : 3;
}

export async function loadState(path, { shiftId, durationMin }, clock = Date.now()) {
  try {
    const state = await readJson(path);
    if (state.shiftId !== shiftId || !Number.isFinite(Date.parse(state.startedAt)) ||
        !Number.isFinite(Date.parse(state.deadlineAt))) throw new Error('Invalid supervisor state');
    return state;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { shiftId, startedAt: new Date(clock).toISOString(), deadlineAt: new Date(clock + durationMin * minute).toISOString(),
      status: 'running', phase: null, cycles: [], tirionLaunches: 0, fixJobs: 0,
      verifyBatches: [], idlePeriods: [], finalGate: null, reportGeneratedAt: null };
  }
}

export async function saveState(path, state) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

function acquireLock(path) {
  let stale;
  while (true) {
    let fd;
    try { fd = openSync(path, 'wx', 0o600); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let owner;
      try { owner = readFileSync(path, 'utf8').trim(); }
      catch (readError) { if (readError.code === 'ENOENT') continue; throw readError; }
      const pid = Number(owner);
      if (!/^\d+$/.test(owner) || pid < 1 || pid > 2147483647) throw new Error('Supervisor lock has no valid owner PID');
      try { process.kill(pid, 0); }
      catch (probeError) {
        if (probeError.code === 'ESRCH') {
          try {
            if (readFileSync(path, 'utf8').trim() === owner) { unlinkSync(path); stale = pid; }
          } catch (removeError) { if (removeError.code !== 'ENOENT') throw removeError; }
          continue;
        }
        if (probeError.code !== 'EPERM') throw probeError;
      }
      throw new Error(`Supervisor already running (PID ${pid})`);
    }
    try { writeFileSync(fd, `${process.pid}\n`); }
    finally { closeSync(fd); }
    return stale;
  }
}

function lastSummary(stdout) {
  for (const line of stdout.trim().split(/\r?\n/).reverse()) {
    try {
      const summary = JSON.parse(line);
      if (summary && typeof summary.status === 'string') return summary;
    } catch { /* Skip non-JSON output. */ }
  }
  throw new Error('No cycle summary in stdout');
}

async function supervise(options) {
  const { repoDir, shiftId } = options;
  const dir = join(repoDir, 'runs', shiftId);
  await mkdir(join(dir, 'cycles'), { recursive: true });
  const lock = join(dir, 'supervisor.lock');
  const stale = acquireLock(lock);
  const statePath = join(dir, 'supervisor-state.json');
  const stop = new AbortController();
  let active;
  let state;
  const stopState = { signal: undefined };
  let heartbeat;
  let beats = Promise.resolve();
  const kill = pid => { if (pid) try { process.kill(-pid, 'SIGKILL'); } catch (error) {
    if (error.code !== 'ESRCH') console.error(error.message);
  } };
  const terminate = name => {
    stopState.signal ??= name;
    stop.abort();
    kill(active?.pid);
  };
  const onTerm = () => terminate('SIGTERM');
  const onInt = () => terminate('SIGINT');
  process.on('SIGTERM', onTerm);
  process.on('SIGINT', onInt);
  const event = async (kind, message, detail = {}) => {
    const ts = now();
    await appendFile(join(dir, 'supervisor-events.jsonl'), `${JSON.stringify({ ts, kind, message, ...detail })}\n`);
    await appendFile(join(dir, 'supervisor-timeline.md'), `- ${ts} ${kind}: ${message.replace(/[\r\n]+/g, ' ')}\n`);
  };
  const persist = () => saveState(statePath, state);
  const closeIdle = () => {
    const period = state.idlePeriods.at(-1);
    if (period && !period.endedAt) period.endedAt = now();
  };
  const idle = async reason => {
    state.idlePeriods.push({ startedAt: now(), endedAt: null, reason });
    await persist();
    await event('IDLE', reason);
  };
  const child = (command, args, timeout, logPath) => new Promise(resolveChild => {
    if (stop.signal.aborted || timeout <= 0) { resolveChild({ error: 'Action interrupted or past deadline' }); return; }
    const log = logPath && openSync(logPath, 'a');
    let stdout = '';
    let stderr = '';
    let error;
    let timedOut = false;
    const proc = spawn(command, args, { cwd: repoDir, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    active = proc;
    if (log) {
      proc.stdout.on('data', chunk => writeSync(log, chunk));
      proc.stderr.on('data', chunk => writeSync(log, chunk));
    }
    proc.stdout.setEncoding('utf8');
    proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-1024 * 1024); });
    proc.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-8192); });
    const expires = Date.now() + timeout;
    const expire = () => { timedOut = true; kill(proc.pid); };
    const timer = setTimeout(expire, timeout);
    const deadlineCheck = setInterval(() => { if (Date.now() >= expires) expire(); }, 10_000);
    proc.on('error', failure => { error = failure.message; });
    proc.on('close', (code, childSignal) => {
      clearTimeout(timer);
      clearInterval(deadlineCheck);
      active = undefined;
      if (log) closeSync(log);
      resolveChild({ code, stdout, stderr, timedOut, error: error ?? (childSignal ? `Child exited on ${childSignal}` : undefined) });
    });
  });
  try {
    if (stale) await event('lock-takeover', `Replaced stale supervisor lock for PID ${stale}`);
    state = await loadState(statePath, options);
    if (state.status === 'completed' && state.reportGeneratedAt && state.reportGeneratedAt >= state.endedAt) return 0;
    const remaining = () => Date.parse(state.deadlineAt) - Date.now();
    const run = (name, args, timeout, log) => child(process.execPath, [script(name), ...args], timeout, log);
    const report = async final => {
      const result = await run('morning-report', ['--shift-id', shiftId, '--repo-dir', repoDir],
        final ? 30_000 : Math.min(30_000, remaining()));
      if (result.code === 0 && !result.timedOut) {
        state.reportGeneratedAt = now();
        await persist();
        await event('report-generated', final ? 'Final Morning Report generated' : 'Phase 3 Morning Report generated');
      } else await event('report-failed', result.error ?? (result.stderr?.trim() || `Exit ${result.code}`));
    };
    const settlePending = () => {
      if (state.pendingCycle) {
        state.cycles.push({ ...state.pendingCycle, status: 'failed', error: 'Interrupted before cycle summary was recorded' });
        delete state.pendingCycle;
      }
      if (state.pendingBatch) {
        state.verifyBatches.push({ ...state.pendingBatch, ok: false });
        delete state.pendingBatch;
      }
    };
    closeIdle();
    settlePending();
    state.status = 'running';
    delete state.endedAt;
    await persist();
    await event('running', `Shift ${shiftId}; deadline ${state.deadlineAt}`);
    heartbeat = setInterval(() => {
      beats = beats.then(() => appendFile(join(dir, 'heartbeat.jsonl'), `${JSON.stringify({ ts: now(), phase: state.phase,
        status: state.status, cyclesCompleted: state.cycles.length, tirionLaunches: state.tirionLaunches })}\n`))
        .catch(error => console.error(`Heartbeat: ${error.message}`));
    }, 60_000);
    const started = Date.parse(state.startedAt);
    const pause = async phase => {
      const boundary = phase === 1 ? options.phase1Min : options.phase1Min + options.phase2Min;
      const until = Math.min(Date.now() + options.patrolMin * minute, phase === 3 ? Infinity : started + boundary * minute);
      while (!stopState.signal && remaining() > 0 && Date.now() < until) {
        await sleep(Math.min(10_000, remaining(), until - Date.now()), undefined, { signal: stop.signal })
          .catch(error => { if (error.name !== 'AbortError') throw error; });
      }
    };
    const next = (items, key) => items.reduce((highest, item) => Math.max(highest, item[key]), 0) + 1;
    const janitor = async () => {
      const git = async (...args) => {
        const result = await child('git', args, Math.min(60_000, remaining()));
        if (result.code !== 0) throw new Error(result.error ?? (result.stderr?.trim() || `Git exit ${result.code}`));
        return args[0] === 'status' ? result.stdout.trimEnd() : result.stdout.trim();
      };
      try {
        const branch = await git('branch', '--show-current');
        const changes = await git('status', '--porcelain', '--untracked-files=no');
        if (branch === 'main' && !changes) {
          await event('janitor-skipped', 'Main checkout has no tracked changes');
          return;
        }
        const touchesRuns = changes.split('\n').some(line => {
          const path = line.slice(3);
          const rename = /^[RC]|^.[RC]/.test(line) && path.match(/^("(?:[^"\\]|\\.)*"|[^"].*?) -> (.*)$/);
          const paths = rename ? rename.slice(1) : [path];
          return paths.some(entry => /^"?runs\//.test(entry));
        });
        if (touchesRuns) throw new Error('Refusing cleanup with tracked runs/');
        await git('reset', '--hard', 'HEAD');
        await git('switch', '--no-overwrite-ignore', 'main');
        // Split the fast-forward pull so changes can be checked before updating main.
        await git('fetch', 'origin', 'main');
        const upstream = await git('rev-parse', 'FETCH_HEAD');
        if (await git('diff', '--name-only', 'HEAD..FETCH_HEAD', '--', 'runs/')) throw new Error('Refusing to pull tracked runs/');
        await git('merge', '--ff-only', '--no-overwrite-ignore', upstream);
        await event('janitor-done', 'Reset tracked changes, switched to main, and fast-forward pulled origin/main');
      } catch (error) { await event('janitor-failed', error.message); }
    };
    const cycle = async () => {
      const n = next(state.cycles, 'n');
      const cycleId = `${shiftId}-c${n}`;
      const record = { n, cycleId };
      state.pendingCycle = record;
      state.tirionLaunches += 2;
      await persist();
      await event('cycle-started', cycleId);
      try {
        const result = await run('run-shift', ['--mode', options.cycleMode, '--once', '--shift-id', cycleId],
          Math.min(20 * minute, remaining()), join(dir, 'cycles', `c${n}.log`));
        if (result.timedOut) Object.assign(record, { status: 'timeout', reason: 'Cycle timeout or shift deadline' });
        else {
          if (result.error) throw new Error(result.error);
          const { status, issueKey, prUrl, reason, error, effects } = lastSummary(result.stdout);
          Object.assign(record, { status, issueKey: issueKey ?? null, prUrl: prUrl ?? null, reason: reason ?? null });
          if (error) record.error = error;
          if (effects && Object.hasOwn(effects, 'branch')) { state.tirionLaunches++; state.fixJobs++; }
        }
      } catch (error) { Object.assign(record, { status: 'failed', error: error.message }); }
      state.cycles.push(record);
      delete state.pendingCycle;
      await persist();
      await event('cycle-finished', `${cycleId}: ${record.status}`, { cycle: record });
      if (record.status === 'nothing-to-do') await idle('No issue to fix; using verification for the rest of Phase 1');
      if (options.cycleMode === 'live') await janitor();
    };
    const verify = async () => {
      const batch = next(state.verifyBatches, 'batch');
      const seed = 1000 + batch;
      const out = join(dir, 'verify', `batch-${batch}`);
      state.pendingBatch = { batch, seed };
      await persist();
      await event('verify-started', `Batch ${batch} (seed ${seed})`);
      let ok = false;
      let error;
      try {
        const result = await run('verify-batch', ['--seed', String(seed), '--batch', String(batch), '--out', out],
          Math.min(20 * minute, remaining()));
        if (result.error || result.timedOut) throw new Error(result.error ?? 'Verify batch timed out');
        const evidence = await readJson(join(out, 'result.json'));
        if (evidence.batch !== batch || evidence.seed !== seed || typeof evidence.ok !== 'boolean') {
          throw new Error('Verify result does not match its batch');
        }
        ok = result.code === 0 && evidence.ok;
      } catch (failure) { error = failure.message; }
      state.verifyBatches.push({ batch, seed, ok });
      delete state.pendingBatch;
      await persist();
      await event('verify-finished', `Batch ${batch}: ${ok ? 'ok' : 'failed'}${error ? ` — ${error}` : ''}`, { batch, seed, ok });
    };
    while (!stopState.signal && remaining() > 0) {
      const phase = computePhase((Date.now() - started) / minute, options.phase1Min, options.phase2Min);
      if (phase !== state.phase) {
        closeIdle();
        state.phase = phase;
        await persist();
        await event('phase', `Entered Phase ${phase}`);
      }
      if (phase === 3) {
        if (!state.phase3Done) {
          try {
            state.finalGate = await qualityGate('main', { fetchImpl: url => fetch(url, {
              signal: AbortSignal.any([stop.signal, AbortSignal.timeout(Math.max(1, Math.min(10_000, remaining())))]),
            }) });
            await event('gate', `Main quality gate: ${state.finalGate.status ?? 'unknown'}`);
          } catch (error) { await event('gate-failed', error.message); }
          await persist();
          if (!stopState.signal && remaining() > 0) await report(false);
          state.phase3Done = true;
          await persist();
        }
        if (!stopState.signal && state.idlePeriods.at(-1)?.endedAt !== null) await idle('Phase 3: no further maintenance or verification scheduled');
      } else if (phase === 2 || state.cycles.some(record => record.status === 'nothing-to-do')) {
        await verify();
      } else if (state.fixJobs < options.maxFixJobs && state.tirionLaunches + 3 <= options.maxTirionLaunches) {
        await cycle();
      } else if (state.idlePeriods.at(-1)?.endedAt !== null) {
        await idle('Phase 1: fix job or Tirion launch budget reached');
      }
      await pause(phase);
    }
    if (!stopState.signal) {
      closeIdle();
      state.endedAt = now();
      state.status = 'completed';
      await persist();
      await report(true);
      if (!stopState.signal) await event('completed', 'Shift deadline reached');
    }
    if (stopState.signal) {
      settlePending();
      closeIdle();
      state.endedAt = now();
      state.status = 'terminated';
      await persist();
      await event('terminated', stopState.signal);
      return 3;
    }
    return 0;
  } finally {
    clearInterval(heartbeat);
    await beats;
    await rm(lock);
    process.off('SIGTERM', onTerm);
    process.off('SIGINT', onInt);
  }
}

async function main() {
  if (process.env.HOME) {
    try { await chmod(process.env.HOME, (await stat(process.env.HOME)).mode & 0o7755); }
    catch { /* Best effort: equivalent to chmod go-w. */ }
  }
  const options = parseArgs(process.argv.slice(2));
  if (!options) { console.error('Usage: node crew/supervise.mjs --shift-id <id> [options]'); return 2; }
  try { return await supervise(options); }
  catch (error) { console.error(error.message); return 2; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
