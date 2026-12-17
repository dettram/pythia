# BI-контур Pythia (B0)

> Детерминированный BI-слой над **read-only** данными компании: семантический слой metrics-as-code, вопрос словами и структурный запрос → параметризованный SQL → число с provenance или честный отказ. Архитектура — ADR-020/021 в лаборатории; здесь — как подключить свои данные и вызывать API.

## Что уже есть в B0

- Отдельная подграфа **`bi`** (порт `4008`), добавленная в шлюз после проверки на своём порту. Публичные `oracle*`, сертификат Femida и слепые наборы не меняются.
- **Реестр metrics-as-code** — JSON-файл (или встроенный демо-набор продаж): источники, измерения со значениями и синонимами, показатели с владельцем, версией, единицей, периодом по умолчанию, агрегатом или ratio.
- **Read-only коннекторы**: SQLite (`readonly + fileMustExist`, проверка таблицы и колонок) и CSV (строгий разбор RFC4180-подобный, загрузка в `:memory:` SQLite с `query_only = ON`). Запись в источник невозможна.
- **Компилятор AST → SQL**: идентификаторы таблиц/колонок — только из реестра и его allowlist, значения фильтров/периода/лимита — bind-параметры. Никакой конкатенации текста пользователя в SQL.
- **Два входа в один расчёт**:
  - `biAsk(question: String!)` — детерминированный разбор вопроса по реестру (синонимы показателей и значений, периоды, фильтры, разрез/топ, изменение). Непонятое содержательное слово → честный отказ.
  - `biQuery(input: BiQueryInput!)` — структурная рамка: `metric`, `period`, `filters`, `groupBy`, `limit`, `action` (`VALUE`/`CHANGE`), `order` (`DESC`/`ASC`).
- **Действия B0**: `value` (одно число), срез/рейтинг (`groupBy` + `limit` + `order`), `change` (изменение к предыдущему периоду той же длины, `%`).
- **Provenance** в каждом ответе: SQL с `?`, bind-параметры, линейка `реестр → источник → таблица → метрика → версия`, свежесть и владелец показателя.
- **Демо-набор**: синтетические продажи (SQLite, даты с `2026-09-01` по дату запуска) — 10 показателей, 3 измерения (регион, товар, канал), ~300–400 заказов. Генерируется детерминированно по дате; значения прошлых дней стабильны.
- **Честный отказ**: период вне покрытия данных, неизвестный показатель/значение/слово, пустой срез, предыдущий период без данных — структурированный отказ с причиной, а не ноль и не догадка.

## Быстрый старт

```bash
pnpm bi:demo
```

CLI-демо покажет каталог и ответы на примеры вопросов с SQL и параметрами. Один вопрос:

```bash
pnpm bi:demo -- --ask "какая выручка в Москве за последние 30 дней?"
```

Запуск флота (подграфа `bi` поднимается на `4008`, шлюз — на `4000`):

```bash
pnpm dev
# или в Docker: docker compose up -d --build
```

GraphQL через шлюз:

```graphql
query {
  biCatalog {
    version
    name
    metrics {
      id
      label
      unit
      owner
      version
      defaultPeriod {
        kind
        days
      }
    }
    dimensions {
      id
      label
      values {
        value
        label
      }
    }
  }

  biAsk(question: "какой регион дал больше всего выручки за последние 30 дней?") {
    outcome
    understood
    reason
    frame {
      metric
      period {
        kind
        days
      }
      groupBy
      action
    }
    answer {
      status
      value
      rawValue
      unit
      label
      detail
      meta
      provenance {
        sql
        params
        lineage
        freshness
        owner
      }
      items {
        label
        value
        rawValue
      }
    }
  }

  biQuery(
    input: {
      metric: "sales.revenue"
      period: { kind: LAST_DAYS, days: 30 }
      filters: [{ dimension: "region", values: ["moscow"] }]
    }
  ) {
    status
    value
    rawValue
    detail
    provenance {
      sql
      params
    }
  }
}
```

Подграфа напрямую (без шлюза): `http://localhost:4008/graphql`, здоровье — `GET /health`.

## Подключить свои данные

1. **Подготовьте источник только для чтения**: таблицу/вьюху в SQLite или CSV с колонкой даты (`YYYY-MM-DD` или ISO), числовыми колонками и колонками измерений.
2. **Опишите реестр JSON** (пример структуры ниже) и укажите `BI_REGISTRY_PATH=/путь/registry.json` (пути источников разрешаются относительно каталога реестра). Для Docker — смонтируйте файл и задайте переменную в `.env`.
3. **Проверьте**: `pnpm bi:demo -- --ask "…"` (использует `BI_REGISTRY_PATH`); ошибки контракта реестра и схемы источника выводятся по-русски до первого запроса.

