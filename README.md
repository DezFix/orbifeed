# Общая лента

Android-приложение, которое показывает X и Threads в одной ленте. Название временное.

- `android/` — приложение: `kotlin/` оболочка, `python/core/` ядро, `python/core/web/` экраны
- `android/app/src/main/python/core/nets/` — по одному модулю на соцсеть
- `tests/`, `tools/` — тесты ядра и вспомогательные скрипты
- `mockup/` — первый макет с выдуманными постами
- `docs/superpowers/specs/2026-12-30-android-design.md` — как будет устроено приложение

## Запустить макет

```
pip install flask
python mockup/app.py
```

Откройте http://localhost:5057.

## Сборка

Приложение собирается только через GitHub Actions. Локально Gradle, Android SDK и эмулятор не запускаем. Готовый APK лежит на странице последней сборки в разделе Artifacts, `one-feed-apk`, 7 дней.

Посмотреть экраны на компьютере без Android: `python tools/preview.py`.

Куки, пароли и ключи в репозиторий не добавляем.
