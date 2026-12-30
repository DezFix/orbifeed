import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parents[1] / "tools"))
from make_blocklist import convert


def test_only_whole_hosts_without_exceptions():
    assert convert(["||ads.example^", "||t.example^$third-party", "||cdn.example^$script,domain=a.example", "||site.example/ad.js",
                    "||ok.example^", "@@||ok.example^", "example.com##.ad", "! note"]) == ["ads.example", "t.example"]