```json
{
  "version": 1,
  "name": "Продажи компании",
  "sources": [
    {
      "id": "sales",
      "label": "Витрина продаж",
      "kind": "sqlite",
      "path": "sales.sqlite",
      "table": "sales",
      "timeColumn": "order_date",
      "freshness": "обновляется раз в сутки",
      "columns": {
        "order_date": "date",
        "region": "text",
        "product": "text",
        "quantity": "integer",
        "amount": "real",
        "profit": "real"
      }
    }
  ],
  "dimensions": [
    {
      "id": "region",
      "source": "sales",
      "label": "Регион",
      "column": "region",
      "synonyms": ["регион", "область"],
      "values": [
        { "value": "moscow", "label": "Москва", "synonyms": ["москве", "мск"] },
        { "value": "spb", "label": "Санкт-Петербург", "synonyms": ["спб", "питер"] }
      ]
    }
  ],
  "metrics": [
    {
      "id": "sales.revenue",
      "label": "Выручка",
      "description": "Сумма продаж за период",
      "owner": "Отдел продаж",
      "source": "sales",
      "unit": "₽",
      "synonyms": ["выручк", "оборот"],
      "aggregate": { "op": "sum", "column": "amount" },
      "defaultPeriod": { "kind": "lastDays", "days": 30 },
      "dimensions": ["region"],
      "version": 1
    },
    {
      "id": "sales.margin",
      "label": "Маржинальность",
      "description": "Доля прибыли в выручке",
      "owner": "Финансы",
      "source": "sales",
      "unit": "%",
      "synonyms": ["марж", "рентабельн"],
      "ratio": {
        "numerator": { "op": "sum", "column": "profit" },
        "denominator": { "op": "sum", "column": "amount" },
        "scale": 100
      },
      "defaultPeriod": { "kind": "lastDays", "days": 30 },
      "dimensions": ["region"],
      "version": 1
    }
  ]
}
```

### Правила контракта

- `id` — `^[a-z][a-z0-9_.-]*$`; дубликаты id запрещены; версии реестра и показателя — целые `> 0`.
- У показателя обязательно: `label`, `description`, `owner`, `source`, `synonyms`, `defaultPeriod`, `dimensions`, `version`; ровно одно из `aggregate` или `ratio`.
- `aggregate.op`: `sum`, `avg`, `min`, `max`, `count` (без колонки), `countDistinct` (с колонкой). Для `ratio` — `numerator`, `denominator` и необязательный `scale`.
- Все используемые таблица/колонки/измерения должны быть объявлены в `source.columns` и `source.dimensions` того же источника.
- Измерение: `values` — канонические `value` + русская подпись `label` + синонимы; фильтры в API принимают канонические `value`.
- CSV: заголовок должен точно совпадать с `columns` (лишние/недостающие/дублирующиеся колонки — ошибка), числа — `integer`/`real`, даты — `text`/`date`. Для «грязных» выгрузок подготовьте чистый CSV или SQLite-вьюху.
- Периоды B0: `TODAY`, `YESTERDAY`, `LAST_DAYS` (`days` 1..3650), `MONTH` (`month` 1..12, `year`), `YEAR` (`year`). Границы — по UTC-дате колонки времени (включительно).
- Ad-hoc SQL, роли/RLS, дашборды и экран «Аналитика» — в B1–B3, не в B0.

## Проверки и качество

- `pnpm test` — юнит-тесты реестра, коннекторов (паритет CSV/SQLite, read-only, ошибки схемы), компилятора (allowlist, bind-параметры, инъекции), движка и детерминированного разбора вопросов; golden-набор из **64 эталонных вопросов** на демо-наборе: **0 неверных** (55 ответов, 9 честных отказов).
- `pnpm bi:demo` — CLI-дым на живом демо-наборе.
- `pnpm smoke:api` — GraphQL-проверка `bi` через шлюз (каталог, вопрос, структурный запрос).
- Инварианты: никаких LLM в пути «вопрос → число»; идентификаторы — только из реестра; значения — bind; источник только на чтение; новых зависимостей в B0 нет (DuckDB — отдельное решение владельца для B1).

## Дальше (B1–B3)

- **B1**: дашборды и срезы, drill-down по иерархиям до строк, metrics store (цель/порог/сравнение/сводка), экспорт/ссылки; решение по DuckDB (встроенный OLAP, MIT).
- **B2**: рабочие пространства и роли, RLS/CLS, аудит, embed-токены, read-only SQL-консоль в sandbox (по умолчанию выключена).
- **B3**: коннекторы Postgres/ClickHouse/1С/REST, предагрегации, SSO/SCIM, self-hosted/private-cloud, MCP/API.
