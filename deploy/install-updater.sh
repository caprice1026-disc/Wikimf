#!/usr/bin/env bash
# Run as root from a trusted source checkout. This does not start Wikimf.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
test "$(id -u)" = 0
test -s /etc/yurufuwa-auth/ghcr.cred
secret=/opt/yurufuwa-auth/shared/.secrets/wikimf_secret
test -s "$secret"
test ! -e /var/www/wikimf/maintenance
if systemctl is-active --quiet wikimf-update.service || systemctl is-active --quiet wikimf-update.timer; then
    echo "Stop the timer and wait for the running update before replacing host tools." >&2
    exit 1
fi
ops=/opt/wikimf/ops
install -d -o root -g root -m 0700 /etc/wikimf /opt/wikimf /opt/wikimf/releases "$ops" "$ops/deploy"
install -d -o root -g root -m 0755 /var/www/wikimf /var/www/wikimf/releases
config=/etc/wikimf/production.env
if [ ! -e "$config" ]; then
    python3 -I -B - "$config" "$secret" <<'PY'
from pathlib import Path
import secrets, sys
with Path(sys.argv[1]).open("x") as f:
    for name in ("POSTGRES_PASSWORD", "DB_PASSWORD", "SESSION_SECRET"):
        print("WIKIMF_" + name + "=" + secrets.token_hex(32), file=f)
    print("WIKIMF_OIDC_SECRET_FILE=" + sys.argv[2], file=f)
PY
fi
test "$(stat -c '%u:%a' "$config")" = "0:600"
install -m 0600 deploy/update.py deploy/fetch_release.py compose.prod.yaml "$ops/"
install -m 0600 deploy/init-app.sql deploy/wikimf.nginx.conf "$ops/deploy/"
install -m 0644 deploy/wikimf-update.{service,timer} /etc/systemd/system/
WIKIMF_BACKEND_IMAGE=wikimf-validation:local docker compose --env-file "$config" -f "$ops/compose.prod.yaml" config --quiet
systemd-analyze verify /etc/systemd/system/wikimf-update.{service,timer}
systemctl daemon-reload
systemd-run --unit=wikimf-updater-check --quiet --pipe --wait --collect \
    -p RuntimeDirectory=wikimf -p RuntimeDirectoryMode=0700 -p UMask=0077 \
    -p LoadCredentialEncrypted=yurufuwa-auth-ghcr:/etc/yurufuwa-auth/ghcr.cred \
    /usr/bin/python3 -I -B "$ops/update.py" --check
echo "Verified. Timer activation is separate."
