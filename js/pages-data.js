// Responses generated from the synthetic employee portal.
export default {
  "snapshot": {
    "/api/auth/me": {
      "authenticated": true,
      "employee": {
        "id": "demo-employee",
        "employeeNumber": "DEMO-1",
        "fullName": "Тестовый сотрудник",
        "positionTitle": "Сотрудник магазина",
        "hireDate": null,
        "birthDate": null,
        "orgUnitId": "demo-team",
        "orgUnitName": "Команда RubyMarket",
        "avatar": null,
        "roles": []
      }
    },
    "/api/modules": {
      "motivationEnabled": true
    },
    "/api/portal/dashboard": {
      "learning": {
        "total": 1,
        "completed": 0,
        "overdue": 0,
        "upcoming": [
          {
            "id": "pages-learning-assignment",
            "status": "assigned",
            "dueAt": "2026-12-30T10:38:38.721Z",
            "type": "route",
            "title": "Сервис в магазине",
            "version": 1,
            "progress": 0,
            "isOverdue": 0
          }
        ]
      },
      "knowledge": {
        "formulaVersion": 1,
        "total": 0,
        "counts": {
          "unassessed": 0,
          "needsPractice": 0,
          "practicing": 0,
          "retained": 0
        },
        "value": null
      },
      "coverage": {
        "total": 1,
        "studied": 0,
        "value": 0
      },
      "weeklyLearning": {
        "total": 0,
        "completed": 0,
        "discipline": {
          "formulaVersion": 2,
          "blocks": 0,
          "onTime": 0,
          "weeks": 0,
          "fullWeeks": 0,
          "value": null,
          "from": "2026-09-27T19:00:00.000Z",
          "until": "2026-12-20T19:00:00.000Z"
        },
        "hasPendingMain": false,
        "hasCarried": false,
        "paused": false
      },
      "recommendations": [],
      "tasks": {
        "total": 1,
        "completed": 0,
        "open": 1,
        "underReview": 0,
        "overdue": 0
      },
      "salesKpi": {
        "status": "missing"
      },
      "salesKpiUnits": [],
      "salesKpiSelected": null,
      "library": {
        "recent": [
          {
            "id": "demo-material",
            "title": "Памятка по выдаче заказа",
            "description": "",
            "category": "Сервис",
            "tags": [],
            "status": "published",
            "visibility": "company",
            "orgUnitId": null,
            "version": 1,
            "publishedAt": "2026-12-23T10:38:38.721Z",
            "kind": "file"
          }
        ],
        "pendingCount": 0
      },
      "motivation": {
        "balance": 125
      },
      "news": [
        {
          "id": "a1111111-1111-4111-8111-111111111111",
          "title": "Добро пожаловать в RubyMarket",
          "body": "Откройте «Мой день», чтобы увидеть актуальные задачи. Учебные материалы собраны в библиотеке.",
          "publishedAt": "2026-12-23T10:38:38.721Z",
          "importance": "regular",
          "dueAt": null,
          "acknowledgedAt": null,
          "viewedAt": null,
          "reacted": false,
          "reactionCount": 0,
          "pinned": false,
          "expired": false,
          "cover": null
        },
        {
          "id": "a2222222-2222-4222-8222-222222222222",
          "title": "Новая памятка по выдаче заказа",
          "body": "Проверьте порядок действий в ячейке «Выдача интернет-заказа» и пройдите тест.",
          "publishedAt": "2026-12-23T10:38:38.721Z",
          "importance": "regular",
          "dueAt": null,
          "acknowledgedAt": null,
          "viewedAt": null,
          "reacted": false,
          "reactionCount": 0,
          "pinned": false,
          "expired": false,
          "cover": null
        }
      ],
      "calendar": {
        "today": "2026-12-23",
        "personal": false,
        "greeting": null,
        "birthdays": [
          "Демо-коллега"
        ],
        "birthdayCount": 1,
        "holidays": []
      },
      "services": {
        "leave": null,
        "assets": null
      },
      "team": null,
      "admin": null,
      "asOf": "2026-12-23T10:38:38.943Z",
      "timeZone": "Asia/Almaty",
      "feed": {
        "version": 1,
        "policyRevision": 0,
        "critical": [],
        "groups": [
          {
            "id": "notifications",
            "priority": 2,
            "total": 1,
            "items": [
              {
                "id": "notifications:unread",
                "sourceId": "unread",
                "group": "notifications",
                "type": "notification",
                "title": "Непрочитанные уведомления · 2",
                "description": "",
                "occurredAt": "2026-12-23T10:38:38.878Z",
                "dueAt": null,
                "expiresAt": null,
                "status": "visible",
                "action": {
                  "view": "notifications"
                },
                "unread": 2,
                "priority": 2,
                "order": 0
              }
            ]
          },
          {
            "id": "news",
            "priority": 2,
            "total": 2,
            "items": [
              {
                "id": "news:a1111111-1111-4111-8111-111111111111",
                "sourceId": "a1111111-1111-4111-8111-111111111111",
                "group": "news",
                "type": "news",
                "title": "Добро пожаловать в RubyMarket",
                "description": "Откройте «Мой день», чтобы увидеть актуальные задачи. Учебные материалы собраны в библиотеке.",
                "occurredAt": "2026-12-23T10:38:38.721Z",
                "dueAt": null,
                "expiresAt": "2027-01-22T10:38:38.721Z",
                "status": "visible",
                "action": {
                  "view": "home",
                  "newsId": "a1111111-1111-4111-8111-111111111111"
                },
                "acknowledgedAt": null,
                "viewedAt": null,
                "reacted": false,
                "reactionCount": 0,
                "priority": 2,
                "order": 1
              },
              {
                "id": "news:a2222222-2222-4222-8222-222222222222",
                "sourceId": "a2222222-2222-4222-8222-222222222222",
                "group": "news",
                "type": "news",
                "title": "Новая памятка по выдаче заказа",
                "description": "Проверьте порядок действий в ячейке «Выдача интернет-заказа» и пройдите тест.",
                "occurredAt": "2026-12-23T10:38:38.721Z",
                "dueAt": null,
                "expiresAt": "2027-01-22T10:38:38.721Z",
                "status": "visible",
                "action": {
                  "view": "home",
                  "newsId": "a2222222-2222-4222-8222-222222222222"
                },
                "acknowledgedAt": null,
                "viewedAt": null,
                "reacted": false,
                "reactionCount": 0,
                "priority": 2,
                "order": 2
              }
            ]
          },
          {
            "id": "learning",
            "priority": 2,
            "total": 1,
            "items": [
              {
                "id": "learning:pages-learning-assignment",
                "sourceId": "pages-learning-assignment",
                "group": "learning",
                "type": "learning_new",
                "title": "Сервис в магазине",
                "description": "",
                "occurredAt": "2026-12-23T10:38:38.721Z",
                "dueAt": "2026-12-30T10:38:38.721Z",
                "expiresAt": null,
                "status": "assigned",
                "action": {
                  "view": "learning",
                  "assignmentId": "pages-learning-assignment"
                },
                "progress": 0,
                "onboarding": false,
                "voluntary": false,
                "unavailableForMyDay": false,
                "priority": 2,
                "order": 3
              }
            ]
          },
          {
            "id": "tasks",
            "priority": 2,
            "total": 1,
            "items": [
              {
                "id": "tasks:a3333333-3333-4333-8333-333333333333",
                "sourceId": "a3333333-3333-4333-8333-333333333333",
                "group": "tasks",
                "type": "task_open",
                "title": "Подготовка к смене",
                "description": "",
                "occurredAt": "2026-12-23T10:38:38.721Z",
                "dueAt": "2026-12-30T10:38:38.721Z",
                "expiresAt": null,
                "status": "assigned",
                "action": {
                  "view": "tasks",
                  "assignmentId": "a3333333-3333-4333-8333-333333333333"
                },
                "priority": 2,
                "order": 4
              }
            ]
          },
          {
            "id": "library",
            "priority": 3,
            "total": 1,
            "items": [
              {
                "id": "library:demo-material",
                "sourceId": "demo-material",
                "group": "library",
                "type": "library_new",
                "title": "Памятка по выдаче заказа",
                "description": "",
                "occurredAt": "2026-12-23T10:38:38.721Z",
                "dueAt": null,
                "expiresAt": "2027-01-22T10:38:38.721Z",
                "status": "published",
                "action": {
                  "view": "library",
                  "materialId": "demo-material",
                  "materialVersion": 1
                },
                "priority": 3,
                "order": 5
              }
            ]
          },
          {
            "id": "motivation",
            "priority": 4,
            "total": 1,
            "items": [
              {
                "id": "motivation:balance",
                "sourceId": "balance",
                "group": "motivation",
                "type": "motivation",
                "title": "Доступно баллов: 125",
                "description": "",
                "occurredAt": null,
                "dueAt": null,
                "expiresAt": null,
                "status": "visible",
                "action": {
                  "view": "motivation"
                },
                "priority": 4,
                "order": 6
              }
            ]
          }
        ],
        "moreLearning": [],
        "shortcuts": [
          {
            "view": "learning",
            "label": "Моё обучение"
          },
          {
            "view": "library",
            "label": "Поиск в библиотеке"
          }
        ],
        "myDay": [
          {
            "id": "learning:pages-learning-assignment",
            "sourceId": "pages-learning-assignment",
            "group": "learning",
            "type": "learning_new",
            "title": "Сервис в магазине",
            "description": "",
            "occurredAt": "2026-12-23T10:38:38.721Z",
            "dueAt": "2026-12-30T10:38:38.721Z",
            "expiresAt": null,
            "status": "assigned",
            "action": {
              "view": "learning",
              "assignmentId": "pages-learning-assignment"
            },
            "progress": 0,
            "onboarding": false,
            "voluntary": false,
            "unavailableForMyDay": false,
            "timing": "upcoming"
          },
          {
            "id": "tasks:a3333333-3333-4333-8333-333333333333",
            "sourceId": "a3333333-3333-4333-8333-333333333333",
            "group": "tasks",
            "type": "task_open",
            "title": "Подготовка к смене",
            "description": "",
            "occurredAt": "2026-12-23T10:38:38.721Z",
            "dueAt": "2026-12-30T10:38:38.721Z",
            "expiresAt": null,
            "status": "assigned",
            "action": {
              "view": "tasks",
              "assignmentId": "a3333333-3333-4333-8333-333333333333"
            },
            "timing": "upcoming"
          }
        ]
      },
      "newsShowcase": [
        {
          "id": "a1111111-1111-4111-8111-111111111111",
          "title": "Добро пожаловать в RubyMarket",
          "body": "Откройте «Мой день», чтобы увидеть актуальные задачи. Учебные материалы собраны в библиотеке.",
          "publishedAt": "2026-12-23T10:38:38.721Z",
          "importance": "regular",
          "dueAt": null,
          "acknowledgedAt": null,
          "viewedAt": null,
          "reacted": false,
          "reactionCount": 0,
          "pinned": false,
          "expired": false,
          "cover": null
        },
        {
          "id": "a2222222-2222-4222-8222-222222222222",
          "title": "Новая памятка по выдаче заказа",
          "body": "Проверьте порядок действий в ячейке «Выдача интернет-заказа» и пройдите тест.",
          "publishedAt": "2026-12-23T10:38:38.721Z",
          "importance": "regular",
          "dueAt": null,
          "acknowledgedAt": null,
          "viewedAt": null,
          "reacted": false,
          "reactionCount": 0,
          "pinned": false,
          "expired": false,
          "cover": null
        }
      ],
      "weeklyRubyEarned": 0,
      "hasLibraryContent": false
    },
    "/api/portal/news": {
      "news": [
        {
          "id": "a1111111-1111-4111-8111-111111111111",
          "title": "Добро пожаловать в RubyMarket",
          "body": "Откройте «Мой день», чтобы увидеть актуальные задачи. Учебные материалы собраны в библиотеке.",
          "publishedAt": "2026-12-23T10:38:38.721Z",
          "importance": "regular",
          "dueAt": null,
          "acknowledgedAt": null,
          "viewedAt": null,
          "reacted": false,
          "reactionCount": 0,
          "pinned": false,
          "expired": false,
          "cover": null
        },
        {
          "id": "a2222222-2222-4222-8222-222222222222",
          "title": "Новая памятка по выдаче заказа",
          "body": "Проверьте порядок действий в ячейке «Выдача интернет-заказа» и пройдите тест.",
          "publishedAt": "2026-12-23T10:38:38.721Z",
          "importance": "regular",
          "dueAt": null,
          "acknowledgedAt": null,
          "viewedAt": null,
          "reacted": false,
          "reactionCount": 0,
          "pinned": false,
          "expired": false,
          "cover": null
        }
      ],
      "offset": 0,
      "hasMore": false
    },
    "/api/portal/news?archive=1&offset=0": {
      "news": [
        {
          "id": "a1111111-1111-4111-8111-111111111111",
          "title": "Добро пожаловать в RubyMarket",
          "body": "Откройте «Мой день», чтобы увидеть актуальные задачи. Учебные материалы собраны в библиотеке.",
          "publishedAt": "2026-12-23T10:38:38.721Z",
          "importance": "regular",
          "dueAt": null,
          "acknowledgedAt": null,
          "viewedAt": null,
          "reacted": false,
          "reactionCount": 0,
          "pinned": false,
          "expired": false,
          "cover": null
        },
        {
          "id": "a2222222-2222-4222-8222-222222222222",
          "title": "Новая памятка по выдаче заказа",
          "body": "Проверьте порядок действий в ячейке «Выдача интернет-заказа» и пройдите тест.",
          "publishedAt": "2026-12-23T10:38:38.721Z",
          "importance": "regular",
          "dueAt": null,
          "acknowledgedAt": null,
          "viewedAt": null,
          "reacted": false,
          "reactionCount": 0,
          "pinned": false,
          "expired": false,
          "cover": null
        }
      ],
      "offset": 0,
      "hasMore": false
    },
    "/api/portal/profile": {
      "employee": {
        "id": "demo-employee",
        "employeeNumber": "DEMO-1",
        "fullName": "Тестовый сотрудник",
        "positionTitle": "Сотрудник магазина",
        "hireDate": null,
        "birthDate": null,
        "orgUnitId": "demo-team",
        "orgUnitName": "Команда RubyMarket",
        "avatar": null,
        "roles": []
      },
      "login": "test",
      "email": null,
      "canChangePassword": true,
      "avatars": [
        {
          "id": "ruby",
          "label": "Рубин",
          "symbol": "💎"
        },
        {
          "id": "star",
          "label": "Звезда",
          "symbol": "⭐"
        },
        {
          "id": "leaf",
          "label": "Лист",
          "symbol": "🌿"
        },
        {
          "id": "spark",
          "label": "Искра",
          "symbol": "✨"
        },
        {
          "id": "sun",
          "label": "Солнце",
          "symbol": "☀️"
        },
        {
          "id": "book",
          "label": "Книга",
          "symbol": "📚"
        }
      ],
      "achievements": [],
      "title": null
    },
    "/api/portal/profile/services": {
      "leave": null,
      "assets": null,
      "payroll": {
        "available": false,
        "documents": []
      }
    },
    "/api/portal/notifications/summary": {
      "unread": 2,
      "birthdayPending": false
    },
    "/api/portal/notifications?offset=0": {
      "unread": 2,
      "preferences": {
        "learning": true,
        "library_review": true,
        "tasks": true,
        "competition": true,
        "auction": true,
        "reward": true,
        "campaign": true,
        "point_transfer": true,
        "peer_thanks": true,
        "achievement": true,
        "learning_report": true,
        "birthday_personal": true,
        "birthday_team": true,
        "birthday_greeting": true,
        "birthday_animation": true,
        "holiday": true,
        "birthday_share": true
      },
      "next": null,
      "items": [
        {
          "id": "d1bac94d13cf83cd3cedd7d1c990ce5930f3b5f5ba3a3b5c6197f4d1ac0cd17b",
          "category": "birthday_team",
          "title": "Дни рождения коллег",
          "body": "Демо-коллега",
          "delivered_at": "2026-12-23T10:38:38.878Z",
          "read_at": null,
          "view": "news"
        },
        {
          "id": "2bfaff0630d3825a70c1a35d167f46097dda9302b561f3512eff788e754d098e",
          "category": "learning",
          "title": "Вам назначено обучение",
          "body": "Сервис в магазине",
          "delivered_at": "2026-12-23T10:38:38.721Z",
          "read_at": null,
          "view": "learning",
          "learningAssignmentId": "pages-learning-assignment"
        }
      ]
    },
    "/api/portal/calendar/birthdays?offset=0&view=company": {
      "enabled": true,
      "horizonDays": 14,
      "audience": "company",
      "companyAvailable": true,
      "items": [
        {
          "id": "demo-colleague",
          "name": "Демо-коллега",
          "day": 23,
          "month": 12,
          "department": "Команда RubyMarket",
          "position": "Наставник",
          "today": true,
          "self": false,
          "canGreet": false,
          "greeted": false,
          "avatar": null
        }
      ],
      "total": 1,
      "nextOffset": null
    },
    "/api/portal/calendar/birthdays?offset=0&view=unit": {
      "enabled": true,
      "horizonDays": 14,
      "audience": "unit",
      "companyAvailable": true,
      "items": [
        {
          "id": "demo-colleague",
          "name": "Демо-коллега",
          "day": 23,
          "month": 12,
          "department": "Команда RubyMarket",
          "position": "Наставник",
          "today": true,
          "self": false,
          "canGreet": false,
          "greeted": false,
          "avatar": null
        }
      ],
      "total": 1,
      "nextOffset": null
    },
    "/api/portal/thanks": {
      "items": [],
      "next": null,
      "total": 0,
      "enabled": true,
      "teamEnabled": true,
      "transferEnabled": false,
      "maxPerDay": 10
    },
    "/api/portal/tasks?offset=0": {
      "items": [
        {
          "id": "a3333333-3333-4333-8333-333333333333",
          "task_id": "demo-practice",
          "employee_id": "demo-employee",
          "assigned_at": "2026-12-23T10:38:38.721Z",
          "status": "assigned",
          "current_submission_id": null,
          "awarded_points": 0,
          "title": "Подготовка к смене",
          "task_status": "published",
          "due_at": "2026-12-30T10:38:38.721Z",
          "submitted_at": null,
          "full_name": "Тестовый сотрудник",
          "org_name": "Команда RubyMarket",
          "exclusion_reason": null,
          "weekly_case": 0
        }
      ],
      "next": null,
      "canReview": false
    },
    "/api/portal/tasks/assignments/a3333333-3333-4333-8333-333333333333": {
      "assignment": {
        "id": "a3333333-3333-4333-8333-333333333333",
        "task_id": "demo-practice",
        "employee_id": "demo-employee",
        "assigned_at": "2026-12-23T10:38:38.721Z",
        "status": "assigned",
        "current_submission_id": null,
        "awarded_points": 0,
        "title": "Подготовка к смене",
        "task_status": "published",
        "due_at": "2026-12-30T10:38:38.721Z",
        "submitted_at": null,
        "full_name": "Тестовый сотрудник",
        "org_name": "Команда RubyMarket",
        "exclusion_reason": null,
        "weekly_case": 0,
        "instructions": "Напишите три действия, которые вы выполните перед открытием магазина.",
        "photo_required": 0,
        "reward_points": 0,
        "success_criteria": null,
        "review_note": null
      },
      "history": []
    },
    "/api/portal/recommendations": {
      "recommendations": []
    },
    "/api/learning/assignments": {
      "assignments": [
        {
          "id": "pages-learning-assignment",
          "course_id": "demo-course",
          "course_version": 1,
          "trigger_type": "manual",
          "assigned_at": "2026-12-23T10:38:38.721Z",
          "due_at": "2026-12-30T10:38:38.721Z",
          "status": "assigned",
          "completed_at": null,
          "self_started": 0,
          "course_type": "route",
          "title": "Сервис в магазине",
          "description": "Прочитайте памятку и ответьте на один вопрос.",
          "progress_percent": 0,
          "learning_started_at": null,
          "urgent": 0,
          "assessments": [
            {
              "id": "demo-quiz",
              "version": 1,
              "title": "Проверка по выдаче заказа",
              "required": true,
              "maxAttempts": 3,
              "passScore": 80,
              "completed": false
            }
          ]
        }
      ]
    },
    "/api/learning/profile": {
      "knowledge": {
        "formulaVersion": 1,
        "total": 0,
        "counts": {
          "unassessed": 0,
          "needsPractice": 0,
          "practicing": 0,
          "retained": 0
        },
        "value": null,
        "goals": []
      },
      "discipline": {
        "formulaVersion": 2,
        "blocks": 0,
        "onTime": 0,
        "weeks": 0,
        "fullWeeks": 0,
        "value": null,
        "from": "2026-09-27T19:00:00.000Z",
        "until": "2026-12-20T19:00:00.000Z",
        "streak": 0
      },
      "currentWeek": {
        "completed": 0,
        "total": 0,
        "start": "2026-12-21"
      },
      "categories": [],
      "coverage": {
        "total": 1,
        "studied": 0,
        "value": 0,
        "topics": [
          {
            "id": "demo-cell",
            "title": "Выдача интернет-заказа",
            "version": 1,
            "studiedAt": null
          }
        ]
      },
      "history": [
        {
          "weekStart": "2026-12-21",
          "capturedAt": "2026-12-23T10:38:38.874Z",
          "knowledge": {
            "formulaVersion": 1,
            "total": 0,
            "counts": {
              "unassessed": 0,
              "needsPractice": 0,
              "practicing": 0,
              "retained": 0
            },
            "value": null
          },
          "discipline": {
            "formulaVersion": 2,
            "blocks": 0,
            "onTime": 0,
            "weeks": 0,
            "fullWeeks": 0,
            "value": null,
            "from": "2026-09-27T19:00:00.000Z",
            "until": "2026-12-20T19:00:00.000Z"
          }
        }
      ],
      "stats": {
        "selfCompleted": 0,
        "overdue": 0
      }
    },
    "/api/learning/weekly": {
      "week": {
        "selectionReason": null,
        "start": "2026-12-20T19:00:00.000Z",
        "until": "2026-12-27T19:00:00.000Z",
        "localStart": "2026-12-21",
        "localThrough": "2026-12-27",
        "effectiveUntil": "2026-12-27T19:00:00.000Z",
        "blocks": [],
        "review": null,
        "practice": null,
        "total": 0,
        "completed": 0,
        "carried": [],
        "hasCarried": false,
        "pendingMain": null,
        "paused": false
      },
      "discipline": {
        "formulaVersion": 2,
        "blocks": 0,
        "onTime": 0,
        "weeks": 0,
        "fullWeeks": 0,
        "value": null,
        "from": "2026-09-27T19:00:00.000Z",
        "until": "2026-12-20T19:00:00.000Z"
      }
    },
    "/api/learning/weekly/history": {
      "packages": [],
      "nextBefore": null
    },
    "/api/learning/self-study": {
      "items": [],
      "nextOffset": null,
      "previousOffset": null
    },
    "/api/learning/certificates?offset=0": {
      "entries": [],
      "nextOffset": null
    },
    "/api/library/cells": {
      "viewMode": "shelves",
      "groups": [
        {
          "key": "сервис",
          "title": "Сервис",
          "cells": [
            {
              "id": "demo-cell",
              "type": "cell",
              "version": 1,
              "title": "Выдача интернет-заказа",
              "description": "Порядок передачи заказа гостю.",
              "category": "Сервис",
              "subgroup": "",
              "tags": [],
              "hasTest": false,
              "coverUrl": null,
              "materials": [
                {
                  "id": "demo-material",
                  "version": 1,
                  "title": "Памятка по выдаче заказа",
                  "kind": "file",
                  "mediaType": "text/html",
                  "description": "",
                  "category": "Сервис",
                  "tags": [],
                  "purpose": "main",
                  "studyFormat": null
                }
              ],
              "categoryColor": null,
              "studyStatus": null
            }
          ]
        }
      ]
    },
    "/api/library/requirements": {
      "requirements": []
    },
    "/api/library/items": {
      "items": [
        {
          "id": "demo-material",
          "title": "Памятка по выдаче заказа",
          "description": "",
          "category": "Сервис",
          "tags": [],
          "status": "published",
          "visibility": "company",
          "orgUnitId": null,
          "version": 1,
          "publishedAt": "2026-12-23T10:38:38.721Z",
          "kind": "file"
        }
      ],
      "total": 1,
      "offset": 0,
      "requirements": [],
      "categories": [
        "Сервис"
      ],
      "tags": []
    },
    "/api/motivation/summary": {
      "balance": 125,
      "ledger": [
        {
          "id": "demo-ruby",
          "delta": 125,
          "balance_after": 125,
          "event_type": "demo.seed",
          "description": "Приветственные Ruby",
          "occurred_at": "2026-12-23T10:38:38.721Z"
        }
      ],
      "rewards": [],
      "redemptions": [],
      "showPointTransfers": false
    },
    "/api/motivation/auctions": {
      "auctions": [],
      "balance": 125,
      "next": null
    },
    "/api/motivation/competitions": {
      "competitions": []
    },
    "/api/motivation/campaigns": {
      "campaigns": [],
      "next": null,
      "previous": null
    },
    "/api/motivation/transfers": {
      "items": [],
      "next": null,
      "enabled": false,
      "maxPerTransfer": 0,
      "maxPerDay": 0,
      "balance": 125,
      "sentToday": 0
    },
    "/api/portal/calendar": {
      "today": "2026-12-23",
      "personal": false,
      "greeting": null,
      "birthdays": [
        "Демо-коллега"
      ],
      "birthdayCount": 1,
      "holidays": []
    },
    "/api/portal/kpi": {
      "status": "missing"
    },
    "/api/portal/news/a1111111-1111-4111-8111-111111111111": {
      "id": "a1111111-1111-4111-8111-111111111111",
      "title": "Добро пожаловать в RubyMarket",
      "body": "Откройте «Мой день», чтобы увидеть актуальные задачи. Учебные материалы собраны в библиотеке.",
      "publishedAt": "2026-12-23T10:38:38.721Z",
      "importance": "regular",
      "dueAt": null,
      "acknowledgedAt": null,
      "viewedAt": null,
      "reacted": false,
      "reactionCount": 0,
      "pinned": false,
      "expired": false,
      "cover": null,
      "article": null
    },
    "/api/portal/news/a2222222-2222-4222-8222-222222222222": {
      "id": "a2222222-2222-4222-8222-222222222222",
      "title": "Новая памятка по выдаче заказа",
      "body": "Проверьте порядок действий в ячейке «Выдача интернет-заказа» и пройдите тест.",
      "publishedAt": "2026-12-23T10:38:38.721Z",
      "importance": "regular",
      "dueAt": null,
      "acknowledgedAt": null,
      "viewedAt": null,
      "reacted": false,
      "reactionCount": 0,
      "pinned": false,
      "expired": false,
      "cover": null,
      "article": null
    },
    "/api/learning/assignments/pages-learning-assignment": {
      "assignment": {
        "id": "pages-learning-assignment",
        "parentAssignmentId": null,
        "courseId": "demo-course",
        "courseVersion": 1,
        "title": "Сервис в магазине",
        "description": "Прочитайте памятку и ответьте на один вопрос.",
        "metadata": {},
        "courseType": "route",
        "status": "assigned",
        "dueAt": "2026-12-30T10:38:38.721Z",
        "selfStarted": false,
        "repeatStudy": false,
        "certificateSerial": null
      },
      "assessments": [
        {
          "id": "demo-quiz",
          "version": 1,
          "title": "Проверка по выдаче заказа",
          "required": true,
          "maxAttempts": 3,
          "passScore": 80,
          "completed": false,
          "attemptsUsed": 0,
          "attempts": []
        }
      ],
      "materials": [],
      "steps": [
        {
          "step_number": 1,
          "step_type": "library",
          "target_id": "demo-material",
          "target_version": 1,
          "required": 1,
          "library_item_id": "demo-material",
          "library_version": 1,
          "library_title": "Памятка по выдаче заказа",
          "library_kind": "file",
          "library_media_type": "text/html",
          "cell_review_months": null,
          "cell_id": "demo-cell",
          "cell_version": 1,
          "first_step": 1,
          "cell_required": 1,
          "cell_title": "Выдача интернет-заказа",
          "cell_archived_at": null,
          "title": "Памятка по выдаче заказа",
          "mediaType": null,
          "childAssignmentId": null,
          "completed": false,
          "opened": false,
          "confirmed": false,
          "studyFormat": null,
          "cellStudyCredited": false,
          "canCreditCell": false
        },
        {
          "step_number": 2,
          "step_type": "assessment",
          "target_id": "demo-quiz",
          "target_version": 1,
          "required": 1,
          "library_item_id": null,
          "library_version": null,
          "library_title": null,
          "library_kind": null,
          "library_media_type": null,
          "cell_review_months": null,
          "cell_id": null,
          "cell_version": null,
          "first_step": null,
          "cell_required": null,
          "cell_title": null,
          "cell_archived_at": null,
          "title": "Проверка по выдаче заказа",
          "mediaType": null,
          "childAssignmentId": null,
          "completed": false,
          "opened": false,
          "confirmed": false,
          "studyFormat": null,
          "cellStudyCredited": false,
          "canCreditCell": false
        }
      ],
      "progress": 0
    }
  },
  "newsIds": [
    "a1111111-1111-4111-8111-111111111111",
    "a2222222-2222-4222-8222-222222222222"
  ],
  "task": "a3333333-3333-4333-8333-333333333333",
  "assignmentId": "pages-learning-assignment",
  "assessment": {
    "assessment": {
      "id": "demo-quiz",
      "version": 1,
      "title": "Проверка по выдаче заказа",
      "passScore": 80
    },
    "questions": [
      {
        "id": "demo-question",
        "ordinal": 1,
        "prompt": "Что уточнить перед выдачей заказа?",
        "questionType": "single_choice",
        "points": 1,
        "required": true,
        "options": [
          "Номер заказа",
          "Время закрытия магазина"
        ]
      }
    ]
  }
};
