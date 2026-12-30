# Wikimf の Web 公開手順と CI/CD 案

対象は `https://wikimf.yurufuwasystem.dev`。この文書と設定ファイルを追加した時点ではサーバーは更新されない。公開する版を決めてから「初回の配備」に進む。DNS、OAuth、証明書、秘密情報の設定は手元の検査では変更しない。

## 手元で確認する

リポジトリ直下で Linux コンテナを動かせる Docker、Compose v2.24.4 以降、Node 24、Python 3.10 以降を使う。Windows では `npm` を `npm.cmd` に読み替える。下記はクリーンな作業コピー向け。既存の LAN 版 dist を残す場合は別ディレクトリに出力し、Python に `--dashboard そのパス` を渡す。

```sh
npm --prefix apps/dashboard ci
npm --prefix apps/dashboard run test:unit
npm --prefix apps/dashboard run build
python scripts/verify_production.py
```

Dashboard は `VITE_API_BASE_URL=/api/v1`、`VITE_LAN_TEST_MODE=0` か両方未設定でビルドする。Vite のローカル環境ファイルを混ぜない。検査は一時証明書と仮の認証情報を作り、標準の Compose 設定でホストに割り当てるポートが API のループバックだけであることを確認する。実行時にはポート割り当てを外して閉じたネットワークを使う。Nginx と API がこの検査中だけネットワークを共有し、転送先を 8000 に置き換える。

`PASS: client certificate, SPA, API, GitHub redirect` を確認する。外部の OAuth 画面には進まない。検査用 DB、コンテナ、ネットワーク、証明書は終了時に破棄する。既にビルドしたイメージを `--image` で渡すとその版を検査して保持する。実際のホストでの転送元 IP、Cloudflare、OAuth の本人確認、実機同期は別途確認が必要。

## リポジトリと配布方法の提案

**既存リポジトリの main と Web 専用タグを使う。** API、Dashboard、端末アプリ、API 契約を同じコミットで照合できる。通常は短期ブランチで修正し、プルリクエスト（PR）で確認して main に統合する。Web の公開候補には `web-v0.1.0` などのタグを付ける。既存の `v0.1.5-lan.1` と分離し、公開済みタグは付け替えない。複数の旧版に同時に修正を配るときだけ `release/0.1` などを用意する。サーバーの管理担当とコードの編集権限を分ける必要が生じたら、配備手順だけを非公開の別リポジトリに分ける。

### 1. PR と main の自動検査

既存の `.github/workflows/ci.yml` は API、共通計測と拡張、Dashboard、Android、LAN を検査する。次の案はまだ有効化していない。既存の `dashboard` ジョブの通常ビルド後に次のステップを追加できる。既存の作業ディレクトリ指定をルートに戻すのを忘れない。

```yaml
- name: Verify production Web stack
  working-directory: .
  run: python3 scripts/verify_production.py
```

