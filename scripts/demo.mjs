import { createHash } from "node:crypto";
import { mkdirSync,writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAssignmentTree } from "../learning-api.mjs";
import { openDatabase,insertAccount } from "./employee-db.mjs";

const directory = fileURLToPath(new URL("../.rubymarket-demo/",import.meta.url));
const db = openDatabase(directory);
const now = new Date().toISOString();
const due = new Date(Date.now()+7*24*60*60*1000).toISOString();
const worker = "demo-employee";
const colleague = "demo-colleague";

const policy = Buffer.from(`<!doctype html><html lang="ru"><meta charset="utf-8"><title>Памятка по выдаче заказа</title>
<h1>Памятка по выдаче заказа</h1>
<ol><li>Поздоровайтесь с гостем и уточните номер заказа.</li>
<li>Сверьте состав заказа перед передачей.</li>
<li>После передачи отметьте выдачу.</li></ol></html>`,"utf8");
const materialKey = "demo-order-reference";

db.exec("BEGIN IMMEDIATE");
try {
  if (!db.prepare("SELECT 1 FROM portal_settings WHERE setting_key='employee_edition.demo'").get()) {
    if (db.prepare("SELECT 1 FROM employees LIMIT 1").get()) {
      throw new Error("В папке .rubymarket-demo уже есть другая база. Демонстрационные данные не добавлены.");
    }
    db.prepare("INSERT INTO org_units(id,unit_type,name,updated_at) VALUES('demo-team','team','Команда RubyMarket',?)").run(now);
    const employee = db.prepare(`INSERT INTO employees(id,employee_number,full_name,position_title,org_unit_id,birth_date,imported_at,updated_at)
      VALUES(?,?,?,?, 'demo-team',?,?,?)`);
    employee.run(worker,"DEMO-1","Тестовый сотрудник","Сотрудник магазина",null,now,now);
    employee.run(colleague,"DEMO-2","Демо-коллега","Наставник",`1996-${now.slice(5,10)}`,now,now);
    insertAccount(db,{employeeId:worker,accountId:"demo-account",login:"test",password:"Test",now});
    db.prepare("INSERT INTO point_wallets(employee_id,balance,updated_at) VALUES(?,125,?)").run(worker,now);
    db.prepare(`INSERT INTO points_ledger(id,employee_id,delta,balance_after,event_type,description,occurred_at)
      VALUES('demo-ruby',?,125,125,'demo.seed','Приветственные Ruby',?)`).run(worker,now);

    const news = db.prepare(`INSERT INTO portal_news
      (id,title,body,status,author_employee_id,created_at,updated_at,published_at,importance)
      VALUES(?,?,?,'published',?,?,?,?,'regular')`);
    news.run("demo-news-welcome","Добро пожаловать в RubyMarket",
      "Откройте «Мой день», чтобы увидеть актуальные задачи. Учебные материалы собраны в библиотеке.",colleague,now,now,now);
    news.run("demo-news-library","Новая памятка по выдаче заказа",
      "Проверьте порядок действий в ячейке «Выдача интернет-заказа» и пройдите тест.",colleague,now,now,now);

    mkdirSync(join(directory,"materials"),{recursive:true});
    writeFileSync(join(directory,"materials",materialKey),policy);
    db.prepare(`INSERT INTO library_items(id,title,category,visibility,status,created_at,updated_at)
      VALUES('demo-material','Памятка по выдаче заказа','Сервис','company','published',?,?)`).run(now,now);
    db.prepare(`INSERT INTO library_versions(id,item_id,version,title,kind,storage_key,file_name,media_type,size_bytes,sha256,
      status,scan_status,author_employee_id,created_at,published_at)
      VALUES('demo-material-v1','demo-material',1,'Памятка по выдаче заказа','file',?,'order-reference.html','text/html',?,?,
        'published','clean',?,?,?)`).run(materialKey,policy.length,createHash("sha256").update(policy).digest("hex"),colleague,now,now);
    db.exec("UPDATE library_items SET current_version=1 WHERE id='demo-material'");
    db.prepare("INSERT INTO learning_cells(id,created_at) VALUES('demo-cell',?)").run(now);
    db.prepare(`INSERT INTO learning_cell_versions(cell_id,version,revision,title,description,category,positions_json,importance,
      estimated_minutes,repeat_weeks,novelty,launch_requested,change_note,author_id,updated_at,published_at)
      VALUES('demo-cell',1,1,'Выдача интернет-заказа','Порядок передачи заказа гостю.','Сервис','[]','ordinary',5,16,0,0,'',?,?,?)`)
      .run(colleague,now,now);
    db.exec(`INSERT INTO learning_cell_materials(cell_id,cell_version,position,item_id,item_version,required,purpose)
      VALUES('demo-cell',1,0,'demo-material',1,1,'main');
      UPDATE learning_cells SET current_version=1 WHERE id='demo-cell';`);

    db.prepare(`INSERT INTO courses(id,course_type,status,created_at,updated_at)
      VALUES('demo-course','route','published',?,?)`).run(now,now);
    db.prepare(`INSERT INTO course_versions(course_id,version,title,description,published_at,created_at)
      VALUES('demo-course',1,'Сервис в магазине','Прочитайте памятку и ответьте на один вопрос.',?,?)`).run(now,now);
    db.prepare(`INSERT INTO assessments(id,course_id,status,created_at,updated_at)
      VALUES('demo-quiz','demo-course','published',?,?)`).run(now,now);
    db.prepare(`INSERT INTO assessment_versions(assessment_id,version,title,max_attempts,published_at,created_at)
      VALUES('demo-quiz',1,'Проверка по выдаче заказа',3,?,?)`).run(now,now);
    db.prepare(`INSERT INTO assessment_questions(id,assessment_id,version,ordinal,prompt,question_type,answer_key_json)
      VALUES('demo-question','demo-quiz',1,1,'Что уточнить перед выдачей заказа?','single_choice',?)`)
      .run(JSON.stringify({options:["Номер заказа","Время закрытия магазина"],correctIndices:[0]}));
    db.exec(`INSERT INTO learning_routes(course_id,course_version,step_number,step_type,target_id,target_version,required)
      VALUES('demo-course',1,1,'material','demo-material',1,1),('demo-course',1,2,'assessment','demo-quiz',1,1);
      INSERT INTO library_route_steps VALUES('demo-course',1,1,'demo-material',1);
      INSERT INTO learning_route_cell_steps VALUES('demo-course',1,1,1,'demo-cell',1,1);`);
    createAssignmentTree(db,worker,"demo-course",1,"manual",due,colleague,null,null,new Set(),now);

    db.prepare(`INSERT INTO practical_tasks(id,title,instructions,due_at,photo_required,reward_points,status,created_by,created_at,updated_at)
      VALUES('demo-practice','Подготовка к смене','Напишите три действия, которые вы выполните перед открытием магазина.',?,0,0,'published',?,?,?)`)
      .run(due,colleague,now,now);
    db.prepare(`INSERT INTO practical_task_assignments(id,task_id,employee_id,assigned_at,status)
      VALUES('demo-task-assignment','demo-practice',?,?,'assigned')`).run(worker,now);
    db.prepare("INSERT INTO portal_settings(setting_key,setting_value,updated_at) VALUES('employee_edition.demo','1',?)").run(now);
  }
  db.exec("COMMIT");
} catch (error) {
  db.exec("ROLLBACK");
  throw error;
} finally {
  db.close();
}

process.env.DATA_DIR = directory;
process.env.NODE_ENV = "development";
process.env.ALLOW_INSECURE_SESSIONS = "true";
process.env.PORTAL_STAFF_SESSIONS_ENABLED = "true";
process.env.PORTAL_PAYROLL_ENABLED = "false";
console.log("Демонстрационный вход — логин Test, пароль Test.");
await import("../server.mjs");
