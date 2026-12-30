# Wikimf に共通ログインとタグ承認による更新を導入する

この計画は PLANS.md に従う。進捗と実測結果、判断の理由を作業中に更新する。

## Purpose / Big Picture

読者はログイン画面の一つの入口から共通アカウントを使い、記事を記録する。名前やログイン方法は共通画面で変更する。Wikimf だけの退会とログアウトを区別する。運営者は main で検査を終えた版に web-v0.1.0 のようなタグを付けると、配布物の生成とサーバーの更新が始まる。今回はタグを作らず、Wikimf を公開しない。

## Progress

- [x] (2026-12-30 16:48Z) 共通認証の仕様、運用スレッドの最新方針と実機の状態を確認した。
- [x] (2026-12-30 16:55Z) API、Dashboard、構成、プライバシーポリシーとテストを更新した。
- [x] (2026-12-30 16:57Z) 実機で認可開始と未ログイン応答、専用クライアント認証を確認した。隔離環境では署名付き ID トークンの交換まで確認した。
- [x] (2026-12-30 17:00Z) タグの検査、配布、サーバー上の取得と移行、復旧を用意した。
- [x] (2026-12-30 17:02Z) 差分とローカルテストを確認した。GitHub と実ホストへの反映は運用上の別手順とし、タグは発行しない。

## Surprises & Discoveries

認証サービスは稼働しているが、外向け DNS の設定は未完了。共通ログインの Keycloak はサーバー内で 127.0.0.1:18081 を使用する。登録済みのコールバックは /api/v1/auth/oidc/callback。共通認証用シークレットはサーバーにあり、外部事業者の鍵は Wikimf に不要。

## Decision Log

2026-12-30 Codex。固定発行元 https://auth.yurufuwasystem.dev/realms/yurufuwa のみ信頼する。OIDC（署名付きトークンで本人確認する仕組み）の利用者識別子 sub はこの発行元だけを表す provider と組み合わせる。従来の別のログインを名前で結合しない。共通の表示名はログイン時に更新する。外部認証の選択・連携は共通サービスに任せる。

2026-12-30 Codex。GitHub への書き込みには開発端末の既存認証と GitHub Actions の一時トークンを用いる。サーバー側は保存済みの暗号化された GitHub 認証情報を読み取りと GHCR（イメージ保管先）からの取得だけに用いる。SSH 鍵やサーバーの秘密情報は送信しない。

## Outcomes & Retrospective

実機の共通認証で2つの選択肢の表示、ログインなしの戻り先、専用クライアントによるトークン照合を確認した。テスト用の Keycloak と合成外部アカウントで新規登録、署名検証、SSO、名前更新、再認証、別人の拒否を確認した。外部事業者の実アカウントでのログインは公開経路の準備後に行う。

PostgreSQL 17.12 で API テスト192件、ブラウザーの合成データ57件、実 HTTP の16件、リリース・受け取り・切替テスト26件が成功した。本番構成でクライアント証明書、匿名のポリシー、OIDC の開始とキャンセルに成功した。2台の使い捨て DB で20,001件の利用者と日本語文字列の移送、移送先だけの版更新、復元失敗時のロールバックを確認した。ワークフローとホストの設定・復旧手順は docs/releases/production.md と deploy/README.md を参照する。

## Context and Orientation

apps/backend/wikimf/main.py が API、auth.py がセッション処理、db.py が DB 形式を定義する。apps/dashboard が Web 画面で、Android と Chrome 拡張は端末連携を使う。compose.prod.yaml は Postgres と API、deploy/wikimf.nginx.conf はホストの静的配信に使う。以前の構成は 2 社への直接 OAuth で、配布は Actions の成果物までだった。

## Plan of Work

認証開始とコールバックを一つにし、Authlib で PKCE（認証開始とコード交換を対応付ける仕組み）と署名を検証する。DB で一度だけ使える状態を管理し、再認証は同じセッション・同じ利用者・新しい認証時刻を要求する。Dashboard と公開文書を更新する。compose.prod.yaml はアプリ専用シークレットだけを読み込む。

.github/workflows/web-release.yml をタグ作成で開始し、main、CI（変更に対する自動テスト）、作成者を確認する。配布物とイメージの内容を検証する。deploy/fetch_release.py とサーバーで定期実行する更新処理を分け、配布物のコードには取得権限を与えない。バックアップ、移行、正常性の確認と復旧を手順化する。

## Concrete Steps

リポジトリ直下で Python 仮想環境、Node 24、Linux 用 Docker を使用する。Windows では npm を npm.cmd に置き換える。既存の dist を保持するときは別の出力先を指定する。

    python -m pytest -q -p no:cacheprovider
    python scripts/generate_contracts.py --check
    npm --prefix apps/dashboard run test:unit
    npm --prefix apps/dashboard run build
    python scripts/verify_production.py
    python -I -B scripts/test_release_web.py
    python -I -B scripts/test_fetch_release.py
    python -I -B scripts/test_web_update.py

最後の検査は Linux の一時ディレクトリで実行する。ホストの初回設定は管理者が承認した時点で deploy/install-updater.sh を実行し、取得先を確認してから wikimf-update.timer を有効にする。アプリの公開が完了したかどうかを、タイマーの状態だけで判断しない。

## Validation and Acceptance

未ログイン時は一つの共通ログイン画面に進む。認証先が署名した対象クライアント用の ID トークンだけを受け付ける。異なる利用者、使い回し、不正な戻り先、古い本人確認は拒否する。公開設定や退会時の再認証、端末連携、LAN 検査は維持する。実機では既存のログインとサービスに影響を与えず、公開情報と登録済みクライアントの整合を確認する。

## Idempotence and Recovery

更新対象がなければサービスを変更しない。実サービス用のタグは本作業では発行しない。既存の稼働版と DB を確保し、切替の失敗時は利用者の書き込みを受け付ける前に元へ戻す。既存認証サービス、DNS、公開用 Nginx の設定には触れない。テスト専用の出力だけを削除する。

## Artifacts and Notes

秘密値や実際のコード、トークン、Cookie を記録しない。読者の公開 ID と利用者を識別する内部 ID は別の値。

## Interfaces and Dependencies

FastAPI、SQLAlchemy、Alembic、Authlib、HTTPX、Vite と標準の GitHub ホストランナーを用いる。ブラウザーは /api/v1/auth/oidc/start、再認証は POST /api/v1/auth/oidc/reauthenticate を使用する。サーバー上のタイマーには systemd を用いる。

初版。指定された共通認証の契約とタグ承認による自動更新を同じ変更として検証するために作成した。

2026-12-30 追記。実機の非公開経路と隔離した認証・更新テストの結果を区別して記録した。ブラウザーでの外部事業者の認証、実タグによる配布と DB の切替は別に検証する。
