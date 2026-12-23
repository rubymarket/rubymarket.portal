CREATE TABLE custom_role_settings (
  role_id TEXT PRIMARY KEY REFERENCES roles(id) ON DELETE RESTRICT,
  scope_type TEXT CHECK (scope_type IN ('company','region','area','store','department','team')),
  revision INTEGER NOT NULL DEFAULT 1
);

INSERT INTO permissions(id,code,description) VALUES
  ('courses.manage','courses.manage','Курсы, маршруты и учебные материалы'),
  ('tests.manage','tests.manage','Банк вопросов и публикация тестов'),
  ('learning.assign','learning.assign','Индивидуальные и массовые назначения'),
  ('learning.automation','learning.automation','Автоназначения и рекомендации'),
  ('results.read','results.read','Просмотр результатов и ответов на тесты'),
  ('results.correct','results.correct','Корректировка и исключение попыток'),
  ('reports.read','reports.read','Отчёты по обучению, экспорт и расписание'),
  ('library.manage','library.manage','Управление библиотекой'),
  ('tasks.manage','tasks.manage','Публикация заданий и проверка ответов'),
  ('certificates.manage','certificates.manage','Выдача и отзыв сертификатов'),
  ('news.manage','news.manage','Публикация новостей'),
  ('calendar.manage','calendar.manage','Управление корпоративным календарём'),
  ('rewards.catalog','rewards.catalog','Каталог наград и остатки'),
  ('rewards.orders','rewards.orders','Обработка и история заявок на награды'),
  ('motivation.auctions','motivation.auctions','Управление аукционами'),
  ('motivation.competitions','motivation.competitions','Управление соревнованиями'),
  ('motivation.rules','motivation.rules','Правила начисления и ручные начисления')
ON CONFLICT(code) DO NOTHING;

CREATE TABLE scoped_role_rules_next (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  role_code TEXT NOT NULL CHECK(role_code IN ('store_manager','area_manager','regional_manager') OR substr(role_code,1,7)='custom_'),
  position_title TEXT NOT NULL,
  org_unit_id TEXT REFERENCES org_units(id) ON DELETE RESTRICT,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  revision INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO scoped_role_rules_next SELECT * FROM scoped_role_rules;
DROP TABLE scoped_role_rules;
ALTER TABLE scoped_role_rules_next RENAME TO scoped_role_rules;
