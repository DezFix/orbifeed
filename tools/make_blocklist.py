"""Собирает из EasyList и EasyPrivacy список адресов рекламы и трекеров.
Запуск: python tools/make_blocklist.py выход.txt список1.txt список2.txt"""
import re
import sys

RULE = re.compile(r"^(@@)?\|\|([a-z0-9.-]+\.[a-z0-9-]+)\^(?:\$(.*))?$")


def convert(lines):
    block, allow = set(), set()
    for line in lines:
        m = RULE.match(line.strip())
        if not m:
            continue
        exception, host, options = m.groups()
        if exception:
            allow.add(host)
        elif not options or options == "third-party":
            block.add(host)
    return sorted(block - allow)


if __name__ == "__main__":
    out, *sources = sys.argv[1:]
    lines = [line for path in sources for line in open(path, encoding="utf-8")]
    hosts = convert(lines)
    if len(hosts) < 10_000:
        sys.exit(f"Список подозрительно короткий: {len(hosts)}")
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        f.write("# EasyList, EasyPrivacy: https://easylist.to (GPLv3 / CC BY-SA 3.0)\n" + "\n".join(hosts) + "\n")
    print(len(hosts))