GitHub の Settings → Rules → Rulesets で main に PR と必須チェックを設定する。CI の権限は `contents: read` で開始し、外部からの PR に本番の秘密値を渡さない。公開リポジトリなのでサーバーを PR 用ランナーとして登録しない。外部 Action は確認済みの完全なコミット SHA に固定する。[GitHub Actions の安全な利用](https://docs.github.com/en/actions/reference/security/secure-use)

### 2. 検査済みの候補を作る

新しい `.github/workflows/web-release.yml` を main に置き、最初は [workflow_dispatch](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch) で手動起動する。ブランチや任意文字列をシェルに渡さず、選択した実行対象が保護された `web-v*` タグであること、対象コミットが main の履歴にあり、その SHA の必須 CI がすべて成功済みであることを検査する。確認できなければ配布を止める。タグの作成者と更新・削除も Rulesets で制限する。

GitHub 管理の Linux ランナーで、タグの同一コミットから Dashboard と API イメージを作る。次はビルドと検査の例。対象サーバーの CPU は amd64。公開処理は含まない。

```sh
set -eu
image="ghcr.io/caprice1026-disc/wikimf-backend:sha-$GITHUB_SHA"
npm --prefix apps/dashboard ci
VITE_API_BASE_URL=/api/v1 VITE_LAN_TEST_MODE=0 npm --prefix apps/dashboard run build
docker build --platform linux/amd64 -t "$image" -f apps/backend/Dockerfile .
python3 scripts/verify_production.py --image "$image"
tar -czf dashboard.tar.gz -C apps/dashboard/dist .
sha256sum dashboard.tar.gz compose.prod.yaml deploy/init-app.sql deploy/wikimf.nginx.conf > SHA256SUMS
```

検査したイメージをそのまま GitHub Container Registry（GHCR）へ送る。タグ用ジョブにだけ `packages: write` を許可し、`GITHUB_TOKEN` で認証する。公開後のイメージを一意に指定する `ghcr.io/caprice1026-disc/wikimf-backend@sha256:…` とコミット SHA、Dashboard、Compose、deploy の2ファイル、SHA256SUMS を同じ候補として保存する。後から main をビルドし直さない。GitHub Release に添付する場合の `contents: write` はそのジョブだけに限定する。[GHCR への配布](https://docs.github.com/en/actions/tutorials/publish-packages/publish-docker-images)

### 3. 承認してからサーバー側で取得する

初回は管理者が候補と変更内容を確認し、サーバー上の操作で配備する。GitHub にサーバーの SSH 秘密鍵を置かずに済み、IPv6 で到達するサーバーに CI から接続する必要もない。GHCR の初期設定は非公開なので、非公開を維持するならホストには対象を読める最小権限の認証情報だけを置く。[GHCR の権限と可視性](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

自動化する段階で GitHub の Settings → Environments に `production` を作り、許可するタグを `web-v*` に限定する。承認者が別にいる場合は必須レビューと自己承認禁止を設定する。単独運用なら管理者の手動反映を維持する。配備を許可するジョブにだけ `environment: production` と `concurrency: {group: wikimf-production, cancel-in-progress: false}` を設定する。サーバーが承認済みの版だけを取得する仕組みを設けるまでは、承認と配備を別操作にする。[環境の設定](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) ・ [同時実行の制御](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)

## 初回の配備（公開を決めた後）

1. `compose.prod.yaml` と `deploy/` の相対パスを維持してサーバーの版別ディレクトリに置く。Dashboard は `/var/www/wikimf/releases/<コミットSHA>/` に展開し、直下に index.html と assets があることを確認する。配布元の SHA とファイルのチェックサムを照合する。開発用・LAN 用の Compose と組み合わせない。
2. [.env.production.example](../../.env.production.example) を元に、サーバーだけに `/etc/wikimf/production.env` を作る。ディレクトリは root 所有で 700、ファイルは 600 にする。イメージには検査した digest を設定する。管理者用 DB パスワード、アプリ用 DB パスワード、セッション鍵には、それぞれ独立した `openssl rand -hex 32` の結果を使う。ログ、チャット、配布物、Git に貼らない。特殊文字がある値は単一引用符で囲む。シェル変数が env ファイルより優先されるため、同名の変数を残さない。[Compose の変数展開](https://docs.docker.com/compose/how-tos/environment-variables/variable-interpolation/)
3. Google と GitHub の Web クライアントを登録し、ID と秘密値を上記ファイルに設定する。画面に両方の選択肢があるため公開モードは両方を必須とする。戻り先は次の2つ。

   - `https://wikimf.yurufuwasystem.dev/api/v1/auth/google/callback`
   - `https://wikimf.yurufuwasystem.dev/api/v1/auth/github/callback`

   プライバシーポリシーの登録先は `https://wikimf.yurufuwasystem.dev/privacy`。トップ、ログイン、Privacy & data から同じ静的文書へ移動できる。一般公開前に、運営者の表記、問い合わせ先、バックアップの保持と削除の運用が実態と一致するか確認する。公開後にログアウトしたブラウザでも本文が読めることを確認する。

4. `127.0.0.1:18080` と `172.30.64.0/28` が空いているか確認する。経路が重なるときは `WIKIMF_NET_PREFIX` に空き範囲の先頭3オクテットを指定する。Docker ゲートウェイと Uvicorn が信頼するアドレスが同時に変わる。転送ヘッダーの信頼先を全員に広げない。[Uvicorn の転送設定](https://uvicorn.dev/settings/)

版別ディレクトリで次を実行する。どの版でも Compose のプロジェクト名を `wikimf-prod` に固定し、同じ DB ボリュームを参照する。通常の `config` は秘密値を展開するため `--quiet` を付ける。

```sh
prod() {
  sudo docker compose -p wikimf-prod --env-file /etc/wikimf/production.env -f compose.prod.yaml "$@"
}
prod config --quiet
prod pull
prod run --rm --no-deps -T backend python -c 'import wikimf.main'
prod up -d --no-build --wait --wait-timeout 150
prod exec -T backend python -m alembic -c apps/backend/alembic.ini current
curl -fsS http://127.0.0.1:18080/health
curl -fsS http://127.0.0.1:18080/api/v1/config
```

DB の初回だけ deploy/init-app.sql が一般ロール wikimf を作る。API はこのロールで DB の表を最新にしてから起動する。現在の末尾は `0004_auth_boundaries`。既存 DB のパスワードは環境変数だけでは変わらない。起動失敗時に既存ボリュームを削除せず、初期化状況とユーザー設定を照合する。

### HTTPS と動作確認

Dashboard の `/var/www/wikimf/current` を検査済みの版へのシンボリックリンクにする。[Nginx 設定例](../../deploy/wikimf.nginx.conf) をホストの独立したサイトとして追加する。既存サイトの設定と証明書を上書きしない。証明書の名前・有効期限、既存の Origin Pull CA、Nginx の realip モジュール、[Cloudflare の IP 範囲](https://www.cloudflare.com/ips/)と設定の一致を確認する。送信元は Cloudflare からだけ受け取り、API への転送時に上書きする。個人情報や OAuth コードを残さないようサイト単位のアクセスログとエラーログを無効にしている。監視には HTTP 成否とサービスの health を使う。

`sudo nginx -t` 成功後に reload する。Cloudflare のプロキシ、Full (strict)、[Authenticated Origin Pulls](https://developers.cloudflare.com/ssl/origin-configuration/authenticated-origin-pull/set-up/zone-level/) を確認し、対象ホストの AAAA を正しいサーバー IPv6 に向ける。API や個人画面を強制キャッシュするルールを使わない。クライアント証明書なしで Nginx に直接接続すると 400 になる。通常の公開経路を IPv4 と IPv6 の両方で検査する。

```sh
curl -4fsS https://wikimf.yurufuwasystem.dev/api/v1/config
curl -6fsS https://wikimf.yurufuwasystem.dev/api/v1/config
curl -sS -o /dev/null -w '%{http_code}\n' https://wikimf.yurufuwasystem.dev/api/v1/me
```

config の dashboard_url が上記 HTTPS 配信元、匿名の me が 401、/app 直リンクが有効であることを確認する。実際に Google と GitHub でログイン、再認証、ログアウトを試す。Chrome 拡張は `WIKIMF_API_ORIGIN` と `WIKIMF_DASHBOARD_ORIGIN` の両方を上記配信元に設定して通常版をビルドする。Android の通常版は `https://wikimf.yurufuwasystem.dev/api/v1` を設定する。端末連携と同期、同意、削除、既存サイトの動作は [ST 計画](ST-plan.md) に沿って確認する。

## 更新と復旧

更新前に書き込みを止め、旧版の digest と静的ファイル、DB のバックアップ、削除・失効の最新台帳を確保する。台帳は DB バックアップとは別の暗号化保管先で維持する。イメージ内の `python scripts/backend_ops.py export-safety --file <保存先>` は UID 10001 で書き込める専用領域をマウントして実行する。コンテナ内の一時領域だけに残さない。機密データを含むためバックアップを Actions の公開成果物にしない。

DB 更新は API 起動時に走る。互換性を確認してから初回と同じ手順で版を切り替える。失敗時は新 API を止め、DB が旧版と互換なら旧 digest と旧 Dashboard に戻す。互換性がない場合は別の空 DB に復元して最新台帳を適用し、削除済みデータが復活しないことを確認する。運用 DB に `down -v` や自動 downgrade を使わない。日次バックアップ、最新台帳の更新、復元試験を運用開始前に確認する。[復旧手順](operations.md)
