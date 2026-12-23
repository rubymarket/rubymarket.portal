import { randomBytes,scryptSync } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migratePortal } from "../db/migrate.mjs";

export function openDatabase(directory) {
  mkdirSync(directory,{recursive:true});
  const db = new DatabaseSync(join(directory,"portal.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000");
  migratePortal(db);
  return db;
}

export function insertAccount(db,{employeeId,accountId,login,password,now}) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password,Buffer.from(salt,"hex"),64,{N:16384,r:8,p:1}).toString("hex");
  db.prepare(`INSERT INTO accounts(id,employee_id,login,password_hash,status,verified_at,password_changed_at,created_at,updated_at)
    VALUES(?,?,?,?,'active',?,?,?,?)`).run(accountId,employeeId,login,`scrypt$16384$8$1$${salt}$${hash}`,now,now,now,now);
}
