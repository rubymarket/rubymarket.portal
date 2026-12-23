import { readFileSync } from "node:fs";
import { enqueueCellLaunch } from "../learning-weekly-launch.mjs";
import { closeExcludedWeeklyAssignments } from "../learning-weekly-withdrawal.mjs";
import { categoryKey, categoryName, nextCategoryColor } from "../js/learning-cell-category.js";

const schema = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");

function addReportOrgSnapshot(db, kind, table, key = "NEW.id", {event="INSERT",when=""} = {}) {
  db.exec(`CREATE TRIGGER report_snapshot_${kind} AFTER ${event} ON ${table} ${when}
    BEGIN
      INSERT INTO learning_report_org_snapshots(record_type,record_id,org_unit_id,org_name,org_path_json,position_title)
      SELECT '${kind}',${key},e.org_unit_id,u.name,(
        WITH RECURSIVE ancestors(id,parent_id) AS (
          SELECT id,parent_id FROM org_units WHERE id=e.org_unit_id
          UNION SELECT p.id,p.parent_id FROM org_units p JOIN ancestors a ON a.parent_id=p.id
        ) SELECT json_group_array(id) FROM ancestors
      ),e.position_title
      FROM employees e LEFT JOIN org_units u ON u.id=e.org_unit_id WHERE e.id=NEW.employee_id;
    END;`);
}

