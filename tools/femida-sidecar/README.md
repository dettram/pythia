# femida-sidecar

Необязательный локальный Python-сервис для движка Femida: словарная морфология русского языка (pymorphy3, словарь OpenCorpora) и векторные представления предложений (intfloat/multilingual-e5-base, MIT) на CPU. Слушает только `127.0.0.1:4010`.

Решатель, ворота и карточка ответа остаются в Node.js. Без сервиса Femida работает прежним путём — продукт от него не зависит.

## API

### `GET /health`

```json
{ "status": "ok", "morph": true, "embed": true, "model": "intfloat/multilingual-e5-base" }
```

Отвечает всегда. Если модель векторов не загрузилась — `embed: false`, `model: null`, `status: "degraded"`; морфология продолжает работать.

### `POST /analyze` — `{"texts": ["…", …]}`

Ответ: `{"results": [[токен, …], …]}` — по списку на текст. Для слова:

```json
{
  "token": "испании",
  "lemma": "испания",
  "pos": "NOUN",
  "tags": { "gender": "femn", "number": "sing", "case": "gent" },
  "score": 0.99,
  "alt": [{ "lemma": "…", "pos": "…", "tags": {}, "score": 0.01 }]
}
```

- `pos` — разметка pymorphy3 (`NOUN`, `ADJF`, `VERB`, `INFN`, …).
- `tags` — граммемы по группам: `gender`, `number`, `case`, `animacy`, `aspect`, `tense`, `person` — только имеющиеся у разбора.
- `alt` — до двух прочих разборов с другой частью речи (омонимия).
- Число — `pos: "NUM"`, латиница — `"LATN"`, знак — `"PNCT"`; лемма — в нижнем регистре. Лимит: 512 текстов по 4000 символов.

### `POST /embed` — `{"texts": ["…"], "role": "query" | "passage"}`

Ответ: `{"model": "intfloat/multilingual-e5-base", "vectors": [[…]]}` — 768-мерные L2-нормированные векторы; префикс модели подставляет сервис. Предел: 64 текста по 96 символов. Если модель не загружена — 503.

## Установка

Нужны Python 3.12 и [uv](https://docs.astral.sh/uv/). Тяжёлые артефакты — виртуальное окружение, кэши, журнал — складываются в каталог `$FEMIDA_HOME` (переменная обязательна: `start.ps1` без неё не стартует, каталог должен быть вне репозитория).

```powershell
$env:FEMIDA_HOME = "$env:LOCALAPPDATA\femida"   # каталог вне репозитория: venv, кэши, журналы
$env:UV_PROJECT_ENVIRONMENT = "$env:FEMIDA_HOME\venv"
$env:UV_CACHE_DIR = "$env:FEMIDA_HOME\uv-cache"
uv sync --project tools\femida-sidecar
& "$env:FEMIDA_HOME\venv\Scripts\python.exe" tools\femida-sidecar\scripts\fetch_model.py
```

`fetch_model.py` один раз скачивает модель в кэш Hugging Face; torch ставится в процессорной сборке. После этого сервис работает офлайн.

## Запуск и остановка

```powershell
powershell -ExecutionPolicy Bypass -File tools\femida-sidecar\start.ps1
powershell -ExecutionPolicy Bypass -File tools\femida-sidecar\stop.ps1
```

`start.ps1` поднимает uvicorn в фоне: журнал — `<FEMIDA_HOME>\logs\sidecar.log` и `sidecar.err.log`, pid — `sidecar.pid`.

## Тесты

```powershell
$env:UV_PROJECT_ENVIRONMENT = "$env:FEMIDA_HOME\venv"
Set-Location tools\femida-sidecar
uv run --no-sync pytest -q
```

Морфология и API тестируются без сети; тесты векторов требуют кэшированной модели, без неё — пропускаются.

## Замеры

9 декабря 2026, 8 логических ядер, при фоновой нагрузке машины:

- `/analyze` — 512 текстов (2152 токена) за 0,057 с: **≈37 900 ток/с** на прогретом словарном кэше, нижняя граница без кэша — ≈7 900 ток/с.
- `/embed` — 16 коротких текстов: **медиана ≈198 мс**, лучшая ≈169 мс (кодирование ≈140 мс на CPU, 4 потока torch).

`scripts/bench.py` повторяет оба замера.
