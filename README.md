# ВШЭшпионаж

Групповая игра-квиз в стиле Jackbox для дней открытых дверей и школьных выездов. На проекторе показывается экран ведущего, школьники играют со своих телефонов: без установки приложения и без регистрации, вход по коду или QR.

Игра проходит три раунда:
1. «Разведка боем» — угадать процент на слайдере.
2. «Батл» — выбрать, у какого из двух фактов процент выше.
3. «Шифр сейфа» — расставить три факта по порядку.

Вопросы — это реальные факты о студентах. После матча игроки проходят короткую анкету. Результаты сессии сохраняются анонимно (`Anon_N`) для исследования «чувство принадлежности через ошибку предсказания» с условиями treatment и control.

**Стенд:** https://play.hse.ru · **Документация прототипа:** [docs/prototype/README.md](docs/prototype/README.md)

## Стек

- **Nuxt 4 / Vue 3 / Nitro** — один Node-процесс отдаёт экран ведущего, приложение игрока, кабинет исследователя и REST API.
- **Socket.IO 4** (только WebSocket) — авторитетное состояние комнаты на сервере, рассылка снапшотов `update-game`.
- **Хранение** — JSONL-журнал сессий в `data/sessions` и копия в S3.
- **Развёртывание** — Docker или pm2 за Traefik.

Подробнее: [архитектура](docs/prototype/architecture/), [ADR](docs/prototype/architecture/adr.md).

## Запуск локально

Нужен Node.js 24.

```bash
npm ci
cp .env.example .env        # задать RESEARCH_PASSWORD; S3_* можно оставить пустыми — журналы останутся на диске
npm run dev                 # http://localhost:3000
```

| Страница | Кто | Что |
|---|---|---|
| `/create` | организатор / ведущий | пароль → набор и условие → «Создать» → экран ведущего с кодом |
| `/` | игрок | ввести код (или сканировать QR), выбрать персонажа |
| `/admin` | исследователь | журналы сессий, предпросмотр, аналитика, выгрузка |

Чтобы сыграть одному, откройте `/create` в одном окне, а `/` в другом окне или на телефоне в той же сети (dev-сервер слушает `--host`).

## Продакшен-сборка

```bash
npm run build
RESEARCH_PASSWORD=… node .output/server/index.mjs        # порт 3000
# или
docker compose up -d --build                             # см. docker-compose.yml, deploy/traefik-dynamic.yml
# или (сервер университета) deploy.sh: git pull → npm ci → build → pm2 restart
```

## Проверки

```bash
npx jiti scripts/check-game-flow.ts                                           # наборы, фазовые гейты, догон сцен
RESEARCH_PASSWORD=… node scripts/e2e/play-match.mjs --dataset A               # полный матч по сокетам, набор A
RESEARCH_PASSWORD=… node scripts/e2e/play-match.mjs --dataset B --extra 39    # 42 телефона
```

Сервер разрешает не больше 3 новых комнат в минуту с одного IP. Между сериями прогонов нужно подождать минуту.

Результаты прогонов: [docs/prototype/tests/results.yaml](docs/prototype/tests/results.yaml).

## Структура

```
app/            экраны: pages/index.vue (ведущий + игрок), create.vue, admin.vue; components/host|player|game
server/         plugins/socket.io.ts (шлюз), utils/gameState.ts (движок), utils/phaseGate.ts,
                utils/packCheck.ts, utils/s3Service.ts, data/presets.ts (наборы), api/research/*
public/         видео, музыка, озвучка ведущей, фоны миссий
scripts/        check-game-flow.ts, e2e/, voice/ (генерация реплик), video/ (хромакей)
docs/prototype/ сдача прототипа: README, usm.yaml, tests/, architecture/
```

Автор: Арам Вирабян.
