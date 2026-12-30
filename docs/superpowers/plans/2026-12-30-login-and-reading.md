# План: вход и чтение

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** APK, собранный на GitHub, в котором можно войти в X и Threads и читать обе общие ленты.

**Architecture:** Скрытые окна WebView открывают настоящие страницы сетей. Скрипт `capture.js` передаёт их ответы в Python, модуль сети превращает их в общий формат, Flask отдаёт экранам. Экраны взяты из макета.

**Tech Stack:** Kotlin, androidx.webkit, Chaquopy 17.2, Python 3.13, Flask, SQLite, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-30-android-design.md`

## Global Constraints

- Android 7 (API 24) и новее. Gradle локально не запускать.
- Никакой телеметрии. Куки, пароли и настоящие ответы сетей не попадают в репозиторий.
- Flask слушает только 127.0.0.1, каждый запрос требует ключ.
- В настройках показываем только то, что работает.

## Review Focus

- Сеть изменила формат: разбор пропускает непонятный пост, остальные остаются.
- Реклама в ленте не попадает в приложение.
- Одна сеть не отвечает: вторая работает, видно предупреждение.
- Лайк не прошёл: отметка возвращается обратно, пользователь это видит.
- Чужой текст с HTML показывается как текст.

## Задачи

- [ ] **1. Модули сетей.** `core/nets/base.py`, `x.py`, `threads.py`, тесты `tests/test_nets.py`. `parse(text) -> list[post]`, `feed_of(url, page, asked) -> str`.
- [ ] **2. Хранилище и сервер.** `core/store.py`, `core/server.py`, тесты `tests/test_server.py`. `start(data_dir, key) -> port`, `ingest(net, url, page, feed, post, body) -> int`, `nets_json() -> str`.
- [ ] **3. Экраны.** `core/web/`. События от оболочки приходят в `window.onNative(name, data)`, вызовы идут через `window.Native`.
- [ ] **4. Оболочка.** `MainActivity.kt`, `NetPage.kt`, `Panel.kt`, `Blocker.kt`, `assets/capture.js`.
- [ ] **5. Сборка.** `.github/workflows/build.yml`: тесты Python, список блокировки, APK, запуск на эмуляторе со снимком экрана.
