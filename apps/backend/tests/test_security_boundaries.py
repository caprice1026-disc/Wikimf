"""Issue #14/#18 boundaries; synthetic OAuth adapters are not live-provider proof."""
from datetime import timedelta
from urllib.parse import parse_qs, urlsplit

import pytest
from sqlalchemy import event, select
from fastapi.testclient import TestClient

from conftest import web_headers
from test_auth_flow import providers, start, callback
from wikimf.auth import digest, issue_web_session
from wikimf.oidc import ISSUER
from wikimf.db import DeviceLink, Identity, User, WebSession, now


def age_session(app, ids, minutes=11):
    with app.state.sessions() as db:
        row = db.get(WebSession, digest(ids["web_secret"]))
        row.authenticated_at = now() - timedelta(minutes=minutes)
        db.commit()


def reauth(client, ids, provider="oidc", return_to="/app/settings/account"):
    response = client.post(f"/api/v1/auth/{provider}/reauthenticate", params={"return_to":return_to}, headers=web_headers(ids))
    assert response.status_code == 200, response.text
    target = urlsplit(response.json()["authorization_url"])
    return start(client, target.path + "?" + target.query)


def test_pair_code_only_returned_to_original_device(env):
    app, client, ids = env
    grant = client.post("/api/v1/device-links", json={"source":"android_reader", "display_name":"Phone"}).json()
    assert len(grant["user_code"]) == 8
    path = "/api/v1/device-links/" + grant["link_id"]
    web = client.get(path)
    assert web.status_code == 200
    assert "user_code" not in web.json() and grant["user_code"] not in web.text
    with app.state.sessions() as db:
        row = db.get(DeviceLink, grant["link_id"])
        assert not hasattr(row, "user_code")
        assert grant["user_code"] not in row.user_code_hash
        assert row.user_code_hash != digest(grant["user_code"]), "short codes need a salt and slow hash"
    wrong = "00000000" if grant["user_code"] != "00000000" else "11111111"
    assert client.post(path+"/approve", json={"user_code":wrong}, headers=web_headers(ids)).status_code == 400
    with app.state.sessions() as db:
        assert db.get(DeviceLink, grant["link_id"]).attempts == 1
    assert client.post(path+"/approve", json={"user_code":grant["user_code"].lower()}, headers=web_headers(ids)).status_code == 200
    assert client.post(path+"/exchange", json={"device_secret":grant["device_secret"]}).status_code == 200


@pytest.mark.parametrize("method,path,body", [
    ("DELETE", "/me", {"confirmation":"DELETE"}),
    ("DELETE", "/me/history", None),
    ("PATCH", "/me/privacy", {"profile_public":True}),
    ("PATCH", "/me/privacy", {"profile_public": True, "visibility_limit": {
        "profile_public": True, "publish_total_time": False, "publish_achievements": False}}),
    ("PATCH", "/me/privacy", {"publish_total_time":True}),
    ("PATCH", "/me/privacy", {"publish_achievements":True}),
])
def test_old_session_cannot_perform_sensitive_operation(env, providers, method, path, body):
    app, client, ids = env
    age_session(app, ids)
    response = client.request(method, "/api/v1"+path, json=body, headers=web_headers(ids))
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "reauthentication_required"
    with app.state.sessions() as db:
        assert db.get(User, ids["user_id"]) is not None


def test_old_session_can_disable_publication_and_collection(env):
    app, client, ids = env
    age_session(app, ids)
    response = client.patch("/api/v1/me/privacy", json={"profile_public":False,"collection_enabled":False}, headers=web_headers(ids))
    assert response.status_code == 200


def test_reauth_same_identity_rotates_session_and_still_requires_csrf(env, providers):
    app, client, ids = env
    age_session(app, ids)
    providers["oidc"].subject = "fixture-oidc"
    assert client.post("/api/v1/auth/oidc/reauthenticate").json()["error"]["code"] == "csrf_failed"
    state = reauth(client, ids, return_to="/app/settings/privacy?tab=data")
    done = callback(client, "oidc", state)
    assert done.status_code == 303
    assert "/app/settings/privacy?tab=data&reauthenticated=1" in done.headers["location"]
    me = client.get("/api/v1/me").json()
    assert me["user_id"] == ids["user_id"] and me["recent_auth_until"]
    assert me["csrf_token"] != ids["csrf"]
    with app.state.sessions() as db:
        assert db.get(WebSession, digest(ids["web_secret"])) is None
    assert client.request("DELETE", "/api/v1/me", json={"confirmation":"DELETE"}).json()["error"]["code"] == "csrf_failed"
    assert client.request("DELETE", "/api/v1/me", json={"confirmation":"DELETE"}, headers={"X-CSRF-Token":me["csrf_token"]}).status_code == 200


