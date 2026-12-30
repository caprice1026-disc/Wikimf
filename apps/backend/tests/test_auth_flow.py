"""Exercise the real authorization, exchange and ID token validation with synthetic keys."""
import base64
import time
from datetime import timedelta
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from authlib.jose import JsonWebKey, JsonWebToken
from fastapi.testclient import TestClient
from sqlalchemy import select

from wikimf import oidc
from wikimf.auth import digest, identify
from wikimf.db import Identity, OidcFlow, WebSession, now

START = "/api/v1/auth/oidc/start"
SIGNER = JsonWebKey.generate_key("RSA", 2048, is_private=True, options={"kid": "local"})
WRONG = JsonWebKey.generate_key("RSA", 2048, is_private=True, options={"kid": "local"})


class Provider:
    subject = "new-reader"
    exchanges = 0
    failure = None
    signer = SIGNER

    def __init__(self, app):
        self.app = app
        self.requests = {}
        self.claims = {}

    def handle(self, request):
        if request.url == oidc.ISSUER + "/.well-known/openid-configuration":
            assert "authorization" not in request.headers
            return httpx.Response(200, json={
                "issuer": oidc.ISSUER, "authorization_endpoint": oidc.AUTHORIZATION,
                "token_endpoint": oidc.TOKEN if self.failure != "discovery" else "https://untrusted.invalid",
                "jwks_uri": oidc.KEYS,
            })
        if request.url == oidc.KEYS:
            assert "authorization" not in request.headers
            return httpx.Response(200, json={"keys": [SIGNER.as_dict(is_private=False)]})
        assert request.url == oidc.TOKEN and request.method == "POST"
        assert request.headers["authorization"] == "Basic " + base64.b64encode(b"wikimf:fixture-secret").decode()
        self.exchanges += 1
        data = parse_qs(request.content.decode())
        assert data["grant_type"] == ["authorization_code"]
        assert data["redirect_uri"] == ["http://localhost:8000" + oidc.CALLBACK]
        assert "client_secret" not in data
        query = self.requests[data["code"][0]]
        assert oidc.create_s256_code_challenge(data["code_verifier"][0]) == query["code_challenge"][0]
        if self.failure == "http":
            return httpx.Response(502)
        if self.failure == "grant":
            return httpx.Response(400, json={"error": "invalid_grant"})
        ts = int(time.time())
        claims = {"sub": self.subject, "aud": "wikimf", "azp": "wikimf", "iss": oidc.ISSUER,
                  "iat": ts, "exp": ts + 60, "auth_time": ts, "nonce": query["nonce"][0],
                  "preferred_username": "reader", "name": "読者", **self.claims}
        jwt = JsonWebToken(["RS256"]).encode({"alg":"RS256","kid":"local"}, claims, self.signer)
        return httpx.Response(200, json={"id_token": jwt.decode(), "token_type": "Bearer", "access_token": "fixture"})


@pytest.fixture
def providers(env, monkeypatch):
    app, client, _ = env
    server = Provider(app)
    app.state.oidc_secret = "fixture-secret"
    real = oidc.AsyncOAuth2Client
    monkeypatch.setattr(oidc, "AsyncOAuth2Client",
                        lambda *a, **kw: real(*a, **kw, transport=httpx.MockTransport(server.handle)))
    client.idp = server
    return {"oidc": server}


def start(client, path=START):
    response = client.get(path, follow_redirects=False)
    assert response.status_code == 302, response.text
    url = response.headers["location"]
    assert url.startswith(oidc.AUTHORIZATION + "?")
    query = parse_qs(urlsplit(url).query)
    assert query["client_id"] == ["wikimf"] and query["response_type"] == ["code"]
    assert query["scope"] == ["openid"] and query["code_challenge_method"] == ["S256"]
    assert query["redirect_uri"] == ["http://localhost:8000" + oidc.CALLBACK]
    assert "client_secret" not in query and "code_verifier" not in query
    if "reauth=" in path:
        assert query["prompt"] == ["login"] and query["max_age"] == ["0"]
    state = query["state"][0]
    client.idp.requests["code-" + state] = query
    return state


def callback(client, provider, state):
    return client.get(f"/api/v1/auth/{provider}/callback",
                      params={"iss": oidc.ISSUER, "state": state, "code": "code-" + state}, follow_redirects=False)


def test_parallel_login_keeps_return_paths_and_rotates_session(env, providers):
    app, client, ids = env
    a = start(client, START + "?return_to=/app/library")
    b = start(client, START + "?return_to=/app/activity")
    assert a != b
    assert callback(client, "oidc", a).headers["location"].endswith("/app/library")
    me = client.get("/api/v1/me").json()
    assert me["user_id"] != ids["user_id"] and me["display_name"] == "読者 (@reader)"
    assert me["csrf_token"] != ids["csrf"]
    providers["oidc"].claims["name"] = ""
    assert callback(client, "oidc", b).headers["location"].endswith("/app/activity")
    updated = client.get("/api/v1/me").json()
    assert updated["user_id"] == me["user_id"] and updated["display_name"] == "@reader"
    with app.state.sessions() as db:
        assert db.get(WebSession, digest(ids["web_secret"])) is None
        assert len(list(db.scalars(select(Identity)))) == 2
    assert callback(client, "oidc", b).status_code == 400
    assert providers["oidc"].exchanges == 2


def test_no_auto_merge_with_previous_login_or_same_public_id(env, providers):
    app, client, ids = env
    with app.state.sessions() as db:
        legacy = identify(db, "google", "new-reader", "読者 (@reader)")
        db.commit()
    callback(client, "oidc", start(client))
    first = client.get("/api/v1/me").json()["user_id"]
    assert first not in (legacy.id, ids["user_id"])
    providers["oidc"].subject = "different"
    callback(client, "oidc", start(client))
    assert client.get("/api/v1/me").json()["user_id"] != first


def test_old_sso_never_counts_as_fresh_authentication(env, providers):
    _, client, _ = env
    providers["oidc"].claims["auth_time"] = int(time.time()) - 3600
    callback(client, "oidc", start(client))
    me = client.get("/api/v1/me").json()
    assert me["display_name"] == "読者 (@reader)"
    assert client.delete("/api/v1/me/history", headers={"X-CSRF-Token":me["csrf_token"]}).status_code == 403


def test_browser_bound_and_expired_state(env, providers):
    app, client, _ = env
    state = start(client)
    with TestClient(app) as stranger:
        assert callback(stranger, "oidc", state).status_code == 400
    with app.state.sessions() as db:
        flow = db.scalar(select(OidcFlow))
        flow.started_at = now() - timedelta(minutes=11)
        db.commit()
    assert callback(client, "oidc", state).status_code == 400
    assert providers["oidc"].exchanges == 0


@pytest.mark.parametrize("provider", ["google", "github"])
def test_retired_routes_are_closed(env, provider):
    _, client, _ = env
    assert client.get(f"/api/v1/auth/{provider}/start").status_code == 404
    assert client.get(f"/api/v1/auth/{provider}/callback").status_code == 404
    assert client.post(f"/api/v1/me/identities/{provider}/link").status_code == 404
    assert client.delete(f"/api/v1/me/identities/{provider}").status_code == 404
