# Wikimf の Web 公開手順と CI/CD

対象は `https://wikimf.yurufuwasystem.dev`。Wikimf の Web 版はタグで承認し、GitHub Actions で検査と配布を行う。更新を有効にしたサーバーが配布物を取得する。初回のサーバー準備、公開経路の切り替えと共通ログインの登録は自動化の対象外。

## 手元で確認する

リポジトリ直下で Linux コンテナを動かせる Docker、Compose v2.24.4 以降、Node 24、Python 3.10 以降を使う。Windows では `npm` を `npm.cmd` に読み替える。下記はクリーンな作業コピー向け。既存の LAN 版 dist を残す場合は別ディレクトリに出力し、Python に `--dashboard そのパス` を渡す。

```sh
npm --prefix apps/dashboard ci
npm --prefix apps/dashboard run test:unit
npm --prefix apps/dashboard run build
python scripts/verify_production.py
```

Dashboard は `VITE_API_BASE_URL=/api/v1`、`VITE_LAN_TEST_MODE=0` か両方未設定でビルドする。Vite のローカル環境ファイルを混ぜない。検査は一時証明書と仮の認証情報を作り、標準の Compose 設定でホストに割り当てるポートが API のループバックだけであることを確認する。実行時にはポート割り当てを外して閉じたネットワークを使う。Nginx と API がこの検査中だけネットワークを共有し、転送先を 8000 に置き換える。

`PASS: client certificate, SPA, API, OIDC redirect and cancellation` を確認する。外部の認証画面には進まない。検査用 DB、コンテナ、ネットワーク、証明書は終了時に破棄する。既にビルドしたイメージを `--image` で渡すとその版を検査して保持する。実際のホストでの転送元 IP、Cloudflare、共通アカウントの本人確認、実機同期は別途確認が必要。

## リポジトリと配布方法

**既存リポジトリの main と Web 専用タグを使う。** API、Dashboard、端末アプリ、API 契約を同じコミットで照合できる。通常は短期ブランチで修正し、プルリクエスト（PR）で確認して main に統合する。Web の公開候補には `web-v0.1.1` などのタグを付ける。既存の `v0.1.5-lan.1` と分離し、公開済みタグは付け替えない。複数の旧版に同時に修正を配るときだけ `release/0.1` などを用意する。サーバーの管理担当とコードの編集権限を分ける必要が生じたら、配備手順だけを非公開の別リポジトリに分ける。

### 1. PR と main の自動検査

[Validate MVP](../../.github/workflows/ci.yml) は API、共通計測と拡張、Dashboard、Android、LAN を検査する。dashboard ジョブでは通常ビルドに続き、リポジトリ直下で `python3 scripts/verify_production.py` を実行する。PR、main、既存の LAN 用ブランチで実行し、権限は `contents: read` に限定する。本番の認証情報やサーバー上のランナーは使用しない。

### 2. タグで Web 版を承認する

**サイトマップを含む初回のタグ作成前**に、[ホストの導入手順](../../deploy/README.md) に従って `/opt/wikimf/ops/fetch_release.py` を更新する。旧版の取得プログラムは `dashboard/sitemap.xml` と `dashboard/robots.txt` を拒否する。更新後は両方を含まない旧配布物も受け取れる。Nginx の設定変更は不要。

**リポジトリ所有者による新しい `web-v<major>.<minor>.<patch>` タグの push が、配布の承認になる。** [Release Web](../../.github/workflows/web-release.yml) は追加の承認操作なしで GHCR の API イメージと GitHub Release を公開する。DB や OIDC の秘密情報はビルドに含めず、サーバーでの起動時に渡す。サーバー側の自動更新が有効な場合は、その版の反映も承認することになる。通常の push や別アプリのタグで配布は行わない。

以下はリリース時だけ行う例。main の先頭に対する Validate MVP の成功を確認し、未使用の版番号を選ぶ。不要な先頭ゼロやプレリリース表記は使用しない。既存タグを移動、削除、強制更新しない。

```sh
set -eu
git fetch origin main --tags
tag=web-v0.1.1
git tag -a "$tag" origin/main -m "Wikimf $tag"
git push origin "refs/tags/$tag"
```

1. `verify` が元のリポジトリ、作成者、タグの形式を検査し、タグの指すコミットと main の先頭が同じか照合する。main への push で起動した同じ SHA の最新 CI の成功を最大約45分待つ。
2. `publish` が Dashboard と linux/amd64 用の API イメージをビルドし、その組み合わせを `scripts/verify_production.py --image` で検査する。`ghcr.io/caprice1026-disc/wikimf-backend` が公開設定であることを確認し、検査したイメージを Web タグで登録する。既存の版を上書きしない。
3. `inspect` が別のランナーで [GHCR](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry) から認証なしでイメージを取得する。digest 指定で取得したイメージの ID をテスト済みの ID と照合し、タグ指定でも同じ digest が得られることを確認する。
4. `release` が main とタグ、CI の成功を再確認する。GitHub Release に `wikimf-web-v0.1.1.tar.gz` と `.sha256` を添付し、再取得して照合する。同じ実行に `verified-<実行回数>-<アーカイブのSHA256>` という検証用の Artifact を90日間保存する。

