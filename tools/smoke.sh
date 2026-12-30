#!/bin/bash
# Запускается на GitHub: ставит APK на эмулятор и проверяет, что экраны открылись.
mkdir -p shots
adb install -r one-feed.apk || exit 1
adb logcat -c
adb shell am start -W -n io.github.dezfix.onefeed/.MainActivity
for i in $(seq 60); do
  adb logcat -d -s onefeed:I | grep -q ui-ready && ready=1 && break
  sleep 2
done
sleep 4
adb exec-out screencap -p > shots/1-welcome.png
# Кнопка «Сразу ко входу», затем первая сеть: открывается настоящая страница входа
size=$(adb shell wm size | grep -o '[0-9]*x[0-9]*' | tail -1); W=${size%x*}; H=${size#*x}
adb shell input tap $((W / 2)) $((H * 92 / 100)); sleep 2
adb exec-out screencap -p > shots/2-accounts.png
adb logcat -d | grep -E "onefeed|chaquopy|python|AndroidRuntime|chromium" | tail -80 > shots/log.txt
cat shots/log.txt
if [ -z "$ready" ]; then echo "Экраны не открылись"; exit 1; fi
if adb logcat -d | grep -q "FATAL EXCEPTION"; then echo "Приложение упало"; exit 1; fi