def test_reauth_different_subject_never_switches_or_creates_user(env, providers):
    app, client, ids = env
    age_session(app, ids)
    state = reauth(client, ids)
    response = callback(client, "oidc", state)
    assert "reauth_error=reauthentication_identity_mismatch" in response.headers["location"]
    assert client.get("/api/v1/me").json()["user_id"] == ids["user_id"]
    assert client.delete("/api/v1/me/history", headers=web_headers(ids)).status_code == 403
    with app.state.sessions() as db:
        assert len(list(db.scalars(select(User)))) == 1


def test_reauth_is_bound_to_original_session_even_for_same_user(env, providers):
    app, client, ids = env
    providers["oidc"].subject = "fixture-oidc"
    state = reauth(client, ids)
    with app.state.sessions() as db:
        other, row = issue_web_session(db, ids["user_id"])
        row.authenticated_at = None
        db.commit()
    # Preserve the OAuth state cookie while replacing the authenticated session.
    client.cookies.set("wikimf_session", other)
    response = callback(client, "oidc", state)
    assert "reauth_error=reauthentication_session_changed" in response.headers["location"]
    assert client.get("/api/v1/me").json()["recent_auth_until"] is None


def test_reauth_unlinked_provider_and_external_return_rejected(env, providers):
    app, client, ids = env
    assert client.post("/api/v1/auth/github/reauthenticate", headers=web_headers(ids)).status_code == 404
    assert client.post("/api/v1/auth/oidc/reauthenticate", params={"return_to":"https://evil.invalid/app"}, headers=web_headers(ids)).status_code == 400


def test_reauth_cancel_does_not_refresh_session(env, providers):
    app, client, ids = env
    age_session(app, ids)
    state = reauth(client, ids)
    response = client.get("/api/v1/auth/oidc/callback", params={"state":state,"iss":ISSUER,"error":"access_denied"}, follow_redirects=False)
    assert "reauth_error=reauthentication_cancelled" in response.headers["location"]
    assert client.delete("/api/v1/me/history", headers=web_headers(ids)).status_code == 403


def test_wrong_pair_code_exhaustion_expires_even_correct_code(env):
    app, client, ids = env
    grant = client.post("/api/v1/device-links", json={"source":"chrome_extension","display_name":"PC"}).json()
    path = "/api/v1/device-links/"+grant["link_id"]+"/approve"
    wrong = "00000000" if grant["user_code"] != "00000000" else "11111111"
    for _ in range(5):
        assert client.post(path, json={"user_code":wrong}, headers=web_headers(ids)).status_code == 400
    assert client.post(path, json={"user_code":grant["user_code"]}, headers=web_headers(ids)).status_code == 410


def test_callback_never_resurrects_session_after_committed_logout(env, providers):
    app, client, ids = env
    if app.state.engine.dialect.name != "postgresql":
        pytest.skip("requires independent PostgreSQL transactions")
    providers["oidc"].subject = "fixture-oidc"
    state = reauth(client, ids)
    logout_results = []
    intercepted = False
    with TestClient(app) as logout_client:
        logout_client.cookies.set("wikimf_session", ids["web_secret"])
        def before_session_consume(conn, cursor, statement, parameters, context, executemany):
            nonlocal intercepted
            if statement.startswith("DELETE FROM web_sessions") and not intercepted:
                intercepted = True
                logout_results.append(logout_client.post("/api/v1/auth/logout", headers=web_headers(ids)).status_code)
        event.listen(app.state.engine, "before_cursor_execute", before_session_consume)
        try:
            response = callback(client, "oidc", state)
        finally:
            event.remove(app.state.engine, "before_cursor_execute", before_session_consume)
    assert logout_results == [200]
    assert "reauth_error=reauthentication_session_changed" in response.headers["location"]
    assert client.get("/api/v1/me").status_code == 401
    with app.state.sessions() as db:
        assert not list(db.scalars(select(WebSession)))
        assert [i.provider for i in db.scalars(select(Identity))] == ["yurufuwa"]
