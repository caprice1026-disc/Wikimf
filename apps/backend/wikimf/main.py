import base64
import json
import os
import secrets
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID
from urllib.parse import parse_qs, urlencode, urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from authlib.common.errors import AuthlibBaseError
from fastapi import Depends, FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from sqlalchemy import delete, select, text
from sqlalchemy.exc import IntegrityError
from starlette.middleware.sessions import SessionMiddleware

from . import oidc
from .articles import APIError, MediaWikiClient, article_json, resolve
from .auth import COOKIE, RECENT_AUTH, authenticate, digest, hash_user_code, identify, issue_web_session, require_recent_auth, token, verify_user_code
from .contracts import BatchGet, DeleteAccount, EventBatch, PairApproval, PairExchange, PairInput, PrivacyInput, ResolveInput, StateInput
from .db import Article, Base, DeletionMarker, Device, DeviceLink, Identity, OidcFlow, ManualState, ReadingEvent, ReadingSession, User, WebSession, database, now, read_snapshot, utc
from .ingest import accept_batch, lock_user
from .projection import achievements, public_achievements, replay, stamp, stats

PREFIX = "/api/v1"
VISIBILITY_FIELDS = ("profile_public", "publish_total_time", "publish_achievements")


def visible_fields(settings):
    if not settings["profile_public"]:
        return set()
    return {key for key in VISIBILITY_FIELDS if settings[key]}


def _check_production_config(api_origin, dashboard, url, oidc_secret):
    if os.getenv("LAN_TEST_MODE"):
        raise RuntimeError("production must not enable LAN test authentication")
    for origin in (api_origin, dashboard):
        try:
            parsed = urlsplit(origin)
            valid = (parsed.scheme == "https" and parsed.hostname and parsed.username is None
                     and parsed.port != 0 and not parsed.netloc.endswith(":")
                     and origin == "https://" + parsed.netloc and "\\" not in origin
                     and not any(c.isspace() or ord(c) < 32 for c in origin))
        except ValueError:
            valid = False
        if not valid:
            raise RuntimeError("production requires HTTPS origins without credentials, paths or queries")
    if url.get_backend_name() != "postgresql" or len((url.password or "").strip()) < 16:
        raise RuntimeError("production requires PostgreSQL with a password of at least 16 characters")
    secret = os.getenv("SESSION_SECRET", "")
    if len(secret.strip()) < 32 or secret == url.password:
        raise RuntimeError("production requires an independent SESSION_SECRET of at least 32 characters")
    if not oidc_secret or oidc_secret in (secret, url.password):
        raise RuntimeError("production requires an independent OIDC_CLIENT_SECRET_FILE or OIDC_CLIENT_SECRET")