const migrations = [
  {
    version: 1,
    name: "Базовая структура портала и совместимость с предыдущими версиями",
    apply(db) {
      // Repair legacy columns before schema.sql creates indexes that can depend on them.
      const legacyColumns = [
        ["auth_challenges", "session_issued_at", "TEXT"],
        ["learning_routes", "target_version", "INTEGER NOT NULL DEFAULT 1"],
        ["assessment_attempts", "bonus_points_awarded", "INTEGER NOT NULL DEFAULT 0"],
        ["learning_assignments", "parent_assignment_id", "TEXT REFERENCES learning_assignments(id) ON DELETE CASCADE"],
        ["employees", "contact_phone_hash", "TEXT"],
        ["employees", "hire_date", "TEXT"],
        ["employees", "birth_date", "TEXT"],
        ["employees", "source_attributes_json", "TEXT NOT NULL DEFAULT '{}'"],
      ];
      for (const [table, column, definition] of legacyColumns) {
        const columns = db.prepare(`PRAGMA table_info(${table})`).all();
        if (columns.length && !columns.some(item => item.name === column)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      }
      db.exec(schema);
    },
  },
  {
    version: 2,
    name: "Ячейки библиотеки, версии, история ознакомления и связи с маршрутами",
    apply(db) {
      db.exec(readFileSync(new URL("./library.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 3,
    name: "Банк вопросов и связи с неизменяемыми снимками тестов",
    apply(db) {
      db.exec(readFileSync(new URL("./question-bank.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 4,
    name: "Журнал переноса назначений между версиями маршрутов",
    apply(db) {
      db.exec(readFileSync(new URL("./route-transfers.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 5,
    name: "Настройки профиля и новости сотрудников",
    apply(db) {
      db.exec(readFileSync(new URL("./employee-portal.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 6,
    name: "Организационные снимки учебных событий для отчётности",
    apply(db) {
      db.exec(`CREATE TABLE learning_report_org_snapshots (
        record_type TEXT NOT NULL,
        record_id TEXT NOT NULL,
        org_unit_id TEXT,
        org_name TEXT,
        org_path_json TEXT NOT NULL,
        position_title TEXT,
        PRIMARY KEY(record_type,record_id)
      );
      CREATE INDEX ix_library_activity_employee_time ON library_activity(employee_id,occurred_at);
      CREATE INDEX ix_attempts_employee_submitted ON assessment_attempts(employee_id,submitted_at);`);
      const sources = [
        ["assignment", "learning_assignments"], ["attempt", "assessment_attempts"],
        ["course_material", "learning_activity"], ["library_material", "library_activity"],
      ];
      for (const [kind, table] of sources) {
        addReportOrgSnapshot(db,kind,table);
      }
    },
  },
  {
    version: 7,
    name: "Версии, события и начисления мотивации",
    apply(db) {
      db.exec(readFileSync(new URL("./motivation-engine.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 8,
    name: "Аукционы с резервированием наград и баллов",
    apply(db) {
      db.exec(readFileSync(new URL("./motivation-auctions.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 9,
    name: "Соревнования, состав участников и итоговые рейтинги",
    apply(db) {
      db.exec(readFileSync(new URL("./motivation-competitions.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 10,
    name: "Автоматические назначения обучения и напоминания",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-automation.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 11,
    name: "Корпоративный календарь и поздравления",
    apply(db) {
      db.exec(readFileSync(new URL("./calendar-events.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 12,
    name: "Отпускные остатки, оборудование и расчётные листы",
    apply(db) {
      db.exec(readFileSync(new URL("./employee-services.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 13,
    name: "Входящие пакеты интеграционного шлюза",
    apply(db) {
      db.exec(readFileSync(new URL("./integration-inbox.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 14,
    name: "Синхронизация полного кадрового реестра через шлюз",
    apply(db) {
      db.exec(readFileSync(new URL("./roster-gateway.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 15,
    name: "Правила рекомендаций обучения и показатели продаж",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-recommendations.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 16,
    name: "Практические задания, ответы и проверки",
    apply(db) {
      db.exec(readFileSync(new URL("./practical-tasks.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 17,
    name: "Карточки магазина подарков и снимки условий получения",
    apply(db) {
      db.exec(readFileSync(new URL("./reward-shop.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 18,
    name: "Одноразовое восстановление пароля и устойчивые лимиты входа",
    apply(db) {
      db.exec(readFileSync(new URL("./password-recovery.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 19,
    name: "Кадровые правила назначения ролей руководителей",
    apply(db) {
      db.exec(readFileSync(new URL("./scoped-role-rules.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 20,
    name: "Именные учебные сертификаты и настройки выдачи",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-certificates.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 21,
    name: "Переводы баллов между сотрудниками и лимиты",
    apply(db) {
      db.exec(readFileSync(new URL("./point-transfers.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 22,
    name: "Пакетные назначения обучения и сохранённые выпуски",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-batch-assignments.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 23,
    name: "Цифровые награды, звания и варианты аватара",
    apply(db) {
      db.exec(readFileSync(new URL("./digital-achievements.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 24,
    name: "Отчёты по расписанию и сохранённые отчётные выпуски",
    apply(db) {
      db.exec(readFileSync(new URL("./scheduled-learning-reports.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 25,
    name: "Обязательные объявления и история ознакомления",
    apply(db) {
      db.exec(readFileSync(new URL("./news-acknowledgements.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 26,
    name: "Поздравления коллег из панели дней рождения",
    apply(db) {
      db.exec(readFileSync(new URL("./birthday-panel.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 27,
    name: "Благодарности коллегам и связь с журналом переводов",
    apply(db) {
      db.exec(readFileSync(new URL("./peer-thanks.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 28,
    name: "Сеансы изучения материалов",
    apply(db) {
      db.exec(readFileSync(new URL("./material-study.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 29,
    name: "Корпоративные привилегии и подтверждение выдачи",
    apply(db) {
      db.exec(readFileSync(new URL("./reward-privileges.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 30,
    name: "Пользовательские роли и разрешения",
    apply(db) {
      db.exec(readFileSync(new URL("./custom-roles.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 31,
    name: "Пакеты SCORM, сеансы воспроизведения и результаты",
    apply(db) {
      db.exec(readFileSync(new URL("./scorm-runtime.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 32,
    name: "Корпоративные акции и ознакомления",
    apply(db) {
      db.exec(readFileSync(new URL("./motivation-campaigns.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 33,
    name: "Навигация SCORM и восстановление выбранного блока",
    apply(db) {
      db.exec(readFileSync(new URL("./scorm-navigation.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 34,
    name: "Цели SCORM и условия учебного маршрута",
    apply(db) {
      db.exec(readFileSync(new URL("./scorm-objectives.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 35,
    name: "Итоговый результат учебного пакета SCORM",
    apply(db) {
      db.exec(readFileSync(new URL("./scorm-rollup.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 36,
    name: "Завершение блоков SCORM и история повторных попыток",
    apply(db) {
      db.exec(readFileSync(new URL("./scorm-termination.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 37,
    name: "Индекс хронологии журнала аудита",
    apply(db) {
      db.exec("CREATE INDEX IF NOT EXISTS ix_audit_chronology ON audit_log(occurred_at DESC,id DESC)");
    },
  },
  {
    version: 38,
    name: "Журнал складских движений наград",
    apply(db) {
      db.exec(readFileSync(new URL("./reward-stock.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 39,
    name: "История изменений кадрового реестра по загрузкам",
    apply(db) {
      db.exec(readFileSync(new URL("./roster-import-history.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 40,
    name: "Напоминания о сроках практических заданий",
    apply(db) {
      db.exec(readFileSync(new URL("./task-deadline-notices.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 41,
    name: "Готовые показатели товарооборота подразделений",
    apply(db) {
      db.exec(readFileSync(new URL("./turnover-kpi.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 42,
    name: "Учебные ячейки и закреплённые версии материалов",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-cells.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 43,
    name: "Дата кадрового архива и независимые повторные назначения",
    apply(db) {
      db.exec(`ALTER TABLE employees ADD COLUMN archived_at TEXT;
        ALTER TABLE learning_assignments ADD COLUMN fresh_attempts INTEGER NOT NULL DEFAULT 0 CHECK(fresh_attempts IN (0,1));`);
      db.exec(`UPDATE employees SET archived_at=COALESCE((
        SELECT MAX(occurred_at) FROM audit_log WHERE object_type='employee' AND object_id=employees.id
          AND action IN ('employee.archived','employee.roster_access_revoked')
      ), updated_at) WHERE employment_status='inactive';`);
    },
  },
  {
    version: 44,
    name: "Версионированные учебные цели, вопросы и кейсы",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-cell-goals.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 45,
    name: "Учебные ячейки в маршрутах",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-route-cells.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 46,
    name: "Изучение ячеек и ответы по закреплённым учебным целям",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-goal-evidence.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 47,
    name: "Перепроверка знаний при публикации учебной цели",
    apply(db) {
      db.exec("ALTER TABLE learning_cell_goals ADD COLUMN recheck INTEGER NOT NULL DEFAULT 0 CHECK(recheck IN (0,1))");
    },
  },
  {
    version: 48,
    name: "Недельные пакеты обучения и исключения из дисциплины",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-weekly.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 49,
    name: "Происхождение пакетов, созданных по расписанию",
    apply(db) {
      db.exec(`ALTER TABLE learning_weekly_packages ADD COLUMN source TEXT NOT NULL DEFAULT 'manual'
        CHECK(source IN ('manual','scheduled'));
        ALTER TABLE learning_weekly_packages ADD COLUMN selection_reason TEXT;
        ALTER TABLE learning_weekly_packages ADD COLUMN schedule_revision INTEGER;`);
    },
  },
  {
    version: 50,
    name: "Интервальные проверки недельного пакета",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-weekly-reviews.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 51,
    name: "Квартальные проверки и закреплённый состав до 30 вопросов",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-quarterly-checks.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 52,
    name: "Версионированные практические кейсы в недельных пакетах",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-weekly-cases.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 53,
    name: "Очередь массового запуска версий учебных ячеек",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-weekly-launches.sql", import.meta.url), "utf8"));
      const now = new Date().toISOString();
      const flagged = db.prepare(`SELECT v.* FROM learning_cells c JOIN learning_cell_versions v ON v.cell_id=c.id
        AND v.version=c.current_version WHERE c.archived_at IS NULL AND v.published_at IS NOT NULL
        AND (v.novelty=1 OR v.launch_requested=1)`).all();
      for (const version of flagged) enqueueCellLaunch(db,version.cell_id,version,version.author_id,now);
    },
  },
  {
    version: 54,
    name: "Перенос сроков пакетов на время учебных пауз",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-weekly-pauses.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 55,
    name: "Сверка баллов и наград",
    apply(db) {
      db.exec(readFileSync(new URL("./motivation-reconciliation.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 56,
    name: "Вопросы на последовательность и соответствие",
    apply(db) {
      db.exec(readFileSync(new URL("./assessment-question-types.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 57,
    name: "Зачёт ранее изученных версий между маршрутами",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-cell-study-credits.sql", import.meta.url), "utf8"));
    },
  },
  {
    version: 58,
    name: "Самостоятельное прохождение учебных маршрутов",
    apply(db) {
      db.exec(`ALTER TABLE learning_assignments ADD COLUMN self_started INTEGER NOT NULL DEFAULT 0 CHECK(self_started IN (0,1));
        CREATE UNIQUE INDEX learning_self_study_start ON learning_assignments(employee_id,source_event_id)
          WHERE self_started=1 AND parent_assignment_id IS NULL AND status<>'cancelled';`);
    },
  },
  {
    version: 59,
    name: "История индексов знаний и дисциплины",
    apply(db) {
      db.exec(`CREATE TABLE learning_index_snapshots (
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
        week_start TEXT NOT NULL,
        captured_at TEXT NOT NULL,
        knowledge_json TEXT NOT NULL CHECK(json_valid(knowledge_json)),
        discipline_json TEXT NOT NULL CHECK(json_valid(discipline_json)),
        PRIMARY KEY (employee_id,week_start)
      ) STRICT;`);
    },
  },
  {
    version: 60,
    name: "Напоминания о сроке недельного пакета",
    apply(db) {
      db.exec(`ALTER TABLE learning_weekly_packages ADD COLUMN reminded_for_deadline TEXT;
        CREATE INDEX ix_weekly_packages_deadline ON learning_weekly_packages(COALESCE(effective_until,week_until));`);
    },
  },
  {
    version: 61,
    name: "Оповещения о просроченных недельных пакетах",
    apply(db) {
      db.exec(`CREATE TABLE learning_weekly_escalations (
        package_id TEXT NOT NULL REFERENCES learning_weekly_packages(id) ON DELETE RESTRICT,
        recipient_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
        deadline TEXT NOT NULL,
        handled_at TEXT NOT NULL,
        PRIMARY KEY (package_id,recipient_id,deadline)
      ) STRICT;`);
    },
  },
  {
    version: 62,
    name: "Решения по возвращениям из кадрового шлюза",
    apply(db) {
      db.exec(`CREATE TABLE gateway_roster_returns (
        source TEXT NOT NULL,
        message_id TEXT NOT NULL,
        snapshot_at TEXT NOT NULL,
        reviews_json TEXT NOT NULL CHECK(json_valid(reviews_json)),
        choices_json TEXT CHECK(json_valid(choices_json)),
        decided_by TEXT REFERENCES employees(id),
        decided_at TEXT,
        PRIMARY KEY (source,message_id),
        FOREIGN KEY (source,message_id) REFERENCES integration_inbox(source,message_id) ON DELETE CASCADE
      ) STRICT;`);
    },
  },
  {
    version: 63,
    name: "Закрытие незавершённых назначений из исключённых недельных блоков",
    apply(db) {
      closeExcludedWeeklyAssignments(db);
    },
  },
  {
    version: 64,
    name: "Индексы для расчёта своевременности обучения",
    apply(db) {
      db.exec(`CREATE INDEX ix_learning_assignment_children ON learning_assignments(parent_assignment_id,source_event_id)
        WHERE parent_assignment_id IS NOT NULL;
        CREATE INDEX ix_learning_activity_completion ON learning_activity(assignment_id,material_id,occurred_at)
        WHERE activity_type='complete';
        CREATE INDEX ix_learning_attempt_submission ON assessment_attempts(assignment_id,assessment_id,version,submitted_at)
        WHERE status<>'voided';`);
    },
  },
  {
    version: 65,
    name: "Состояние попыток для расчёта результата SCORM",
    apply(db) {
      db.exec(`ALTER TABLE scorm_progress ADD COLUMN rollup_attempt_started INTEGER NOT NULL DEFAULT 0
        CHECK(rollup_attempt_started IN (0,1));
        ALTER TABLE scorm_progress ADD COLUMN rollup_attempt_suspended INTEGER NOT NULL DEFAULT 0
        CHECK(rollup_attempt_suspended IN (0,1));`);
    },
  },
  {
    version: 66,
    name: "Управление активными сеансами пользователя",
    apply(db) {
      db.exec(`ALTER TABLE portal_sessions ADD COLUMN public_id TEXT;
        ALTER TABLE portal_sessions ADD COLUMN client_label TEXT;
        UPDATE portal_sessions SET public_id=lower(hex(randomblob(16)));
        CREATE UNIQUE INDEX ix_portal_sessions_public_id ON portal_sessions(public_id);`);
    },
  },
  {
    version: 67,
    name: "Время применения пакетов интеграционного шлюза",
    apply(db) {
      db.exec(`ALTER TABLE integration_inbox ADD COLUMN accepted_at TEXT;
        UPDATE integration_inbox AS i SET accepted_at=CASE
          WHEN i.attempts=1 THEN i.last_attempt_at
          WHEN i.dataset IN ('leave','assets') THEN (SELECT applied_at FROM employee_service_imports
            WHERE id=json_extract(i.result_json,'$.importId') AND source=i.source)
          WHEN i.dataset='roster' THEN (SELECT applied_at FROM registry_import_runs
            WHERE id=json_extract(i.result_json,'$.runId') AND source_name='gateway:'||i.source)
          WHEN i.dataset='motivation.signal' THEN (SELECT recorded_at FROM motivation_events
            WHERE id=json_extract(i.result_json,'$.eventId')) END
        WHERE i.state='accepted';
        CREATE INDEX ix_inbox_stream_attempt ON integration_inbox(source,dataset,last_attempt_at DESC,message_id);
        CREATE INDEX ix_inbox_stream_accepted ON integration_inbox(source,dataset,accepted_at DESC,last_attempt_at DESC,message_id)
          WHERE state='accepted';
        CREATE INDEX ix_inbox_stream_rejected ON integration_inbox(source,dataset,last_attempt_at DESC,message_id)
          WHERE state='rejected';`);
    },
  },
  {
    version: 68,
    name: "Показатели товарооборота из интеграционного шлюза",
    apply(db) {
      db.exec(`CREATE TABLE integration_inbox_v68 (
        source TEXT NOT NULL,
        message_id TEXT NOT NULL,
        dataset TEXT NOT NULL CHECK(dataset IN ('leave','assets','motivation.signal','roster','sales.metrics','turnover.kpi')),
        body_sha256 TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('accepted','rejected')),
        http_status INTEGER NOT NULL,
        result_json TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 1,
        received_at TEXT NOT NULL,
        last_attempt_at TEXT NOT NULL,
        accepted_at TEXT,
        PRIMARY KEY(source,message_id)
      );
      INSERT INTO integration_inbox_v68 SELECT * FROM integration_inbox;
      DROP TABLE integration_inbox;
      ALTER TABLE integration_inbox_v68 RENAME TO integration_inbox;
      CREATE INDEX integration_inbox_recent ON integration_inbox(last_attempt_at DESC,source,message_id);
      CREATE INDEX ix_inbox_stream_attempt ON integration_inbox(source,dataset,last_attempt_at DESC,message_id);
      CREATE INDEX ix_inbox_stream_accepted ON integration_inbox(source,dataset,accepted_at DESC,last_attempt_at DESC,message_id)
        WHERE state='accepted';
      CREATE INDEX ix_inbox_stream_rejected ON integration_inbox(source,dataset,last_attempt_at DESC,message_id)
        WHERE state='rejected';`);
    },
  },
  {
    version: 69,
    name: "Организационные снимки обязательных ознакомлений",
    apply(db) {
      addReportOrgSnapshot(db,"library_review","library_read_requirements","json_array(NEW.employee_id,NEW.item_id,NEW.item_version)");
    },
  },
  {
    version: 70,
    name: "Сроки и напоминания об обязательном ознакомлении",
    apply(db) {
      db.exec(`ALTER TABLE library_read_requirements ADD COLUMN due_at TEXT;
        ALTER TABLE library_read_requirements ADD COLUMN reminded_at TEXT;
        CREATE INDEX ix_library_review_reminder_due ON library_read_requirements(due_at,employee_id)
          WHERE acknowledged_at IS NULL AND reminded_at IS NULL AND due_at IS NOT NULL;`);
    },
  },
  {
    version: 71,
    name: "Паспорт и состав обучающей ячейки",
    apply(db) {
      db.exec(`ALTER TABLE learning_cell_versions ADD COLUMN cover TEXT;
        ALTER TABLE learning_cell_versions ADD COLUMN review_months INTEGER CHECK(review_months BETWEEN 1 AND 120);
        ALTER TABLE learning_cell_versions ADD COLUMN subgroup TEXT NOT NULL DEFAULT '';
        ALTER TABLE learning_cell_versions ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(tags_json));
        ALTER TABLE learning_cells ADD COLUMN created_by TEXT REFERENCES employees(id) ON DELETE RESTRICT;
        ALTER TABLE library_items ADD COLUMN workspace_only INTEGER NOT NULL DEFAULT 0 CHECK(workspace_only IN (0,1));
        ALTER TABLE learning_cell_materials ADD COLUMN purpose TEXT CHECK(purpose IN ('main','additional','reference'));
        CREATE TABLE learning_cell_categories (normalized TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;`);
    },
  },
  {
    version: 72,
    name: "Подтверждение изучения материалов ячейки",
    apply(db) {
      db.exec(readFileSync(new URL("./learning-cell-material-study.sql", import.meta.url),"utf8"));
    },
  },
  {
    version: 73,
    name: "Организационный снимок завершения материала учебной ячейки",
    apply(db) {
      db.exec(`CREATE INDEX ix_cell_study_report
        ON learning_cell_material_study(employee_id,completed_at) WHERE completed_at IS NOT NULL`);
      addReportOrgSnapshot(db,"cell_material_study","learning_cell_material_study","NEW.id",{
        event:"UPDATE OF completed_at", when:"WHEN OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL",
      });
    },
  },
  {
    version: 74,
    name: "Привязка обязательного ознакомления к учебной ячейке",
    apply(db) {
      db.exec(`CREATE TABLE library_cell_review_sources (
        employee_id TEXT NOT NULL,
        item_id TEXT NOT NULL,
        item_version INTEGER NOT NULL,
        cell_id TEXT NOT NULL REFERENCES learning_cells(id) ON DELETE RESTRICT,
        PRIMARY KEY(employee_id,item_id,item_version,cell_id),
        FOREIGN KEY(employee_id,item_id,item_version) REFERENCES library_read_requirements(employee_id,item_id,item_version) ON DELETE CASCADE
      ) STRICT;`);
    },
  },
  {
    version: 75,
    name: "Цели и проверка обучающих ячеек",
    apply(db) {
      db.exec(`ALTER TABLE learning_cell_versions ADD COLUMN goal_workspace_json TEXT CHECK(json_valid(goal_workspace_json));
        ALTER TABLE learning_cell_goals ADD COLUMN uses_goal_materials INTEGER NOT NULL DEFAULT 0 CHECK(uses_goal_materials IN (0,1));
        ALTER TABLE learning_cell_goal_questions ADD COLUMN level TEXT CHECK(level IN ('L1','L2','L3'));
        ALTER TABLE bank_questions ADD COLUMN workspace_cell_id TEXT;
        CREATE TABLE learning_cell_goal_materials (
          cell_id TEXT NOT NULL, cell_version INTEGER NOT NULL, goal_id TEXT NOT NULL, item_id TEXT NOT NULL,
          PRIMARY KEY(cell_id,cell_version,goal_id,item_id),
          FOREIGN KEY(cell_id,cell_version,goal_id) REFERENCES learning_cell_goals(cell_id,cell_version,goal_id) ON DELETE CASCADE,
          FOREIGN KEY(cell_id,cell_version,item_id) REFERENCES learning_cell_materials(cell_id,cell_version,item_id) ON DELETE CASCADE
        ) STRICT;
        CREATE VIEW learning_current_bank_versions AS
          SELECT v.* FROM bank_question_versions v JOIN bank_questions b ON b.id=v.question_id
          WHERE b.workspace_cell_id IS NULL AND v.version=(SELECT MAX(previous.version)
            FROM bank_question_versions previous WHERE previous.question_id=v.question_id)
          UNION ALL
          SELECT v.* FROM learning_cells c JOIN learning_cell_goal_questions q
            ON q.cell_id=c.id AND q.cell_version=c.current_version
          JOIN bank_questions b ON b.id=q.question_id AND b.workspace_cell_id=c.id
          JOIN bank_question_versions v ON v.question_id=q.question_id AND v.version=q.question_version
          WHERE c.archived_at IS NULL;`);
    },
  },
  {
    version: 76,
    name: "Аудитории назначения и библиотеки обучающей ячейки",
    apply(db) {
      const key = field => {
        const whitespace = [9,10,13,160].reduce((sql,code)=>`replace(${sql},char(${code}),' ')`,field);
        const folded = Array.from("АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ").reduce(
          (sql,letter)=>`replace(${sql},'${letter}','${letter.toLowerCase()}')`,`lower(trim(${whitespace}))`);
        return Array.from({length:8}).reduce(sql=>`replace(${sql},'  ',' ')`,folded);
      };
      db.exec(`ALTER TABLE learning_cell_versions ADD COLUMN distribution_json TEXT CHECK(json_valid(distribution_json));
        CREATE TABLE hr_positions (
          id TEXT PRIMARY KEY,
          source_key TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL
        ) STRICT;
        ALTER TABLE employees ADD COLUMN position_id TEXT REFERENCES hr_positions(id) ON DELETE RESTRICT;
        INSERT INTO hr_positions(id,source_key,name)
          SELECT lower(hex(randomblob(16))),${key("position_title")},MIN(trim(position_title)) FROM employees
          WHERE ${key("position_title")}<>'' GROUP BY ${key("position_title")};
        UPDATE employees SET position_id=(SELECT id FROM hr_positions WHERE source_key=${key("employees.position_title")})
          WHERE ${key("position_title")}<>'';
        CREATE INDEX ix_employees_position_active ON employees(position_id) WHERE employment_status='active';`);
      for (const [name,event] of [["insert","INSERT"],["update","UPDATE OF position_title"]]) {
        db.exec(`CREATE TRIGGER hr_position_employee_${name} AFTER ${event} ON employees BEGIN
          INSERT INTO hr_positions(id,source_key,name)
            SELECT lower(hex(randomblob(16))),${key("NEW.position_title")},trim(NEW.position_title)
            WHERE ${key("NEW.position_title")}<>'' ON CONFLICT(source_key) DO NOTHING;
          UPDATE employees SET position_id=(SELECT id FROM hr_positions WHERE source_key=${key("NEW.position_title")})
            WHERE id=NEW.id;
        END;`);
      }
    },
  },
  {
    version: 77,
    name: "Номер учебной версии ячейки",
    apply(db) {
      db.exec(`ALTER TABLE learning_cell_versions ADD COLUMN training_version INTEGER CHECK(training_version>0);
        UPDATE learning_cell_versions SET training_version=version WHERE published_at IS NOT NULL;`);
    },
  },
  {
    version: 78,
    name: "Позиция просмотра учебного материала",
    apply(db) {
      db.exec(`ALTER TABLE learning_cell_material_study ADD COLUMN viewer_position INTEGER CHECK(viewer_position>=0);
        ALTER TABLE material_study_views ADD COLUMN viewer_position INTEGER CHECK(viewer_position>=0);
        ALTER TABLE scorm_launches ADD COLUMN viewer_resume_sco_id TEXT;`);
    },
  },
  {
    version: 79,
    name: "Перенос стандартных категорий ячеек в справочник",
    apply(db) {
      const defaults = ["Стандарты обслуживания","Инструкции","Базовые знания","Ассортимент","Корпоративная культура"];
      const legacy = db.prepare("SELECT DISTINCT category FROM learning_cell_versions WHERE category<>'' ORDER BY category DESC")
        .all().map(row=>row.category);
      const insert = db.prepare("INSERT OR IGNORE INTO learning_cell_categories(normalized,name) VALUES(?,?)");
      for (const value of [...defaults,...legacy]) {
        const name = value.trim().replace(/\s+/gu," ");
        if (name) insert.run(name.toLocaleLowerCase("ru"),name);
      }
    },
  },
  {
    version: 80,
    name: "Очередь адаптивного видео",
    apply(db) {
      db.exec(`CREATE TABLE learning_video_jobs (
        version_id TEXT PRIMARY KEY REFERENCES library_versions(id) ON DELETE CASCADE,
        state TEXT NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','processing','ready','error')),
        generation TEXT UNIQUE,
        lease_until INTEGER,
        bytes INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT;
      CREATE INDEX learning_video_jobs_queue ON learning_video_jobs(state,updated_at,version_id);`);
    },
  },
  {
    version: 81,
    name: "Цвет категорий учебных ячеек",
    apply(db) {
      db.exec("ALTER TABLE learning_cell_categories ADD COLUMN color TEXT " +
        "CHECK(color IS NULL OR (length(color)=7 AND substr(color,1,1)='#' AND substr(color,2) NOT GLOB '*[^0-9A-F]*'))");
    },
  },
  {
    version: 82,
    name: "Палитра категорий и компактные видео",
    apply(db) {
      const insert = db.prepare("INSERT OR IGNORE INTO learning_cell_categories(normalized,name) VALUES(?,?)");
      for (const {category} of db.prepare(`SELECT DISTINCT v.category FROM learning_cell_versions v JOIN learning_cells c ON c.id=v.cell_id
        WHERE v.category<>'' AND (v.version=c.current_version OR v.published_at IS NULL) ORDER BY v.category`).all()) {
        const name = categoryName(category);
        if (name) insert.run(categoryKey(name),name);
      }
      const used = db.prepare("SELECT color FROM learning_cell_categories WHERE color IS NOT NULL").all().map(row=>row.color);
      const save = db.prepare("UPDATE learning_cell_categories SET color=? WHERE normalized=?");
      for (const {normalized} of db.prepare("SELECT normalized FROM learning_cell_categories WHERE color IS NULL ORDER BY normalized").all()) {
        const color = nextCategoryColor(used);
        save.run(color,normalized);
        used.push(color);
      }
      db.exec(`ALTER TABLE learning_video_jobs ADD COLUMN compact_profile TEXT
          CHECK(compact_profile IN ('auto','detail'));
        ALTER TABLE learning_video_jobs ADD COLUMN retired_storage_key TEXT;
        ALTER TABLE learning_video_jobs ADD COLUMN retired_video_meta TEXT CHECK(json_valid(retired_video_meta));
        ALTER TABLE learning_video_jobs ADD COLUMN retired_at INTEGER;`);
    },
  },
  {
    version: 83,
    name: "One low-bandwidth rendition for compact learning videos",
    apply(db) {
      db.exec(`ALTER TABLE learning_video_jobs ADD COLUMN compact_hls INTEGER NOT NULL DEFAULT 0 CHECK(compact_hls IN (0,1));
        UPDATE learning_video_jobs SET state='waiting',generation=NULL,bytes=0
        WHERE compact_profile IS NOT NULL AND state='ready';`);
    },
  },
  {
    version: 84,
    name: "Индивидуальные просмотры новостей",
    apply(db) {
      db.exec(`CREATE TABLE portal_news_views (
        news_id TEXT NOT NULL REFERENCES portal_news(id) ON DELETE RESTRICT,
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
        viewed_at TEXT NOT NULL,
        PRIMARY KEY(news_id,employee_id)
      ) STRICT`);
    },
  },
  {
    version: 85,
    name: "Реакции на новости",
    apply(db) {
      db.exec(`CREATE TABLE portal_news_reactions (
        news_id TEXT NOT NULL REFERENCES portal_news(id) ON DELETE RESTRICT,
        employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL,
        PRIMARY KEY(news_id,employee_id)
      ) STRICT`);
    },
  },
  {
    version: 86,
    name: "Редактор, аудитория и расписание новостей",
    apply(db) {
      db.exec(`ALTER TABLE portal_news ADD COLUMN article_json TEXT CHECK(json_valid(article_json));
        ALTER TABLE portal_news ADD COLUMN audience_json TEXT CHECK(json_valid(audience_json));
        ALTER TABLE portal_news ADD COLUMN cover_id TEXT;
        ALTER TABLE portal_news ADD COLUMN cover_x INTEGER NOT NULL DEFAULT 50;
        ALTER TABLE portal_news ADD COLUMN cover_y INTEGER NOT NULL DEFAULT 50;
        ALTER TABLE portal_news ADD COLUMN scheduled_at TEXT;
        ALTER TABLE portal_news ADD COLUMN expires_at TEXT;
        ALTER TABLE portal_news ADD COLUMN pinned_until TEXT;
        CREATE TABLE portal_news_assets (
          news_id TEXT NOT NULL REFERENCES portal_news(id) ON DELETE CASCADE,
          id TEXT NOT NULL,
          name TEXT NOT NULL,
          media_type TEXT NOT NULL,
          data BLOB NOT NULL,
          PRIMARY KEY(news_id,id)
        ) STRICT;
        CREATE INDEX ix_news_published_schedule ON portal_news(status,published_at);`);
    },
  },
  {
    version: 87,
    name: "Срочное назначение учебной ячейки",
    apply(db) {
      db.exec("ALTER TABLE learning_cell_versions ADD COLUMN urgent_launch INTEGER NOT NULL DEFAULT 0 CHECK(urgent_launch IN (0,1))");
    },
  },
];

export function migratePortal(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);
  const rebuild = db.prepare("SELECT count(*) AS n FROM schema_migrations WHERE version IN (56,68)").get().n<2;
  const fkEnabled = db.prepare("PRAGMA foreign_keys").get().foreign_keys;
  // Rebuilding referenced tables must not trigger cascades on the preserved child rows.
  if (rebuild && fkEnabled) db.exec("PRAGMA foreign_keys=OFF");
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      const applied = new Set(db.prepare("SELECT version FROM schema_migrations").all().map(row => row.version));
      if ([...applied].some(version => !migrations.some(migration => migration.version === version))) {
        throw new Error("Версия схемы БД новее этой сборки портала.");
      }
      for (const { version, name, apply } of migrations) {
        if (applied.has(version)) continue;
        apply(db);
        db.prepare("INSERT INTO schema_migrations(version,name,applied_at) VALUES(?,?,?)")
          .run(version, name, new Date().toISOString());
      }
      if (rebuild && fkEnabled && db.prepare("PRAGMA foreign_key_check").get()) {
        throw new Error("Нарушена целостность связей при обновлении схемы портала.");
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    if (rebuild && fkEnabled) db.exec("PRAGMA foreign_keys=ON");
  }
}