通常 CI は `python -I -B scripts/test_release_web.py` と `python -I -B scripts/test_fetch_release.py` でタグ判定、配布物、サーバー側の受け取り条件を検査する。登録ジョブだけが `packages: write`、Release 作成ジョブだけが `contents: write` を使う。認証にはジョブごとの `GITHUB_TOKEN` を使う。サーバー用のトークンや SSH 鍵を GitHub に登録しない。

[タグのルールセット](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository) で `web-v*` の作成者を所有者に限定し、移動と削除を禁止することを推奨する。リリース処理自体はルールの有無に依存しない。タグ側のワークフローが実行されるため、main とワークフローを変更できる人も限定する。

### 3. 配布物を確認する

GitHub Release と、対応する Release Web の成功を照合する。配布物の確認例は `sha256sum --check wikimf-web-v0.1.1.tar.gz.sha256`。配布元も検証してから展開する。`wikimf-web-v0.1.1/` の直下に、タグ・コミット・イメージの digest を記録した `release.json`、その digest に固定した `compose.prod.yaml`、`.env.production.example`、`deploy/`、ビルド済みの `dashboard/` が入る。

CI の完了待ちで時間切れになった場合は、同じ SHA が main の先頭であることを確認し、タグを作成した本人が再実行する。GHCR 登録後の検査で停止した場合は、登録済みのイメージを上書きしない。検証結果がそろわなければ配備せず、原因を直して新しい版を作る。

## サーバーの準備と初回の配備

初期化、動作確認、更新の有効化は [サーバーの導入手順](../../deploy/README.md) に従う。既存の認証サービスと Wikimf は独立した Compose プロジェクトとして扱う。開発用と LAN 用の Compose 設定は本番用の構成に重ねない。

### 共通ログインの確認

Wikimf が使う Web 用クライアントは1つ。Google・GitHub の登録とアカウント連携は共通認証側で管理する。各事業者のクライアント ID とシークレットは Wikimf に設定しない。

| 設定 | 値 |
|---|---|
| 発行元 | `https://auth.yurufuwasystem.dev/realms/yurufuwa` |
| クライアント ID | `wikimf` |
| コールバック | `https://wikimf.yurufuwasystem.dev/api/v1/auth/oidc/callback` |
| 認証方式 | Authorization Code、PKCE S256、`client_secret_basic`、`scope=openid` |
| プライバシーポリシー | `https://wikimf.yurufuwasystem.dev/privacy` |

利用者のブラウザから共通ログイン画面と登録済みの戻り先に、Wikimf の Backend から発行元の設定・トークン・公開鍵の各エンドポイントに HTTPS で到達できることを確かめる。認証サーバーの稼働と、本物のアカウントで Wikimf に戻ってログインできることは個別に確認する。動作は [OIDC の実装](../../apps/backend/wikimf/oidc.py) と [API 契約](../../packages/contracts/api.md) を参照する。

旧方式で作成済みの利用者がいる場合は切り替え前に移行方針を決める。`0005_oidc_flows` は認証要求を管理するテーブルを追加する。旧 ID と共通アカウントの自動結合は行わない。過去のデータを引き継ぐ場合は双方の本人確認が必要となる。

### ホストに置く設定

[初期化スクリプト](../../deploy/install-updater.sh) は `/etc/wikimf/production.env`（root 所有、0600）がなければ作成し、DB 管理者、アプリ用 DB ユーザー、セッション署名に独立した乱数を設定する。既存のファイルは上書きしない。項目は [本番用の設定例](../../.env.production.example) を参照する。秘密値を Git、CI、ログや配布物に含めない。検査には `docker compose config --quiet` を使い、展開された環境変数を表示しない。配布物では `compose.prod.yaml` の API イメージが digest で固定されるため、ホストの設定ファイルに `WIKIMF_BACKEND_IMAGE` を記入する必要はない。

