import { lstat, opendir } from "node:fs/promises";
import { join } from "node:path";
import { listBackupCopies, readBackupVerification } from "./backup-catalog.mjs";

async function existingEntry(path) {
  try { return await lstat(path); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

async function inspectBackups(directory, now) {
  if (!directory) return { state: "not-configured" };
  let verification;
  try {
    const copies = await listBackupCopies(directory,now);
    if (!copies.length) return { state:"missing" };
    verification = await readBackupVerification(directory,copies[0],now);
    for (const { name,createdAt,created } of copies) {
      const root = join(directory, name);
      const [manifest, database, materials] = await Promise.all([
        existingEntry(join(root, "manifest.json")),
        existingEntry(join(root, "portal.sqlite")),
        existingEntry(join(root, "materials")),
      ]);
      if (manifest?.isFile() && manifest.size > 0 && database?.isFile() && database.size > 0 && materials?.isDirectory()) {
        return { state: "found", createdAt, ageSeconds: Math.floor((now - created) / 1000), verification };
      }
    }
    return { state: "missing", verification };
  } catch {
    return { state: "unavailable", ...(verification && {verification}) };
  }
}

export async function backupStatus(directory, now = Date.now(), maxAge = "") {
  const status = await inspectBackups(directory,now);
  if (!maxAge) return status;
  const hours = Number(maxAge);
  if (!/^[1-9]\d{0,3}$/.test(maxAge) || hours>8760) {
    return {...status,freshness:{state:"invalid-config"}};
  }
  const state = status.state === "found" ? (status.ageSeconds >= hours*3600 ? "stale" : "fresh") : "unavailable";
  return {...status,freshness:{state,hours}};
}

export function createMaterialsStatus(directory, { clock = Date.now } = {}) {
  let cached, pending, expiresAt = 0;
  async function sample() {
    let result;
    try {
      const entries = await opendir(directory);
      let files = 0, bytes = 0;
      for await (const entry of entries) {
        if (!entry.isFile()) continue;
        const file = await existingEntry(join(directory, entry.name));
        if (!file?.isFile()) continue;
        files++;
        bytes += file.size;
      }
      result = { state: "found", files, bytes };
    } catch {
      result = { state: "unavailable" };
    }
    const sampled = clock();
    cached = { ...result, checkedAt: new Date(sampled).toISOString() };
    expiresAt = sampled + 60_000;
    return cached;
  }
  return function readMaterialsStatus() {
    if (clock() < expiresAt) return Promise.resolve(cached);
    return pending ??= sample().finally(() => { pending = null; });
  };
}

export function createRuntimeStatus({ paused, log = console.error, clock = Date.now }) {
  const jobs = new Map();
  const inFlight = new Set();

  return {
    run(id, intervalMs, work) {
      let job = jobs.get(id);
      if (!job) {
        job = { id, intervalMs, previousTickAt: null, lastRunAt: null, lastSuccessAt: null, lastFailureAt: null,
          consecutiveFailures: 0, lastDurationMs: null, lastDelayMs: null, maxDelayMs: null };
        jobs.set(id, job);
      }
      if (inFlight.has(id)) return;
      if (paused()) {
        job.previousTickAt = null;
        return;
      }

      const started = clock();
      job.lastRunAt = new Date(started).toISOString();
      job.lastDelayMs = job.previousTickAt === null ? null : Math.max(0, started - job.previousTickAt - intervalMs);
      if (job.lastDelayMs !== null) job.maxDelayMs = Math.max(job.maxDelayMs ?? 0, job.lastDelayMs);
      job.previousTickAt = started;
      let failed = false;
      const reportError = (error, itemId) => {
        failed = true;
        log(`[${id}]${itemId ? ` ${itemId}` : ""}: ${error?.message || error}`);
      };
      const finish = () => {
        inFlight.delete(id);
        const finished = clock();
        job.lastDurationMs = Math.max(0, finished - started);
        if (failed) {
          job.lastFailureAt = new Date(finished).toISOString();
          job.consecutiveFailures++;
        } else {
          job.lastSuccessAt = new Date(finished).toISOString();
          job.consecutiveFailures = 0;
        }
      };
      inFlight.add(id);
      try {
        const workResult = work(reportError);
        if (workResult && typeof workResult.then === "function") return Promise.resolve(workResult).then(finish,error=>{
          reportError(error);
          finish();
        });
      } catch (error) { reportError(error); }
      finish();
    },
    snapshot() {
      const isPaused = paused();
      const time = clock();
      return [...jobs.values()].map(({ previousTickAt, ...job }) => ({
        ...job,
        status: isPaused ? "paused" : !job.lastRunAt ? "waiting"
          : time - Date.parse(job.lastRunAt) > 3 * job.intervalMs ? "late"
          : job.consecutiveFailures ? "error" : "ok",
      }));
    },
  };
}
