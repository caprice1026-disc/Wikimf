from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from wikimf.main import create_app


ORIGIN = "https://wikimf.yurufuwasystem.dev"
# Engine construction is lazy. The tests here never connect to a real database.
DB = "postgresql+psycopg://test:fake-test-password-for-unit-tests@invalid.example/test"


@pytest.fixture
def production(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.delenv("LAN_TEST_MODE", raising=False)
    monkeypatch.setenv("API_ORIGIN", ORIGIN)
    monkeypatch.setenv("DASHBOARD_ORIGIN", ORIGIN)
    monkeypatch.setenv("SESSION_SECRET", "test-session-" * 4)
    for provider in ("GOOGLE", "GITHUB"):
        monkeypatch.setenv(provider + "_CLIENT_ID", "test-id")
        monkeypatch.setenv(provider + "_CLIENT_SECRET", "test-only")


@pytest.mark.parametrize("key,value,message", [
    ("API_ORIGIN", "http://example.org", "HTTPS"),
    ("API_ORIGIN", "https://", "HTTPS"),
    ("API_ORIGIN", ORIGIN + ":bad", "HTTPS"),
    ("API_ORIGIN", ORIGIN + "/api/v1", "HTTPS"),
    ("DASHBOARD_ORIGIN", ORIGIN + "?redirect=/", "HTTPS"),
    ("DASHBOARD_ORIGIN", "https://user@example.org", "HTTPS"),
    ("GOOGLE_CLIENT_ID", "", "GOOGLE_CLIENT_ID"),
    ("GOOGLE_CLIENT_SECRET", "  ", "GOOGLE_CLIENT_SECRET"),
    ("GITHUB_CLIENT_ID", "", "GITHUB_CLIENT_ID"),
    ("GITHUB_CLIENT_SECRET", "", "GITHUB_CLIENT_SECRET"),
    ("SESSION_SECRET", "short", "SESSION_SECRET"),
    ("SESSION_SECRET", "fake-test-password-for-unit-tests", "SESSION_SECRET"),
    ("LAN_TEST_MODE", "1", "LAN"),
])
def test_production_rejects_bad_settings(production, monkeypatch, key, value, message):
    monkeypatch.setenv(key, value)
    with pytest.raises(RuntimeError, match=message):
        create_app(DB)


@pytest.mark.parametrize("url", ["sqlite://", "postgresql+psycopg://wikimf:wikimf@db/wikimf"])
def test_production_rejects_development_db(production, url):
    with pytest.raises(RuntimeError, match="PostgreSQL"):
        create_app(url)


def test_production_routes_and_oauth_start(production):
    app = create_app(DB)
    with TestClient(app, base_url=ORIGIN, follow_redirects=False) as client:
        for path in ("/docs", "/redoc", "/openapi.json", "/lan-login"):
            assert client.get(path).status_code == 404
        assert client.get("/api/v1/config").json()["dashboard_url"] == ORIGIN
        response = client.get("/api/v1/auth/github/start")
        assert response.status_code in (302, 307)
        target = urlsplit(response.headers["location"])
        assert target.hostname == "github.com"
        assert parse_qs(target.query)["redirect_uri"] == [ORIGIN + "/api/v1/auth/github/callback"]
        cookie = response.headers["set-cookie"].lower()
        assert "secure" in cookie and "httponly" in cookie and "samesite=lax" in cookie
        assert response.headers["cache-control"] == "no-store"
