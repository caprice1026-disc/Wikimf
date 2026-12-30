"""Wikimf's only production issuer. Never take endpoints or keys from an ID token."""
import os
import re
import time
from datetime import datetime, timezone
from pathlib import Path

from authlib.integrations.httpx_client import AsyncOAuth2Client
from authlib.jose import JsonWebKey, JsonWebToken
from authlib.oidc.core import CodeIDToken
from authlib.oauth2.rfc7636 import create_s256_code_challenge
from authlib.oauth2.rfc6749.parameters import prepare_grant_uri

from .db import utc

ISSUER = "https://auth.yurufuwasystem.dev/realms/yurufuwa"
# The database's unique (provider, subject) pair maps to this issuer exclusively.
PROVIDER = "yurufuwa"
CLIENT_ID = "wikimf"
PROTOCOL = ISSUER + "/protocol/openid-connect"
AUTHORIZATION = PROTOCOL + "/auth"
TOKEN = PROTOCOL + "/token"
KEYS = PROTOCOL + "/certs"
CALLBACK = "/api/v1/auth/oidc/callback"


def client_secret():
    path = os.getenv("OIDC_CLIENT_SECRET_FILE")
    if path:
        return Path(path).read_text(encoding="utf-8").strip()
    return os.getenv("OIDC_CLIENT_SECRET", "").strip()


def authorize(origin, state, flow):
    options = {"max_age": "0", "prompt": "login"} if flow.session_hash else {"max_age": "28800"}
    return prepare_grant_uri(
        AUTHORIZATION, CLIENT_ID, "code", redirect_uri=origin + CALLBACK, scope="openid",
        state=state, nonce=flow.nonce, code_challenge_method="S256",
        code_challenge=create_s256_code_challenge(flow.verifier), **options,
    )


def verified_identity(grant, keys, flow):
    # Authlib verifies the IdP signature and the OIDC authorization code claims.
    claims = JsonWebToken(["RS256"]).decode(
        grant["id_token"], key=JsonWebKey.import_key_set(keys), claims_cls=CodeIDToken,
        claims_options={"iss": {"value": ISSUER}, "aud": {"value": CLIENT_ID}},
        claims_params={"client_id": CLIENT_ID, "nonce": flow.nonce, "access_token": grant["access_token"]},
    )
    claims.validate()
    if claims.get("azp") != CLIENT_ID or claims["aud"] not in (CLIENT_ID, [CLIENT_ID]):
        raise ValueError("wrong audience")
    started = int(utc(flow.started_at).timestamp())
    now = int(time.time())
    if any(type(claims.get(key)) is not int for key in ("iat", "exp", "auth_time")):
        raise ValueError("missing timestamps")
    if not (0 < claims["auth_time"] <= claims["iat"] <= now < claims["exp"]) or claims["iat"] < started:
        raise ValueError("invalid token lifetime")
    if flow.session_hash and claims["auth_time"] < started:
        raise ValueError("explicit authentication required")
    subject = claims["sub"]
    if not isinstance(subject, str) or not subject.strip() or len(subject) > 200:
        raise ValueError("invalid subject")
    username = claims.get("preferred_username")
    if not isinstance(username, str) or not re.fullmatch("[a-z0-9_]{3,20}", username):
        raise ValueError("invalid common ID")
    name = claims.get("name", "")
    if not isinstance(name, str) or len(name.encode("utf-16-le")) > 128:
        raise ValueError("invalid display name")
    name = name.strip()
    label = f"{name} (@{username})" if name else f"@{username}"
    return subject, label, datetime.fromtimestamp(claims["auth_time"], timezone.utc)


async def exchange(origin, code, flow, secret):
    async with AsyncOAuth2Client(
        CLIENT_ID, secret, token_endpoint_auth_method="client_secret_basic",
        redirect_uri=origin + CALLBACK, timeout=10, follow_redirects=False, trust_env=False,
    ) as client:
        async def get_json(url):
            response = await client.request("GET", url, withhold_token=True)
            response.raise_for_status()
            return response.json()

        metadata = await get_json(ISSUER + "/.well-known/openid-configuration")
        expected = {"issuer": ISSUER, "authorization_endpoint": AUTHORIZATION,
                    "token_endpoint": TOKEN, "jwks_uri": KEYS}
        if any(metadata.get(key) != value for key, value in expected.items()):
            raise ValueError("OIDC configuration mismatch")
        grant = await client.fetch_token(TOKEN, grant_type="authorization_code",
                                         code=code, code_verifier=flow.verifier)
        return verified_identity(grant, await get_json(KEYS), flow)
