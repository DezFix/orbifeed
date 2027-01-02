"""Номер вошедшего человека в куках X: по нему приложение узнаёт имя."""
import re

import pytest
from core.nets import NETS, x


@pytest.mark.parametrize("cookies, number", [("a=1; twid=u%3D783214; b=2", "783214"), ('twid="u=12"', "12"), ("auth_token=zz", None)])
def test_account_number(cookies, number):
    found = re.search(x.CONFIG["me_cookie"], cookies)
    assert (found and found[1]) == number


def test_name_is_taken_only_from_a_profile_address():
    name = lambda path: (re.match(x.CONFIG["person_link"], path) or [None, None])[1]
    assert name("/marina_demo") == "marina_demo"
    assert [name(p) for p in ("/i/user/783214", "/home", "/login", "/i/flow/login")] == [None] * 4


def test_every_page_net_describes_it():
    assert all({"me_js", "me_cookie", "me_url", "person_link"} <= set(m.CONFIG) for m in NETS.values())
