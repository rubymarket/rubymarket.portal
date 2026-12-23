import { randomBytes,randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { openDatabase,insertAccount } from "./employee-db.mjs";

const login = process.argv[2]?.trim().toLowerCase();
const fullName = process.argv[3]?.trim();
const loginIsEmail = Boolean(login && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login));
if (!login || login.length>254 || !loginIsEmail && !/^[a-z][a-z0-9._-]{2,63}$/.test(login) ||
    !fullName || fullName.length>180 || process.argv.length!==4) {
  console.error('Укажите логин или email и имя: node scripts/create-employee.mjs employee@example.com "Имя Фамилия"');
  process.exit(1);
}

const directory = process.env.DATA_DIR || fileURLToPath(new URL("../data/",import.meta.url));
const db = openDatabase(directory);
const employeeId = `employee:${randomUUID()}`;
const password = randomBytes(18).toString("base64url");
const now = new Date().toISOString();
db.exec("BEGIN IMMEDIATE");
try {
  if (db.prepare("SELECT 1 FROM accounts WHERE lower(login)=? UNION ALL SELECT 1 FROM employees WHERE lower(contact_email)=?")
    .get(login,login)) throw new Error("Этот логин уже используется.");
  db.prepare(`INSERT INTO employees(id,employee_number,full_name,contact_email,imported_at,updated_at)
    VALUES(?,?,?,?,?,?)`).run(employeeId,`PORTAL-${randomUUID()}`,fullName,loginIsEmail ? login : null,now,now);
  insertAccount(db,{employeeId,accountId:`account:${employeeId}`,login,password,now});
  db.exec("COMMIT");
  console.log(`Логин: ${login}\nВременный пароль: ${password}`);
} catch (error) {
  db.exec("ROLLBACK");
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
