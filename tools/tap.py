"""Нажимает на экране эмулятора элемент с заданным текстом: python tools/tap.py "Далее" [номер]"""
import re
import subprocess
import sys
import time

text, number = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 0
for _ in range(8):
    subprocess.run(["adb", "shell", "uiautomator", "dump", "/sdcard/ui.xml"], capture_output=True)
    xml = subprocess.run(["adb", "exec-out", "cat", "/sdcard/ui.xml"], capture_output=True).stdout.decode("utf-8", "replace")
    found = [n for n in re.findall(r"<node [^>]+>", xml) if 'widget.Button' in n and re.search(rf'(text|content-desc)="{re.escape(text)}(?!\w)', n)]
    if len(found) > number:
        x1, y1, x2, y2 = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', found[number]).groups())
        subprocess.run(["adb", "shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2)], check=True)
        sys.exit(0)
    time.sleep(2)
sys.exit(f"Не найдено на экране: {text}")
