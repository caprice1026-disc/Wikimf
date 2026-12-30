import hashlib
import secrets
from datetime import timedelta

from sqlalchemy import select

from .articles import APIError
from .db import Device, Identity, User, WebSession, now, utc

COOKIE = "wikimf_session"
RECENT_AUTH = timedelta(minutes=10)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def token():
    return secrets.token_urlsafe(32)


def hash_user_code(code, salt=None):
    salt = salt or secrets.token_hex(16)
    value = hashlib.pbkdf2_hmac("sha256", code.upper().encode(), bytes.fromhex(salt), 600_000).hex()
    return salt + ":" + value


def verify_user_code(code, saved):
    return secrets.compare_digest(hash_user_code(code, saved.split(":", 1)[0]), saved)


def require_recent_auth(web):
    if not web or not web.authenticated_at or not timedelta(0) <= now() - utc(web.authenticated_at) < RECENT_AUTH:
        raise APIError("reauthentication_required", 403)


def issue_web_session(db, user_id):
    secret = token()
    session = WebSession(token_hash=digest(secret), user_id=user_id, csrf_token=token(), authenticated_at=now(), expires_at=now() + timedelta(days=7))
    db.add(session)
    db.flush()
    return secret, session


def identify(db, provider, subject, display_name):
    identity = db.scalar(select(Identity).where(Identity.provider == provider, Identity.subject == subject))
    if identity:
        return db.get(User, identity.user_id)
    user = User(display_name=display_name[:100] or "Reader")
    db.add(user)
    db.flush()
    db.add(Identity(user_id=user.id, provider=provider, subject=subject))
    db.flush()
    return user


def authenticate(request, db, *, web_only=False, scope="reading:read"):
    header = request.headers.get("authorization", "")
    device, web = None, None
    if header:
        if not header.startswith("Bearer ") or web_only:
            raise APIError("insufficient_scope", 403)
        device = db.scalar(select(Device).where(Device.token_hash == digest(header[7:])))
        if not device or device.revoked_at or utc(device.expires_at) <= now():
            raise APIError("invalid_device_token", 401)
        if scope not in device.scopes:
            raise APIError("insufficient_scope", 403)
        user_id = device.user_id
    else:
        secret = request.cookies.get(request.app.state.cookie)
        web = db.get(WebSession, digest(secret)) if secret else None
        if not web or utc(web.expires_at) <= now():
            raise APIError("authentication_required", 401)
        user_id = web.user_id
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            supplied = request.headers.get("x-csrf-token", "")
            if not secrets.compare_digest(supplied, web.csrf_token):
                raise APIError("csrf_failed", 403)
    user = db.get(User, user_id)
    if not user:
        raise APIError("authentication_required", 401)
    return user, device, web
