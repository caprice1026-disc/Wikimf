"""The UI formats minutes, while server goal/evidence remains milliseconds."""
import pytest
from wikimf.db import User
from wikimf.projection import achievements


@pytest.mark.parametrize('ms,earned', [(0,False),(90_000,False),(3_599_999,False),(3_600_000,True)])
def test_reading_hour_uses_active_time_not_estimated_characters(ms,earned):
    projection={'records':[], 'activities':[], 'spans':[(1_760_000_000_000,1_760_000_000_000+ms,'fixture','jawiki','session')] if ms else [], 'increments':[(1_760_000_000_000,'fixture','jawiki',999_999)]}
    hour=next(x for x in achievements(projection) if x['id']=='reading-hour')
    assert hour['progress']==ms
    assert hour['target']==3_600_000
    assert hour['earned'] is earned


@pytest.mark.parametrize("visible", [False, True])
@pytest.mark.parametrize("share_time", [False, True])
@pytest.mark.parametrize("share_badges", [False, True])
def test_public_milestones_respect_independent_visibility(env, monkeypatch, visible, share_time, share_badges):
    app, client, ids = env
    with app.state.sessions() as db:
        user = db.get(User, ids["user_id"])
        user.profile_public = visible
        user.publish_total_time = share_time
        user.publish_achievements = share_badges
        db.commit()

    start = 1_760_000_000_000
    duration = 4_100_000
    projection = {
        "records": [{"inferred_state": "viewed", "effective_state": "viewed"} for _ in range(12)],
        "activities": [],
        "spans": [(start, start + duration, "fixture", "jawiki", "session")],
        "increments": [],
    }
    monkeypatch.setattr("wikimf.main.replay", lambda db, user_id: projection)
    mine = client.get("/api/v1/me/achievements").json()["items"]
    assert {item["id"]: item["progress"] for item in mine} == {
        "footprints": 12, "reading-hour": duration, "two-languages": 0,
    }
    client.cookies.clear()
    response = client.get(f'/api/v1/profiles/{ids["user_id"]}')
    if not visible:
        assert response.status_code == 404
        assert "achievements" not in response.json()
        return

    assert response.status_code == 200
    profile = response.json()
    assert set(profile) == {"user_id", "display_name", "active_ms", "achievements"}
    assert profile["active_ms"] == (duration if share_time else None)
    if not share_badges:
        assert profile["achievements"] is None
        return
    badges = {item["id"]: item for item in profile["achievements"]}
    assert set(badges) == {"footprints", "reading-hour"}
    for item in mine:
        if item["earned"]:
            assert badges[item["id"]] == {
                "id": item["id"], "name": item["name"], "description": item["description"],
                "earned": True, "progress": item["target"], "target": item["target"],
            }
