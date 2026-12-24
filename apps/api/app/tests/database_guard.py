"""Decides which databases the tests may write to: a local Postgres, or the verified Neon staging branch."""
import os
from urllib.parse import urlsplit

import pytest

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
STAGING_ENDPOINT = "ep-ancient-truth-zavsgzpz"


def is_safe_test_host(host: str) -> bool:
    is_staging = host.startswith(f"{STAGING_ENDPOINT}-pooler.") and host.endswith(".aws.neon.tech")
    return host in LOCAL_HOSTS or is_staging


def database_url() -> str:
    """Return the test database URL. Skip when it is unset; fail when it points anywhere unsafe."""
    url = os.environ.get("EB_TEST_DATABASE_URL") or os.environ.get("EB_AUTH_STAGING_TEST_URL", "")
    if not url:
        if os.environ.get("CI"):
            pytest.fail("EB_TEST_DATABASE_URL must be set in CI so the workflow tests always run")
        pytest.skip("Set EB_TEST_DATABASE_URL to run this test (see apps/api/README.md)")
    if not is_safe_test_host(urlsplit(url).hostname or ""):
        pytest.fail("Tests may only use a local Postgres or the verified staging branch")
    return url
