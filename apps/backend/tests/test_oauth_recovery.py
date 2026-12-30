"""OIDC failure, replay and reauthentication boundaries."""
import time
from urllib.parse import parse_qs, urlsplit

import pytest
from sqlalchemy import select

from conftest import web_headers
from test_auth_flow import START, WRONG, providers, start, callback
from wikimf.db import Identity
from wikimf.oidc import CALLBACK, ISSUER


@pytest.mark.parametrize("key,value", [
    ("iss", "https://other.invalid"), ("sub", ""), ("sub", "   "), ("sub", 123),
    ("preferred_username", "A"), ("preferred_username", "a" * 21), ("name", "名" * 65),
    ("aud", "other"), ("aud", ["wikimf", "other"]), ("azp", "wrong"), ("azp", None),
    ("nonce", None), ("nonce", "not-my-nonce"), ("exp", 1), ("iat", 1), ("iat", 2**34),
    ("auth_time", None), ("auth_time", 2**34), ("auth_time", True),
])
def test_invalid_id_token_never_replaces_session(env, providers, key, value):
    app, client, ids = env
    providers["oidc"].claims.update({key:value, "nonce_supported":False})
    state = start(client, START + "?return_to=/app/library")
    response = callback(client, "oidc", state)
    query = parse_qs(urlsplit(response.headers["location"]).query)
    assert query == {"error":["oauth_failed"], "returnTo":["/app/library"]}
    assert client.get("/api/v1/me").json()["csrf_token"] == ids["csrf"]
    with app.state.sessions() as db:
        assert len(list(db.scalars(select(Identity)))) == 1
    assert callback(client, "oidc", state).status_code == 400


@pytest.mark.parametrize("failure", ["discovery", "http", "grant", "signature"])
@pytest.mark.parametrize("logged_in", [True, False])
def test_no_token_details_in_error_redirect(env, providers, failure, logged_in):
    _, client, ids = env
    provider = providers["oidc"]
    provider.failure = failure
    if failure == "signature":
        provider.signer = WRONG
    if not logged_in:
        client.cookies.clear()
    state = start(client)
    response = callback(client, "oidc", state)
    assert response.status_code == 303
    assert response.headers["location"] == "http://localhost:5173/login?error=oauth_failed&returnTo=%2Fhome"
    assert provider.exchanges == (0 if failure == "discovery" else 1)
    assert client.get("/api/v1/me").status_code == (200 if logged_in else 401)
    assert callback(client, "oidc", state).status_code == 400


@pytest.mark.parametrize("query", [
    [("code","a")], [("code","a"), ("iss","other")],
    [("code","a"), ("iss",ISSUER), ("iss",ISSUER)],
    [("code","a"), ("iss",ISSUER), ("code","b")],
    [("code","a"), ("iss",ISSUER), ("error","access_denied")],
    [("error","access_denied"), ("iss",ISSUER), ("return_to","//evil.invalid")],
])
def test_bad_callback_parameters_consume_flow_without_exchange(env, providers, query):
    _, client, _ = env
    state = start(client)
    response = client.get(CALLBACK, params=[("state",state), *query], follow_redirects=False)
    assert response.headers["location"].startswith("http://localhost:5173/login?error=oauth_")
    assert "evil" not in response.headers["location"]
    assert callback(client, "oidc", state).status_code == 400
    assert providers["oidc"].exchanges == 0


def test_duplicate_state_rejected(env, providers):
    _, client, _ = env
    state = start(client)
    assert client.get(CALLBACK, params=[("state",state),("state",state)]).status_code == 400


def test_reauthentication_needs_new_auth_time(env, providers):
    _, client, ids = env
    providers["oidc"].subject = "fixture-oidc"
    providers["oidc"].claims["auth_time"] = int(time.time()) - 20
    url = client.post("/api/v1/auth/oidc/reauthenticate", headers=web_headers(ids)).json()["authorization_url"]
    state = start(client, urlsplit(url).path + "?" + urlsplit(url).query)
    response = callback(client, "oidc", state)
    assert "reauth_error=reauthentication_failed" in response.headers["location"]
    assert client.get("/api/v1/me").json()["csrf_token"] == ids["csrf"]
