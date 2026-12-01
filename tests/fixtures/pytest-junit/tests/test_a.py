import pytest


def test_plain():
    assert 1 + 1 == 2


class TestCalc:
    def test_method(self):
        assert 2 * 2 == 4


@pytest.mark.parametrize('n', [1, 2])
def test_param(n):
    assert n < 2


@pytest.mark.skip(reason='not here')
def test_skipped():
    assert False
