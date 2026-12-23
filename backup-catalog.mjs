import { lstat, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const backupName = /^rubymarket-backup-(\d{4}-\d{2}-\d{2})-(\d{2})-(\d{2})-(\d{2})-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function listBackupCopies(directory, now = Date.now()) {
  const entries = await readdir(directory, { withFileTypes:true });
  return entries.filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort().reverse().flatMap(name=>{
    const parts = backupName.exec(name);
    if (!parts) return [];
    const createdAt = `${parts[1]}T${parts[2]}:${parts[3]}:${parts[4]}Z`;
    const created = Date.parse(createdAt);
    if (!Number.isFinite(created) || created > now || new Date(created).toISOString() !== createdAt.replace("Z", ".000Z")) return [];
    return [{ name,createdAt,created }];
  });
}

export const backupVerificationPath = (directory, name) => join(directory,`${name}.verification.json`);

export async function readBackupVerification(directory, backup, now) {
  const file = backupVerificationPath(directory, backup.name);
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 2048) return { state:"unknown",backupCreatedAt:backup.createdAt };
    const { version,name,state,checkedAt } = JSON.parse(await readFile(file,"utf8")) || {};
    const completed = Date.parse(checkedAt);
    if (version !== 1 || name !== backup.name || !["verified","failed"].includes(state) ||
        !Number.isFinite(completed) || completed < backup.created || completed > now) {
      return { state:"unknown",backupCreatedAt:backup.createdAt };
    }
    return { state,checkedAt,backupCreatedAt:backup.createdAt };
  } catch (error) {
    return { state:error.code === "ENOENT" ? "not-checked" : "unknown",backupCreatedAt:backup.createdAt };
  }
}
