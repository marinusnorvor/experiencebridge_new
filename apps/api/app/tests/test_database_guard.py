import pytest

from app.tests.database_guard import is_safe_test_host


@pytest.mark.parametrize("host", ["localhost", "127.0.0.1", "ep-ancient-truth-zavsgzpz-pooler.region.aws.neon.tech"])
def test_accepts_local_and_verified_staging(host):
    assert is_safe_test_host(host)


@pytest.mark.parametrize("host", ["", "ep-other-pooler.region.aws.neon.tech", "localhost.example.com",
                                  "ep-ancient-truth-zavsgzpz-pooler.example.com"])
def test_rejects_every_other_host(host):
    assert not is_safe_test_host(host)