| 用途 | 保存先と使い方 |
|---|---|
| OIDC のシークレット | ホストの `WIKIMF_OIDC_SECRET_FILE` に `/opt/yurufuwa-auth/shared/.secrets/wikimf_secret` を指定する。[Compose の secrets](https://docs.docker.com/compose/how-tos/use-secrets/) で Backend だけに渡し、`OIDC_CLIENT_SECRET_FILE=/run/secrets/wikimf_secret` から読む。 |
| 配布物の検証とイメージの取得 | 既存の暗号化済み `/etc/yurufuwa-auth/ghcr.cred` を [systemd の LoadCredentialEncrypted](https://man7.org/linux/man-pages/man5/systemd.exec.5.html) で更新サービスに渡す。GitHub の読み取りと GHCR の pull に限って使う。 |
| 更新プログラム | `/opt/wikimf/ops/update.py` と `/opt/wikimf/ops/fetch_release.py` を配布物と分けて管理する。 |
| 稼働中の版 | `/opt/wikimf/releases/web-vX.Y.Z/` に版ごとに配置する。`/opt/wikimf/current` は現在の版を、`/var/www/wikimf/current` は配信する静的ファイルを指す。 |

初回は `127.0.0.1:18080` と更新プログラムが交互に使うネットワーク `172.30.64.0/28`、`172.30.65.0/28`の競合を確認する。DB はホストにポートを公開しない。[初期化 SQL](../../deploy/init-app.sql) がアプリ用 DB ロールを作り、API 起動時に Alembic がスキーマを更新する。旧版と新版の DB を置けるディスク容量、別保管のバックアップと削除・失効台帳、復旧手順も確認しておく。

## HTTPS と公開経路の確認

公開を決めた時点で [Nginx 設定例](../../deploy/wikimf.nginx.conf) をホストの独立したサイトとして追加する。既存サイトの設定と証明書を上書きしない。証明書の名前・有効期限、既存の Origin Pull CA、Nginx の realip モジュール、[Cloudflare の IP 範囲](https://www.cloudflare.com/ips/)と設定の一致を確認する。認可コードや Cookie をログに残さず、API や個人画面をキャッシュしない。

`sudo nginx -t` の成功後に設定を反映する。Cloudflare のプロキシ、Full (strict)、[Authenticated Origin Pulls](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/set-up/zone-level/) を確認し、対象ホストの AAAA を正しいサーバー IPv6 に向ける。これらを変更する処理はリリースに含まれない。

```sh
curl -4fsS https://wikimf.yurufuwasystem.dev/api/v1/config
curl -6fsS https://wikimf.yurufuwasystem.dev/api/v1/config
curl -sS -o /dev/null -w '%{http_code}\n' https://wikimf.yurufuwasystem.dev/api/v1/me
```

`dashboard_url` が上記 HTTPS 配信元、匿名の `/api/v1/me` が 401、`/app` への直リンクが有効であることを確認する。ログアウトしたブラウザで `/privacy` を開く。運営者、問い合わせ先とバックアップ・削除の説明が実態に合っているか確認する。

[ST 計画](ST-plan.md) に沿って共通ログイン、本人確認、Wikimf からのログアウト、端末連携と同期、同意、削除、既存サイトの動作を確認する。Chrome 拡張は `WIKIMF_API_ORIGIN` と `WIKIMF_DASHBOARD_ORIGIN` に上記配信元を指定して通常版をビルドする。Android の通常版は `https://wikimf.yurufuwasystem.dev/api/v1` を設定する。どちらにも OIDC の秘密値を渡さない。

## 自動更新と復旧

[wikimf-update.timer](../../deploy/wikimf-update.timer) を有効にすると、サーバーは起動後または前回の処理終了から約5分後に現在より新しい Web 版を確認する。GitHub からの SSH 接続やサーバー上の Actions ランナーは使わない。

1. [取得プログラム](../../deploy/fetch_release.py) が所有者とリポジトリ、正式版のタグと main の先頭、CI と Release Web の成功、実行者、Release 作成者、検証用 Artifact を照合する。アーカイブとチェックサムを検査し、許可したファイルだけを展開する。API イメージは `release.json` と Compose が指す同じ digest で取得する。
2. [更新プログラム](../../deploy/update.py) はホストに設置した Compose、初期化 SQL、Nginx 設定と配布物を比較する。イメージの digest 以外に差があれば停止する。変更する場合はホスト側でもレビューし、[導入手順](../../deploy/README.md) に従って管理用ファイルを更新する。
3. `/var/www/wikimf/maintenance` がある間は Nginx が `/api/` に 503 を返す。新しい Compose プロジェクトの DB を起動し、旧版があれば旧 API を停止する。旧 DB を保持したまま `pg_dump` の出力を直接 `pg_restore` に渡し、新しい DB にデータを移す。
4. 新しい版でマイグレーションと Alembic の検査を行う。新 API の `/health` と `/api/v1/config` が成功したら、配信先のリンクを切り替えてメンテナンスを解除する。切り替え中に失敗した場合は旧 DB と旧 API・画面に戻す。復帰に失敗した場合はメンテナンスを維持し、原因を調査する。

通常の更新で保持する旧 DB は長期バックアップを兼ねない。書き込みを再開した後の復旧では古い DB に戻すだけで削除済みの記録や認証情報が復活し得る。DB バックアップと、削除・失効を反映した最新の台帳を別の暗号化保管先で管理する。復旧は [バックアップと復元の手順](operations.md) に従う。運用 DB で `down -v` や自動 downgrade を行わない。
