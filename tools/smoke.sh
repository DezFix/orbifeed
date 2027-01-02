#!/bin/bash
# Запускается на GitHub: ставит APK на эмулятор.
# loading — тесты загрузки ленты, screens — путь по экранам до страниц входа.
mkdir -p shots
fail=0
shot() { adb exec-out screencap -p > "shots/$1.png"; }
tap() { python3 tools/tap.py "$@" || fail=1; sleep "${WAIT:-2}"; }
adb install -r app.apk || exit 1
# Окна о зависании самого эмулятора не должны закрывать экран
adb shell settings put global hide_error_dialogs 1
sleep 10
# Загрузка ленты на поддельной странице: повтор, пустой ответ, ограничение
if [ "$1" = loading ]; then
adb install -r tests.apk || exit 1
adb shell am instrument -w -e notClass io.github.dezfix.onefeed.UpdaterInstall io.github.dezfix.onefeed.test/androidx.test.runner.AndroidJUnitRunner | tee shots/tests.txt
grep -qE "^OK \(" shots/tests.txt || { echo "Тесты загрузки не прошли"; fail=1; }
# Приложение само ставит себе APK: время обновления должно измениться
P=io.github.dezfix.onefeed
adb shell appops set $P REQUEST_INSTALL_PACKAGES allow
before=$(adb shell dumpsys package $P | grep -m1 lastUpdateTime)
adb shell am instrument -w -e class $P.UpdaterInstall $P.test/androidx.test.runner.AndroidJUnitRunner | tee shots/install.txt
after=$(adb shell dumpsys package $P | grep -m1 lastUpdateTime)
echo "$before -> $after"
[ -n "$after" ] && [ "$before" != "$after" ] || { echo "Обновление не установилось"; fail=1; }
adb logcat -d > shots/full.txt
exit $fail
fi
adb logcat -c
adb shell am start -W -n io.github.dezfix.onefeed/.MainActivity
for i in $(seq 60); do
  adb logcat -d -s onefeed:I | grep -q ui-ready && ready=1 && break
  sleep 2
done
sleep 4; shot 1-welcome
tap "Сразу ко входу"; shot 2-accounts
WAIT=20 tap "X"; shot 3-login-x
# Окно Google должно открыться отдельно, а «Назад» вернуть на страницу X
# (кнопка лежит во вложенном окне Google, по тексту её не найти)
size=$(adb shell wm size | grep -o '[0-9]*x[0-9]*' | tail -1)
adb shell input tap $((${size%x*} / 2)) $((${size#*x} * 303 / 1000))
sleep 15; shot 3a-google
adb shell input keyevent BACK; sleep 3; shot 3b-back-to-x
python3 tools/tap.py "Закрыть" || echo "Окно входа уже закрыто"; sleep 2
WAIT=20 tap "Threads"; shot 4-login-threads
tap "Закрыть"
# Прямой запрос с телефона: сайт должен найтись, а его записи попасть в ленту
tap "RSS"; adb shell input text "github.com/DezFix/orbifeed/releases.atom"; sleep 2; shot 4a-rss
WAIT=12 tap "Добавить"
tap "Открыть ленту"; sleep 4; shot 5-feed
# Сколько процессора тратит неподвижная лента: приложение и все его окна
spent() { adb shell 'for p in $(ps -A -o PID,NAME | grep -E "onefeed|webview" | while read a b; do echo $a; done); do cat /proc/$p/stat; done' | sed 's/.*) //' | awk '{ s += $12 + $13 } END { print s + 0 }'; }
sleep 15; a=$(spent); sleep 30; b=$(spent)
echo "Лента в покое: $(( (b - a) * 10 / 30 )) мс процессора в секунду" | tee shots/idle.txt
adb shell input keyevent HOME; sleep 40; a=$(spent); sleep 30; b=$(spent)
echo "Приложение свёрнуто: $(( (b - a) * 10 / 30 )) мс процессора в секунду" | tee -a shots/idle.txt
adb shell am start -W -n io.github.dezfix.onefeed/.MainActivity; sleep 4; shot 5c-return
tap "Поиск"; shot 5a-search
adb shell input keyevent BACK; sleep 1; adb shell input keyevent BACK; sleep 2
tap "Мой профиль"; shot 5b-mine
# Ссылка из другого приложения: Android должен отдать её нам, а мы — показать страницу
P=io.github.dezfix.onefeed
adb shell pm set-app-links-user-selection --user 0 --package $P true all
adb shell am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d "https://x.com/i/flow/login" | tee shots/link.txt
sleep 3
# Страница лёгкая нарочно: на странице профиля X падал сам эмулятор
adb shell dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity" | tee -a shots/link.txt | grep -q $P || { echo "Ссылка открылась не у нас"; fail=1; }
sleep 10; shot 5d-link
tap "Закрыть"
adb shell am start -n $P/.MainActivity -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT "Смотри:https://example.com/"
sleep 6; shot 5e-shared
tap "Закрыть"
tap "Настройки"; shot 6-settings
tap "Браузер"
WAIT=15 tap "Списки блокировки"; shot 7-browser
tap "Меню страницы"; shot 7a-browser-menu
adb shell input keyevent BACK; sleep 1
tap "Защита на этом сайте"; shot 8-shield
adb logcat -d > shots/full.txt
grep -E "onefeed *:|python.std|FATAL|chromium.*ERROR" shots/full.txt | tail -40
[ -n "$ready" ] || { echo "Экраны не открылись"; fail=1; }
# Само приложение, а не uiautomator: тот иногда падает на медленном эмуляторе
grep -q "AndroidRuntime: Process: io.github.dezfix.onefeed" shots/full.txt && { echo "Приложение упало"; fail=1; }
grep -q "ANR in io.github.dezfix" shots/full.txt && { echo "Приложение зависло"; fail=1; }
exit $fail
