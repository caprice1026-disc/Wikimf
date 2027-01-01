"""Smoke-test the production stack locally, without publishing ports or using real credentials."""
import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = "https://wikimf.yurufuwasystem.dev"

# Executed inside the test network, where Nginx shares the backend's loopback.
PROBE = """
import httpx, re, ssl
from urllib.parse import parse_qs, urlsplit
from xml.etree import ElementTree

origin = 'https://wikimf.yurufuwasystem.dev'
headers = {'Host': urlsplit(origin).hostname, 'Origin': origin}
with httpx.Client(base_url='http://127.0.0.1:8000', trust_env=False) as api:
    assert api.get('/health').json()['status'] == 'ok'
    assert api.get('/openapi.json').status_code == 404
    assert api.get('/lan-login').status_code == 404

ctx = ssl.create_default_context(cafile='/tls/origin.pem')
with httpx.Client(base_url='https://127.0.0.1', headers=headers, verify=ctx, trust_env=False) as guest:
    assert guest.get('/').status_code == 400
ctx.load_cert_chain('/tls/origin.pem', '/tls/origin.key')
with httpx.Client(base_url='https://127.0.0.1', headers=headers, verify=ctx, trust_env=False) as client:
    html = client.get('/').text
    assert '<div id="root">' in html and client.get('/app/settings/privacy').text == html
    policy = client.get('/privacy')
    assert policy.status_code == 200 and policy.headers['content-type'].startswith('text/html')
    assert 'privacy-v1' in policy.text and '/app/settings/privacy' in policy.text
    assert 'id="delete"' in policy.text and 'id="contact"' in policy.text
    robots = client.get('/robots.txt')
    assert robots.status_code == 200 and robots.headers['content-type'].startswith('text/plain')
    assert robots.text.splitlines() == ['Sitemap: ' + origin + '/sitemap.xml']
    sitemap = client.get('/sitemap.xml')
    assert sitemap.status_code == 200 and sitemap.headers['content-type'].split(';')[0] in ('application/xml', 'text/xml')
    root = ElementTree.fromstring(sitemap.content)
    ns = '{http://www.sitemaps.org/schemas/sitemap/0.9}'
    assert root.tag == ns + 'urlset' and len(root) == 2
    for url, path in zip(root, ('/', '/privacy')):
        assert url.tag == ns + 'url' and len(url) == 1 and url[0].tag == ns + 'loc'
        assert len(url[0]) == 0 and url[0].text == origin + path
    assets = re.findall(r'(?:href|src)="(/assets/[^"]+)"', html)
    assert any(path.endswith('.js') for path in assets)
    for path in assets:
        asset = client.get(path)
        assert asset.status_code == 200 and asset.text != html and '/lan-login' not in asset.text
    for path in ('/assets/missing.js', '/lan-login', '/docs', '/openapi.json', '/health', '/.env'):
        assert client.get(path).status_code == 404
    assert client.get('/api/v1/config').json()['dashboard_url'] == origin
    for path, code in [('/api/v1/me', 401), ('/api/v1/missing', 404)]:
        r = client.get(path)
        assert r.status_code == code and r.headers['content-type'].startswith('application/json')
        assert r.headers['cache-control'] == 'no-store'
    assert client.get('/api/v1/auth/google/start').status_code == 404
    assert client.get('/api/v1/auth/github/start').status_code == 404
    r = client.get('/api/v1/auth/oidc/start')
    target = urlsplit(r.headers['location'])
    assert target.hostname == 'auth.yurufuwasystem.dev'
    query = parse_qs(target.query)
    assert query['redirect_uri'] == [origin + '/api/v1/auth/oidc/callback']
    assert query['client_id'] == ['wikimf'] and query['scope'] == ['openid']
    assert query['code_challenge_method'] == ['S256'] and query['nonce']
    assert r.headers['set-cookie'].startswith('__Host-wikimf_oauth=') and 'secure' in r.headers['set-cookie'].lower()
    response = client.get('/api/v1/auth/oidc/callback', params={'state':query['state'][0],
                          'iss':'https://auth.yurufuwasystem.dev/realms/yurufuwa','error':'access_denied'})
    assert response.status_code == 303 and 'oauth_cancelled' in response.headers['location']
print('PASS: client certificate, SPA, API, OIDC redirect and cancellation')
"""


