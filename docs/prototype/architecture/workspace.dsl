/*
 * ВШЭшпионаж — C4 L1 (System Context) и L2 (Container) фактической сборки прототипа.
 * Открыть: https://structurizr.com/dsl  или  docker run -it --rm -p 8080:8080 -v $(pwd):/usr/local/structurizr structurizr/lite
 * ID контейнеров совпадают с полем container в path.yaml.
 */
workspace "ВШЭшпионаж" "Групповая игра-квиз для дней открытых дверей: экран в зале + телефоны игроков" {

    !identifiers hierarchical

    model {
        host = person "Ведущий" "Создаёт комнату, выводит экран на проектор, ведёт матч"
        player = person "Игрок" "Школьник в зале: входит по коду со своего телефона, отвечает на вопросы"
        researcher = person "Организатор / исследователь" "Выбирает набор вопросов и условие, после сессии выгружает анонимные результаты"

        s3 = softwareSystem "Объектное хранилище S3" "Timeweb Cloud S3 (s3.twcstorage.ru): архив журналов сессий" "External"
        tts = softwareSystem "ElevenLabs TTS" "Озвучка реплик ведущей. Только на этапе сборки контента, в рантайме не вызывается" "External"

        game = softwareSystem "ВШЭшпионаж" "Матч на 3 раунда + анкета; авторитетное состояние комнаты на сервере" {

            hostScreen = container "Экран ведущего" "SPA-режим ведущего: сцены, видео, музыка, озвучка, таблица очков" "Vue 3 / Nuxt 4, браузер на проекторе" "Browser"
            playerApp = container "Приложение игрока" "Вход по коду/QR, аватар, ответы (слайдер, выбор, порядок), анкета" "Vue 3 / Nuxt 4, мобильный браузер" "Mobile"
            researchConsole = container "Кабинет исследователя" "Создание комнаты с набором и условием (/create), выгрузка и аналитика (/admin)" "Vue 3 / Nuxt 4" "Browser"

            proxy = container "Шлюз" "TLS, HTTP→HTTPS, апгрейд WebSocket" "Traefik (university-gateway)" "Proxy"

            app = container "Игровой сервер" "Модульный монолит в одном Node-процессе: Socket.IO-шлюз, игровой движок, REST API исследования, раздача статики" "Node 24, Nuxt 4 / Nitro, Socket.IO 4" {
                gateway = component "Socket.IO-шлюз" "События create/join/start/submit/reveal/reconnect, рассылка update-game в комнату, лимиты (пароль, 3 комнаты/мин, 50 комнат)" "server/plugins/socket.io.ts"
                engine = component "Игровой движок (gameManager)" "Авторитетное in-memory состояние комнат, фазовые гейты, подсчёт очков, переподключение" "server/utils/gameState.ts, server/utils/phaseGate.ts"
                packs = component "Наборы вопросов" "Готовые наборы sci-belonging / control-trivia, 11 вопросов строго по порядку" "server/data/presets.ts"
                researchApi = component "REST API исследования" "verify, files, export, download, analytics; доступ по паролю" "server/api/research/*"
                exporter = component "Экспорт сессии" "Анонимизация (Anon_N) и запись JSONL локально + в S3" "server/utils/s3Service.ts"
            }

            sessionLog = container "Журнал сессий" "JSONL на диске сервера: session_start, телеметрия ответов, анкеты, session_end" "Файловая система (data/sessions)" "Database"
        }

        host -> game.hostScreen "Показывает матч в зале" "HTTPS"
        player -> game.playerApp "Играет с телефона" "HTTPS"
        researcher -> game.researchConsole "Готовит комнату, выгружает результаты" "HTTPS"

        game.hostScreen -> game.proxy "Команды ведущего, получает снапшоты" "WSS / Socket.IO"
        game.playerApp -> game.proxy "Вход, ответы, переподключение" "WSS / Socket.IO"
        game.researchConsole -> game.proxy "create-game с паролем; REST /api/research" "WSS + HTTPS"
        game.proxy -> game.app "Проксирует" "HTTP + WebSocket"

        game.proxy -> game.app.gateway "Проксирует сокеты" "WebSocket"
        game.proxy -> game.app.researchApi "Проксирует REST" "HTTP"
        game.app.gateway -> game.app.engine "Вызывает переходы фаз" "вызов в процессе"
        game.app.engine -> game.app.packs "Берёт набор при создании комнаты" "импорт"
        game.app.engine -> game.app.exporter "GAME_OVER → экспорт (кроме демо)" "async"
        game.app.exporter -> game.sessionLog "Пишет JSONL" "fs"
        game.app.exporter -> s3 "Загружает JSONL" "HTTPS, S3 API"
        game.app.researchApi -> game.sessionLog "Читает журналы" "fs"
        game.app.researchApi -> s3 "Читает журналы" "HTTPS, S3 API"

        game.app -> game.sessionLog "Пишет/читает журналы сессий" "fs"
        game.app -> s3 "Архивирует журналы" "HTTPS, S3 API"
        tts -> game "Готовые mp3-реплики кладутся в public/audio при сборке" "офлайн"
    }

    views {
        systemContext game "SystemContext" {
            include *
            autoLayout lr
            title "C4 L1 — ВШЭшпионаж: контекст"
        }

        container game "Containers" {
            include *
            autoLayout lr
            title "C4 L2 — ВШЭшпионаж: контейнеры фактической сборки"
        }

        component game.app "Components" {
            include *
            autoLayout lr
            title "C4 L3 — Игровой сервер (справочно)"
        }

        dynamic game "MainScenario" "SC-01: провести матч в зале (критический путь, см. path.yaml)" {
            game.researchConsole -> game.proxy "1. create-game (пароль, набор, условие)"
            game.proxy -> game.app "2. Сервер создаёт комнату, отдаёт код"
            game.playerApp -> game.proxy "3. join-game по коду"
            game.hostScreen -> game.proxy "4. start-game → question-live"
            game.playerApp -> game.proxy "5. submit-guess"
            game.hostScreen -> game.proxy "6. reveal-round → очки"
            game.app -> game.sessionLog "7. GAME_OVER → JSONL"
            game.app -> s3 "8. Копия в S3"
            autoLayout lr
        }

        styles {
            element "Person" {
                shape Person
                background #1f3b73
                color #ffffff
            }
            element "Software System" {
                background #2f5fb3
                color #ffffff
            }
            element "External" {
                background #8a8a8a
                color #ffffff
            }
            element "Container" {
                background #4a7fd6
                color #ffffff
            }
            element "Browser" {
                shape WebBrowser
            }
            element "Mobile" {
                shape MobileDevicePortrait
            }
            element "Database" {
                shape Cylinder
            }
            element "Proxy" {
                shape Hexagon
            }
            element "Component" {
                background #85aef0
                color #000000
            }
        }
    }
}
