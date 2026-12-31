from concurrent.futures import ThreadPoolExecutor
from itertools import product
from threading import Event

import pytest
from sqlalchemy import event

from conftest import web_headers
from wikimf import main
from wikimf.db import User

PATH = "/api/v1/me/privacy"
FIELDS = ("profile_public", "publish_total_time", "publish_achievements")


def audience(settings):
    if not settings["profile_public"]:
        return set()
    items = {"id", "name"}
    if settings["publish_total_time"]:
        items.add("time")
    if settings["publish_achievements"]:
        items.add("titles")
    return items


def test_only_new_exposure_outside_preview_is_rejected(env):
    app, client, ids = env
    choices = [dict(zip(FIELDS, bits)) for bits in product((False, True), repeat=3)]
    rejected = 0
    for initial, latest, desired in product(choices, repeat=3):
        with app.state.sessions() as db:
            user = db.get(User, ids["user_id"])
            for key, value in latest.items():
                setattr(user, key, value)
            db.commit()
        changes = {key: desired[key] for key in FIELDS if desired[key] != initial[key]}
        expected = latest | changes
        body = dict(changes)
        if any(changes.values()):
            body["visibility_limit"] = desired
        response = client.patch(PATH, headers=web_headers(ids), json=body)
        if audience(expected) - audience(latest) - audience(desired):
            assert response.status_code == 409
            assert response.json()["error"]["code"] == "visibility_conflict"
            rejected += 1
        else:
            assert response.status_code == 200
            assert "visibility_limit" not in response.json()
            assert {k: response.json()[k] for k in FIELDS} == expected
    assert rejected == 30


def test_update_between_authentication_and_lock_requires_review(env, monkeypatch):
    app, client, ids = env
    headers = web_headers(ids)
    # Older clients can still write an individual field.
    assert client.patch(PATH, headers=headers, json={"publish_total_time": True}).status_code == 200
    lock = main.lock_user

    def concurrent_change(db, user_id):
        with app.state.sessions() as other:
            other.get(User, user_id).publish_achievements = True
            other.commit()
        return lock(db, user_id)

    limit = dict(profile_public=True, publish_total_time=True, publish_achievements=False)
    patch = dict(profile_public=True, collection_enabled=False, visibility_limit=limit)
    with monkeypatch.context() as change:
        change.setattr(main, "lock_user", concurrent_change)
        assert client.patch(PATH, headers=headers, json=patch).status_code == 409
    actual = client.get(PATH).json()
    assert actual["collection_enabled"] and actual["publish_achievements"]
    assert not actual["profile_public"]
    limit["publish_achievements"] = True
    saved = client.patch(PATH, headers=headers, json=patch)
    assert saved.status_code == 200
    assert saved.json()["profile_public"] and not saved.json()["collection_enabled"]


def test_limit_is_strict_and_never_writes_settings(env):
    _, client, ids = env
    headers = web_headers(ids)
    limit = dict.fromkeys(FIELDS, True)
    before = client.get(PATH).json()
    for invalid in ({}, limit | {"profile_public": 1}, limit | {"extra": False}):
        body = {"visibility_limit": invalid, "profile_public": True}
        assert client.patch(PATH, headers=headers, json=body).status_code == 422
    assert client.patch(PATH, headers=headers, json={"visibility_limit": limit}).json() == before


def test_only_recovery_reads_refresh_the_authenticated_row(env, monkeypatch):
    app, client, ids = env
    lock = main.lock_user
    calls = []

    def finish_write(db, user_id, *, shared):
        calls.append(shared)
        with app.state.sessions() as other:
            other.get(User, user_id).profile_public = True
            other.commit()
        return lock(db, user_id, shared=shared)

    monkeypatch.setattr(main, "lock_user", finish_write)
    assert not client.get(PATH).json()["profile_public"]
    assert calls == []
    assert client.get(PATH, params={"confirm": "true"}).json()["profile_public"]
    assert calls == [True]


def test_recovery_waits_for_pending_privacy_commit(env):
    app, client, ids = env
    engine = app.state.engine
    if engine.dialect.name != "postgresql":
        pytest.skip("requires PostgreSQL shared row locks")
    reading = Event()

    def on_query(connection, cursor, statement, parameters, context, many):
        if "FOR SHARE" in statement:
            reading.set()

    event.listen(engine, "before_cursor_execute", on_query)
    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            with app.state.sessions() as writer:
                main.lock_user(writer, ids["user_id"]).profile_public = True
                writer.flush()
                response = pool.submit(client.get, PATH, params={"confirm": "true"})
                assert reading.wait(10)
                assert not response.done()
                writer.commit()
            assert response.result(timeout=10).json()["profile_public"]
    finally:
        event.remove(engine, "before_cursor_execute", on_query)