def main():
    if not __debug__:
        raise SystemExit("Run without -O so all verification checks are enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dashboard", type=Path, default=ROOT / "apps/dashboard/dist")
    parser.add_argument("--image", help="Use a locally built release candidate and retain it after testing.")
    args = parser.parse_args()
    dist = args.dashboard.resolve()
    if not (dist / "index.html").is_file():
        raise SystemExit("Build the production Dashboard first.")
    project = "wikimf-check-" + secrets.token_hex(6)
    image = args.image or project + ":test"
    env = {k: v for k, v in os.environ.items() if not k.startswith(("WIKIMF_", "COMPOSE_"))}
    env.update(WIKIMF_BACKEND_IMAGE=image, WIKIMF_POSTGRES_PASSWORD=secrets.token_hex(32),
               WIKIMF_DB_PASSWORD=secrets.token_hex(32) + "@%40", WIKIMF_SESSION_SECRET=secrets.token_hex(32))
    env["WIKIMF_OIDC_SECRET_FILE"] = str(ROOT / ".tmp" / "unused-test-secret")

    def run(*args, capture=False):
        return subprocess.run(args, env=env, cwd=ROOT, check=True, text=True,
                              stdout=subprocess.PIPE if capture else None).stdout

    cmd = ["docker", "compose", "-p", project, "--env-file", ".env.production.example",
           "-f", "compose.prod.yaml"]
    config = json.loads(run(*cmd, "config", "--format", "json", capture=True))
    db, api = (config["services"][s] for s in ("db", "backend"))
    assert not db.get("ports") and len(api["ports"]) == 1
    port = api["ports"][0]
    assert (port["host_ip"], str(port["published"]), port["target"]) == ("127.0.0.1", "18080", 8000)
    assert api["environment"]["ENVIRONMENT"] == "production"
    assert "LAN_TEST_MODE" not in api["environment"] and api["environment"]["API_ORIGIN"] == ORIGIN
    assert api["environment"]["FORWARDED_ALLOW_IPS"] == config["networks"]["default"]["ipam"]["config"][0]["gateway"]
    assert env["WIKIMF_POSTGRES_PASSWORD"] not in api["environment"].values()

    (ROOT / ".tmp").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT / ".tmp") as tmp:
        work = Path(tmp)
        secret = work / "wikimf_secret"
        secret.write_text(secrets.token_hex(32), encoding="ascii")
        secret.chmod(0o444 if os.name != "nt" else 0o600)
        env["WIKIMF_OIDC_SECRET_FILE"] = str(secret)
        tls = work / "tls"
        tls.mkdir()
        run("docker", "run", "--rm", "--network", "none", "-v", f"{tls}:/tls",
            "--entrypoint", "openssl", db["image"], "req", "-x509", "-nodes", "-days", "1",
            "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-subj", "/CN=local",
            "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", "/tls/origin.key", "-out", "/tls/origin.pem")
        (tls / "origin-pull-ca.pem").write_bytes((tls / "origin.pem").read_bytes())
        nginx = (ROOT / "deploy/wikimf.nginx.conf").read_text(encoding="utf-8")
        (work / "default.conf").write_text(nginx.replace("127.0.0.1:18080", "127.0.0.1:8000"), encoding="utf-8")
        override = work / "verify.yaml"
        override.write_text(f"""services:
  backend:
    pull_policy: never
    ports: !reset []
    volumes:
      - {tls.as_posix()}:/tls:ro
  nginx:
    image: nginx:1.28.3-alpine
    network_mode: service:backend
    volumes:
      - {tls.as_posix()}:/etc/nginx/ssl/yurufuwasystem.dev:ro
      - {work.as_posix()}/default.conf:/etc/nginx/conf.d/default.conf:ro
      - {dist.as_posix()}:/var/www/wikimf/current:ro
    healthcheck:
      test: ["CMD", "nginx", "-t"]
      interval: 2s
      retries: 15
networks:
  default: !override {{internal: true}}
""", encoding="utf-8")
        cmd.extend(["-f", str(override)])
        isolated = json.loads(run(*cmd, "config", "--format", "json", capture=True))
        assert isolated["networks"]["default"]["internal"]
        assert not any(s.get("ports") for s in isolated["services"].values())
        if args.image:
            run("docker", "image", "inspect", "--format", "{{.Id}}", image)
        else:
            run("docker", "build", "-q", "-t", image, "-f", "apps/backend/Dockerfile", ".")
        try:
            run(*cmd, "up", "--no-build", "--wait", "--wait-timeout", "120")
            result = run(*cmd, "exec", "-T", "db", "psql", "-U", "postgres", "-d", "wikimf", "-Atc",
                         "SELECT rolsuper, rolcreatedb, rolcreaterole, pg_get_userbyid(relowner) "
                         "FROM pg_roles, pg_class WHERE rolname='wikimf' AND relname='users'", capture=True)
            assert result.strip() == "f|f|f|wikimf"
            run(*cmd, "exec", "-T", "backend", "python", "scripts/backend_ops.py", "export-safety",
                "--file", "/tmp/check-ledger.json")
            run(*cmd, "exec", "-T", "backend", "python", "-m", "alembic", "-c", "apps/backend/alembic.ini", "check")
            run(*cmd, "exec", "-T", "-u", "0", "backend", "python", "-c", PROBE)
        finally:
            run(*cmd, "down", "--volumes")
            if not args.image:
                run("docker", "image", "rm", image)


if __name__ == "__main__":
    main()