def create_app(database_url=None, mediawiki=None):
    production = os.getenv("ENVIRONMENT", "development") == "production"
    app = FastAPI(title="wikimf",version="0.1.0",openapi_url=None if production else "/openapi.json")
    engine, factory = database(database_url)
    app.state.engine, app.state.sessions = engine, factory
    app.state.mediawiki = mediawiki or MediaWikiClient(os.getenv("WIKIMEDIA_USER_AGENT", "wikimf/0.1 (https://github.com/caprice1026-disc/Wikimf)"))
    api_origin = os.getenv("API_ORIGIN", "http://localhost:8000").rstrip("/")
    dashboard = os.getenv("DASHBOARD_ORIGIN", "http://localhost:5173").rstrip("/")
    app.state.oidc_secret = oidc.client_secret()
    if production:
        _check_production_config(api_origin, dashboard, engine.url, app.state.oidc_secret)
    prefix = "__Host-" if production else ""
    app.state.cookie = prefix + COOKIE
    app.add_middleware(SessionMiddleware, secret_key=os.getenv("SESSION_SECRET") or token(),
                       session_cookie=prefix+"wikimf_oauth", max_age=600, same_site="lax", https_only=production)
    app.add_middleware(CORSMiddleware,allow_origins=[dashboard],allow_credentials=True,allow_methods=["GET","POST","PUT","PATCH","DELETE"],allow_headers=["Content-Type","Authorization","X-CSRF-Token"])
    throttles = defaultdict(list)

    def throttle(request, action, limit=30, window=60):
        # ponytail: process-local abuse limit; front proxy must limit aggregate traffic with multiple workers.
        key = (request.client.host if request.client else "unknown",action)
        t = time.monotonic()
        values = [v for v in throttles[key] if v > t-window]
        throttles[key] = values
        if len(values) >= limit:
            raise APIError("rate_limited",429,True)
        values.append(t)
        if len(throttles)>10000:
            for old in list(throttles):
                if not throttles[old] or throttles[old][-1] <= t-window:
                    del throttles[old]

    def db_session():
        with factory() as session:
            yield session

    def snapshot_session():
        with read_snapshot(factory) as session:
            yield session

    def export_session():
        # SQLite has no row locks; keep raw events and replay in one snapshot.
        # PostgreSQL keeps its READ COMMITTED transaction and user row lock.
        yield from (snapshot_session() if engine.dialect.name == "sqlite" else db_session())

    @app.middleware("http")
    async def boundaries(request, call_next):
        request.state.request_id = secrets.token_hex(12)
        if request.method not in ("GET","HEAD","OPTIONS"):
            body = await request.body()
            if len(body)>262144:
                return error_response(request,APIError("request_too_large",413))
        response = await call_next(request)
        response.headers["X-Request-ID"] = request.state.request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cache-Control"] = "no-store"
        return response

    def error_response(request, exc):
        return JSONResponse(status_code=exc.status,content={"error":{"code":exc.code,"message":"操作を完了できませんでした。","retryable":exc.retryable,"request_id":getattr(request.state,"request_id",None)}})

    @app.exception_handler(APIError)
    async def api_error(request, exc):
        return error_response(request,exc)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        return error_response(request,APIError("invalid_request",422))

    @app.exception_handler(Exception)
    async def internal_error(request, exc):
        return error_response(request,APIError("internal_error",500,True))

    @app.get("/health")
    def health(db=Depends(db_session)):
        try:
            db.execute(text("SELECT 1"))
        except Exception:
            raise APIError("database_unavailable",503,True) from None
        return {"status":"ok","schema_version":1,"measurement_policy_version":"reading-v2"}

    @app.get(PREFIX+"/config")
    def public_config():
        return {"dashboard_url":dashboard}

    def user_json(user, device=None, web=None):
        return {"user_id":user.id,"display_name":user.display_name,"timezone":user.timezone,"recording_epoch":user.recording_epoch,
                "collection_enabled":user.collection_enabled,"csrf_token":web.csrf_token if web else None,"device_id":device.id if device else None,
                "recent_auth_until":(utc(web.authenticated_at)+RECENT_AUTH).isoformat() if web and web.authenticated_at else None}

    def validate_return_to(return_to):
        target = urlsplit(return_to)
        allowed = target.path in ("/home", "/app", "/device-link") or target.path.startswith(("/link-device/","/device-link/","/app/"))
        if len(return_to)>2000 or target.scheme or target.netloc or target.fragment or not allowed:
            raise APIError("invalid_return_url")
        if "\\" in return_to or "//" in return_to or any(ord(c)<32 for c in return_to) or {"token","device_secret","code"}.intersection(parse_qs(target.query)):
            raise APIError("invalid_return_url")
        return return_to

    @app.post(PREFIX+"/auth/oidc/reauthenticate")
    def reauthenticate(request: Request, db=Depends(db_session)):
        user, _, web = authenticate(request, db, web_only=True)
        throttle(request, "reauth", 10)
        if not app.state.oidc_secret:
            raise APIError("provider_not_configured", 503)
        if not db.scalar(select(Identity).where(Identity.user_id == user.id, Identity.provider == oidc.PROVIDER)):
            raise APIError("identity_not_found", 404)
        target = validate_return_to(request.query_params.get("return_to", "/app/settings/account"))
        nonce = token()
        request.session["reauth_intent"] = {"session_hash": web.token_hash, "nonce": nonce,
                                            "created_at": time.time(), "return_to": target}
        return {"authorization_url": api_origin + PREFIX + "/auth/oidc/start?reauth=" + nonce}

    @app.get(PREFIX+"/auth/oidc/start")
    def oauth_start(request: Request, db=Depends(db_session)):
        throttle(request, "oauth", 10)
        if not app.state.oidc_secret:
            raise APIError("provider_not_configured", 503)
        target = validate_return_to(request.query_params.get("return_to", "/home"))
        session_hash = None
        if "reauth" in request.query_params:
            intent = request.session.pop("reauth_intent", None)
            if (not intent or time.time() - intent["created_at"] > 600
                    or not secrets.compare_digest(request.query_params["reauth"].encode(), intent["nonce"].encode())):
                raise APIError("invalid_reauthentication", 400)
            _, _, web = authenticate(request, db, web_only=True)
            if intent["session_hash"] != web.token_hash:
                raise APIError("reauthentication_session_changed", 403)
            session_hash, target = web.token_hash, intent["return_to"]

        # A signed host-only cookie binds the browser. The verifier stays server-side.
        browser = request.session.setdefault("browser", token())
        state = token()
        flow = OidcFlow(state_hash=digest(browser + state), nonce=token(), verifier=secrets.token_urlsafe(48),
                        return_to=target, session_hash=session_hash)
        db.execute(delete(OidcFlow).where(OidcFlow.started_at < now() - timedelta(minutes=10)))
        db.add(flow)
        db.commit()
        return RedirectResponse(oidc.authorize(api_origin, state, flow), status_code=302)

    @app.get(PREFIX+"/auth/oidc/callback")
    async def oauth_callback(request: Request, db=Depends(db_session)):
        params = request.query_params
        browser = request.session.get("browser")
        if not browser or not params.get("state") or len(params.getlist("state")) != 1:
            raise APIError("oauth_invalid_state", 400)
        flow = db.scalar(delete(OidcFlow).where(
            OidcFlow.state_hash == digest(browser + params["state"])).returning(OidcFlow))
        db.commit()  # Even a cancelled or unsuccessful callback consumes the request.
        if not flow or now() - utc(flow.started_at) > timedelta(minutes=10):
            raise APIError("oauth_invalid_state", 400)

        def back(key, value):
            target = flow.return_to
            return RedirectResponse(dashboard + target + ("&" if "?" in target else "?") +
                                    urlencode({key: value}), status_code=303)

        def failed(cancelled=False):
            if flow.session_hash:
                return back("reauth_error", "reauthentication_cancelled" if cancelled else "reauthentication_failed")
            error = "oauth_cancelled" if cancelled else "oauth_failed"
            return RedirectResponse(dashboard + "/login?" + urlencode({"error":error, "returnTo":flow.return_to}), status_code=303)

        if (len(params.multi_items()) != len(params) or params.get("iss") != oidc.ISSUER
                or not app.state.oidc_secret or ("code" in params and "error" in params)):
            return failed()
        if "error" in params or not params.get("code"):
            return failed(params.get("error") == "access_denied")
        try:
            subject, label, authenticated = await oidc.exchange(api_origin, params["code"], flow, app.state.oidc_secret)
        except (AuthlibBaseError, httpx.HTTPError, ValueError, KeyError, TypeError, OverflowError):
            return failed()

        if flow.session_hash:
            try:
                current, _, web = authenticate(request, db, web_only=True)
            except APIError:
                return back("reauth_error", "reauthentication_session_changed")
            if web.token_hash != flow.session_hash:
                return back("reauth_error", "reauthentication_session_changed")
            user = lock_user(db, current.id)
            if not db.scalar(select(Identity).where(Identity.user_id == user.id, Identity.provider == oidc.PROVIDER,
                                                    Identity.subject == subject)):
                return back("reauth_error", "reauthentication_identity_mismatch")
            # A concurrent logout must win even if it committed after the lookup.
            consumed = db.scalar(delete(WebSession).where(
                WebSession.token_hash == flow.session_hash, WebSession.user_id == user.id).returning(WebSession.expires_at))
            if not consumed or utc(consumed) <= now():
                return back("reauth_error", "reauthentication_session_changed")
        else:
            try:
                user = identify(db, oidc.PROVIDER, subject, label)
            except IntegrityError:
                db.rollback()
                return failed()
            old = request.cookies.get(app.state.cookie)
            if old:
                db.execute(delete(WebSession).where(WebSession.token_hash == digest(old)))
        user.display_name = label
        secret, session = issue_web_session(db, user.id)
        # SSO may be hours old: exchanging a code must not reset the step-up clock.
        session.authenticated_at = authenticated
        db.commit()
        response = back("reauthenticated", "1") if flow.session_hash else RedirectResponse(dashboard + flow.return_to, status_code=303)
        response.set_cookie(app.state.cookie, secret, max_age=7*86400, httponly=True, secure=production, samesite="lax", path="/")
        return response

    @app.post(PREFIX+"/auth/logout")
    def logout(request: Request,db=Depends(db_session)):
        user,device,web = authenticate(request,db,web_only=True)
        db.delete(web)
        db.commit()
        response = JSONResponse({"logged_out":True})
        request.session.clear()
        response.delete_cookie(app.state.cookie, path="/", secure=production, httponly=True, samesite="lax")
        return response

    @app.get(PREFIX+"/me")
    def me(request: Request,db=Depends(db_session)):
        return user_json(*authenticate(request,db,scope="profile:read"))

    @app.get(PREFIX+"/me/recording-control")
    def controls(request: Request,db=Depends(db_session)):
        user,device,web = authenticate(request,db)
        markers = db.scalars(select(DeletionMarker).where(DeletionMarker.user_id == user.id))
        return {"user_id":user.id,"device_id":device.id if device else None,"recording_epoch":user.recording_epoch,"collection_enabled":user.collection_enabled,
                "deletion_markers":[{"article_id":m.article_id,"deleted_before":utc(m.deleted_before).isoformat()} for m in markers]}

    # An Android poll can arrive just after the code expires. Only an approval
    # completed on time can be redeemed during these last two polling intervals.
    def exchange_deadline(link):
        return utc(link.expires_at) + timedelta(seconds=10 if link.source == "android_reader" else 0)

    @app.post(PREFIX+"/device-links")
    def start_link(data: PairInput,request: Request,db=Depends(db_session)):
        throttle(request,"pair",10,300)
        secret = token()
        user_code = secrets.token_hex(4).upper()
        link = DeviceLink(source=data.source,display_name=data.display_name,secret_hash=digest(secret),
                          user_code_hash=hash_user_code(user_code),expires_at=now()+timedelta(minutes=5))
        db.add(link)
        db.commit()
        return {"link_id":link.id,"device_secret":secret,"user_code":user_code,"verification_url":dashboard+"/link-device/"+link.id,
                "expires_at":utc(link.expires_at).isoformat(),"poll_interval_seconds":5,
                "exchange_expires_at":exchange_deadline(link).isoformat()}

    def get_link(db,link_id,*,exchange=False):
        link = db.scalar(select(DeviceLink).where(DeviceLink.id == str(link_id)).with_for_update())
        if not link or link.exchanged or link.attempts >= 5:
            raise APIError("device_link_expired",410)
        deadline = exchange_deadline(link) if exchange and link.user_id else utc(link.expires_at)
        if deadline <= now():
            raise APIError("device_link_expired",410)
        return link

    @app.get(PREFIX+"/device-links/{link_id}")
    def view_link(link_id: UUID,request: Request,db=Depends(db_session)):
        authenticate(request,db,web_only=True)
        link = get_link(db,link_id)
        return {"link_id":link.id,"display_name":link.display_name,"source":link.source,
                "scopes":["reading:write","reading:read","profile:read"],"expires_at":utc(link.expires_at).isoformat(),"approved":link.user_id is not None}

    @app.post(PREFIX+"/device-links/{link_id}/approve")
    def approve_link(link_id: UUID,data: PairApproval,request: Request,db=Depends(db_session)):
        user,_,_ = authenticate(request,db,web_only=True)
        user = lock_user(db,user.id)
        link = get_link(db,link_id)
        if link.user_id and link.user_id != user.id:
            raise APIError("device_link_already_approved",409)
        if not verify_user_code(data.user_code,link.user_code_hash):
            link.attempts += 1
            if link.attempts >= 5:
                link.expires_at = now()
            db.commit()
            raise APIError("invalid_user_code",400)
        link.user_id = user.id
        db.commit()
        return {"approved":True}

    @app.post(PREFIX+"/device-links/{link_id}/exchange")
    def exchange_link(link_id: UUID,data: PairExchange,request: Request,db=Depends(db_session)):
        throttle(request,"exchange",30)
        link = get_link(db,link_id,exchange=True)
        if not secrets.compare_digest(digest(data.device_secret),link.secret_hash):
            link.attempts += 1
            if link.attempts >= 5:
                link.expires_at = now()
            db.commit()
            raise APIError("invalid_device_secret",403)
        if link.last_polled_at and now()-utc(link.last_polled_at)<timedelta(seconds=5):
            raise APIError("slow_down",429,True)
        link.last_polled_at = now()
        if not link.user_id:
            db.commit()
            raise APIError("authorization_pending",409,True)
        user = db.get(User,link.user_id)
        if not user:
            raise APIError("authentication_required",401)
        secret = token()
        device = Device(user_id=user.id,source=link.source,display_name=link.display_name,token_hash=digest(secret),expires_at=now()+timedelta(days=90))
        db.add(device)
        link.exchanged = True
        db.commit()
        return {"token":secret,"user_id":user.id,"device_id":device.id,"recording_epoch":user.recording_epoch,"display_name":user.display_name}

    @app.get(PREFIX+"/me/devices")
    def devices(request: Request,db=Depends(db_session)):
        user,_,_ = authenticate(request,db,web_only=True)
        return {"items":[{"device_id":d.id,"display_name":d.display_name,"source":d.source,"created_at":utc(d.created_at).isoformat(),
                          "expires_at":utc(d.expires_at).isoformat(),"last_used_at":utc(d.last_used_at).isoformat() if d.last_used_at else None,"revoked":d.revoked_at is not None} for d in db.scalars(select(Device).where(Device.user_id == user.id))]}

    @app.delete(PREFIX+"/me/devices/{device_id}")
    def revoke(device_id: UUID,request: Request,db=Depends(db_session)):
        user,_,_ = authenticate(request,db,web_only=True)
        lock_user(db,user.id)
        device = db.scalar(select(Device).where(Device.id == str(device_id),Device.user_id == user.id))
        if not device:
            raise APIError("device_not_found",404)
        device.revoked_at = now()
        db.commit()
        return {"revoked":True}

    @app.post(PREFIX+"/articles/resolve")
    def resolve_article(data: ResolveInput,request: Request,db=Depends(db_session)):
        throttle(request,"resolve",60)
        return resolve(db,app.state.mediawiki,data)

    @app.get(PREFIX+"/articles/{article_id}")
    def get_article(article_id: UUID,db=Depends(db_session)):
        article = db.get(Article,str(article_id))
        if not article:
            raise APIError("article_not_found",404)
        return article_json(article,utc(article.resolved_at)<now()-timedelta(hours=1))

    @app.get(PREFIX+"/wikis/{wiki}/pages/{page_id}")
    def get_page(wiki:str,page_id:int,request: Request,db=Depends(db_session)):
        throttle(request,"resolve",60)
        if wiki not in ("jawiki","enwiki") or not 0<page_id<=2147483647:
            raise APIError("invalid_article_identifier")
        return resolve(db,app.state.mediawiki,ResolveInput(wiki=wiki,page_id=page_id))

    @app.post(PREFIX+"/articles/batch-get")
    def batch_get(data:BatchGet,db=Depends(db_session)):
        rows = {a.id:a for a in db.scalars(select(Article).where(Article.id.in_([str(x) for x in data.article_ids])))}
        return {"items":[article_json(rows[str(x)]) for x in data.article_ids if str(x) in rows]}

    @app.post(PREFIX+"/reading-events/batch")
    def reading_batch(data: EventBatch,request: Request,db=Depends(db_session)):
        user,device,_ = authenticate(request,db,scope="reading:write")
        if not device:
            raise APIError("device_token_required",403)
        return accept_batch(db,user,device,data)

    def period(start,end):
        for d in (start,end):
            if d and (d.tzinfo is None or d.utcoffset().total_seconds()!=0):
                raise APIError("invalid_period")
        if start and end and start>=end:
            raise APIError("invalid_period")

    def paginated(items,cursor,limit,key):
        items.sort(key=key,reverse=True)
        if cursor:
            try:
                point = json.loads(base64.urlsafe_b64decode(cursor.encode()).decode())
                items = [item for item in items if list(key(item))<point]
            except (ValueError,TypeError,UnicodeError):
                raise APIError("invalid_cursor") from None
        selected = items[:limit]
        next_cursor = base64.urlsafe_b64encode(json.dumps(key(selected[-1])).encode()).decode() if len(items)>limit else None
        return {"items":selected,"next_cursor":next_cursor}

    @app.get(PREFIX+"/me/articles")
    def library(request: Request,wiki:str|None=None,state:str|None=None,query:str|None=Query(None,max_length=200),sort:str="last_read",cursor:str|None=None,limit:int=Query(50,ge=1,le=100),db=Depends(snapshot_session)):
        user,_,_ = authenticate(request,db)
        if wiki not in (None,"jawiki","enwiki") or state not in (None,"viewed","partial","completed") or sort not in ("last_read","active_ms","title"):
            raise APIError("invalid_filter")
        items = [r for r in replay(db,user.id)["records"] if (not wiki or r["article"]["wiki"] == wiki) and (not state or r["effective_state"] == state) and (not query or query.casefold() in r["article"]["title"].casefold())]
        key = (lambda r:(r["active_ms"],r["article_id"])) if sort == "active_ms" else (lambda r:(r["article"]["title"],r["article_id"])) if sort == "title" else (lambda r:(r["last_read_at"] or "",r["article_id"]))
        return paginated(items,cursor,limit,key)

    @app.get(PREFIX+"/me/activities")
    def activity(request: Request,wiki:str|None=None,source:str|None=None,from_:datetime|None=Query(None,alias="from"),to:datetime|None=None,cursor:str|None=None,limit:int=Query(50,ge=1,le=100),db=Depends(snapshot_session)):
        user,_,_ = authenticate(request,db)
        period(from_,to)
        if wiki not in (None,"jawiki","enwiki") or source not in (None,"android_reader","chrome_extension"):
            raise APIError("invalid_filter")
        items = [a for a in replay(db,user.id)["activities"] if (not wiki or a["article"]["wiki"]==wiki) and (not source or a["source"]==source) and (not from_ or stamp(a["session_started_at"])>=from_.timestamp()*1000) and (not to or stamp(a["session_started_at"])<to.timestamp()*1000)]
        return paginated(items,cursor,limit,lambda a:(a["session_started_at"],a["session_id"]))

    @app.get(PREFIX+"/me/articles/{article_id}")
    def record(article_id:UUID,request:Request,db=Depends(snapshot_session)):
        user,_,_ = authenticate(request,db)
        projected = replay(db,user.id)
        rec = next((r for r in projected["records"] if r["article_id"]==str(article_id)),None)
        if not rec:
            raise APIError("record_not_found",404)
        return {**rec,"activities":[a for a in projected["activities"] if a["article_id"]==str(article_id)]}

    @app.put(PREFIX+"/me/articles/{article_id}/state")
    def set_state(article_id:UUID,data:StateInput,request:Request,db=Depends(db_session)):
        user,_,_ = authenticate(request,db,web_only=True)
        lock_user(db,user.id)
        article = db.get(Article,str(article_id))
        if not article:
            raise APIError("article_not_found",404)
        state = db.scalar(select(ManualState).where(ManualState.user_id==user.id,ManualState.article_id==article.id))
        if not state:
            state = ManualState(user_id=user.id,article_id=article.id,state=data.state)
            db.add(state)
        state.state,state.updated_at = data.state,now()
        db.commit()
        # The write is committed, so its connection is free before reading back.
        with read_snapshot(factory) as snapshot:
            return record(article_id,request,snapshot)

    @app.delete(PREFIX+"/me/articles/{article_id}/state")
    def restore_auto(article_id:UUID,request:Request,db=Depends(db_session)):
        user,_,_ = authenticate(request,db,web_only=True)
        lock_user(db,user.id)
        db.execute(delete(ManualState).where(ManualState.user_id==user.id,ManualState.article_id==str(article_id)))
        db.commit()
        return {"restored":True}

    @app.get(PREFIX+"/me/stats")
    def get_stats(request:Request,from_:datetime|None=Query(None,alias="from"),to:datetime|None=None,wiki:str|None=None,timezone:str|None=None,db=Depends(snapshot_session)):
        user,_,_ = authenticate(request,db)
        period(from_,to)
        tz = timezone or user.timezone
        try:
            ZoneInfo(tz)
        except (ZoneInfoNotFoundError,ValueError):
            raise APIError("invalid_timezone") from None
        if wiki not in (None,"jawiki","enwiki"):
            raise APIError("invalid_filter")
        return stats(replay(db,user.id),from_,to,wiki,tz)

    @app.get(PREFIX+"/me/achievements")
    def get_achievements(request:Request,db=Depends(snapshot_session)):
        user,_,_ = authenticate(request,db)
        return {"items":achievements(replay(db,user.id))}

    def privacy_json(user):
        return {key:getattr(user,key) for key in ("collection_enabled","consent_version","profile_public","publish_total_time","publish_achievements","timezone","display_name")}

    @app.get(PREFIX+"/me/privacy")
    def privacy(request: Request, confirm: bool = False, db=Depends(db_session)):
        user,_,_ = authenticate(request,db,web_only=True)
        if confirm:
            # A timed-out PATCH may still hold the row until commit or rollback.
            user = lock_user(db, user.id, shared=True)
        return privacy_json(user)

    @app.patch(PREFIX+"/me/privacy")
    def patch_privacy(data:PrivacyInput,request:Request,db=Depends(db_session)):
        user,_,web = authenticate(request,db,web_only=True)
        user = lock_user(db,user.id)
        updates = data.model_dump(exclude_unset=True, exclude={"visibility_limit"})
        current = {key: getattr(user, key) for key in VISIBILITY_FIELDS}
        if any(updates.get(key) is True and not current[key] for key in VISIBILITY_FIELDS):
            require_recent_auth(web)
        # Check the locked row, not the snapshot read during authentication.
        # Only newly exposed fields need approval. Never block a reduction.
        if data.visibility_limit is not None:
            exposed = visible_fields(current | updates) - visible_fields(current)
            if not exposed <= visible_fields(data.visibility_limit.model_dump()):
                raise APIError("visibility_conflict", 409)
        elif "visibility_limit" in data.model_fields_set:
            raise APIError("invalid_privacy_settings")
        if any(v is None for v in updates.values()):
            raise APIError("invalid_privacy_settings")
        if updates.get("collection_enabled") and (updates.get("consent_version") or user.consent_version)!="privacy-v1":
            raise APIError("consent_required")
        if "timezone" in updates:
            try:
                ZoneInfo(updates["timezone"])
            except (ZoneInfoNotFoundError,ValueError):
                raise APIError("invalid_timezone") from None
        for key,value in updates.items():
            setattr(user,key,value)
        db.commit()
        return privacy_json(user)

    def clear_history(db,user_id,article_id=None):
        for model in (ReadingEvent,ReadingSession,ManualState):
            stmt = delete(model).where(model.user_id==user_id)
            if article_id:
                stmt = stmt.where(model.article_id==article_id)
            db.execute(stmt)

    @app.delete(PREFIX+"/me/articles/{article_id}/history")
    def delete_article_history(article_id:UUID,request:Request,db=Depends(db_session)):
        user,_,_ = authenticate(request,db,web_only=True)
        user = lock_user(db,user.id)
        article = db.get(Article,str(article_id))
        if not article:
            raise APIError("article_not_found",404)
        clear_history(db,user.id,article.id)
        marker = db.scalar(select(DeletionMarker).where(DeletionMarker.user_id==user.id,DeletionMarker.article_id==article.id))
        if not marker:
            marker = DeletionMarker(user_id=user.id,article_id=article.id)
            db.add(marker)
        # Cover every pre-delete observation accepted within the clock-skew window.
        from .ingest import CLOCK_SKEW
        marker.deleted_before = now()+CLOCK_SKEW
        db.commit()
        return {"deleted":True,"recording_epoch":user.recording_epoch}

    @app.delete(PREFIX+"/me/history")
    def delete_history(request:Request,db=Depends(db_session)):
        user,_,web = authenticate(request,db,web_only=True)
        require_recent_auth(web)
        user = lock_user(db,user.id)
        clear_history(db,user.id)
        user.recording_epoch += 1
        db.commit()
        return {"deleted":True,"recording_epoch":user.recording_epoch}

    @app.post(PREFIX+"/me/export")
    def export(request:Request,db=Depends(export_session)):
        user,_,_ = authenticate(request,db,web_only=True)
        lock_user(db,user.id)
        data = replay(db,user.id)
        return {"export_version":1,"user":{"user_id":user.id,"display_name":user.display_name,"timezone":user.timezone},"privacy":privacy_json(user),
                "articles":data["records"],"activities":data["activities"],"events":[e.payload for e in db.scalars(select(ReadingEvent).where(ReadingEvent.user_id==user.id).order_by(ReadingEvent.id))]}

    @app.delete(PREFIX+"/me")
    def delete_account(data:DeleteAccount,request:Request,db=Depends(db_session)):
        user,_,web = authenticate(request,db,web_only=True)
        require_recent_auth(web)
        user = lock_user(db,user.id)
        clear_history(db,user.id)
        for model in (DeletionMarker,Identity,WebSession,DeviceLink,Device):
            db.execute(delete(model).where(model.user_id==user.id))
        db.delete(user)
        db.commit()
        response = JSONResponse({"deleted":True})
        request.session.clear()
        response.delete_cookie(app.state.cookie, path="/", secure=production, httponly=True, samesite="lax")
        return response

    @app.get(PREFIX+"/profiles/{user_id}")
    def profile(user_id:UUID,db=Depends(snapshot_session)):
        user = db.get(User,str(user_id))
        if not user or not user.profile_public:
            raise APIError("profile_not_found",404)
        data = replay(db, user.id)
        return {
            "user_id": user.id,
            "display_name": user.display_name,
            "active_ms": stats(data)["activity"]["active_ms"] if user.publish_total_time else None,
            "achievements": public_achievements(data) if user.publish_achievements else None,
        }

    return app


app = create_app()
