# Wikimf を既存 Nginx 配下で公開するための設定と検査を用意する

リポジトリ直下の PLANS.md に従い、進捗、発見、判断、結果を作業中も更新する。

## Purpose / Big Picture

運用者は社外からアクセスできるようにする前に、使い捨ての PostgreSQL と本番用 API でログイン設定、読み書きの権限、配信経路を確認できるようになる。公開予定の名前は wikimf.yurufuwasystem.dev。今回の範囲はローカルの修正と検査、配布方式の提案まで。サーバー変更、公開、GitHub 設定変更、push は行わない。

## Progress

- [x] (2026-12-30 12:57Z) main の c13804b で compose.yaml、compose.lan.yaml、.github/workflows/ci.yml、認証と運用手順を確認した。既存の未追跡ファイルは触らない。
- [x] (2026-12-30 12:59Z) 本番の起動条件と秘密情報の除外規則を追加した。本番と LAN のテストは計35件成功。
- [ ] 専用 Compose と Nginx の設定、運用手順、配布方式の案を追加する。
- [ ] 手元の Docker で実際の疎通、DB 権限、静的配信を確認し検証資源を片付ける。

## Surprises & Discoveries

現行の compose.yaml は開発用の DB パスワードを既定値に持つ。compose.lan.yaml は専用のテストログインを含む。OAuth の設定が空でも従来は /health が 200 を返し、ログイン開始で 503 となった。既存のホスト側 Nginx は Cloudflare からの接続にクライアント証明書を求める。

## Decision Log

2026-12-30 Codex。開発用と LAN 用を維持するため、本番用の compose.prod.yaml を単独で使用する。ホストの Nginx は Dashboard の静的ファイルを配り、/api/ のみ同じマシンの 127.0.0.1:18080 に転送する。サーバーの Docker でビルドせず、手元または CI（自動検査環境）で作ったイメージを指定する。公開リポジトリの main を基準にリリースの印となるタグで版を識別し、配備は別途承認する案を記す。

## Outcomes & Retrospective

起動時に開発用の設定、両プロバイダーの設定漏れ、テスト用ログインの混入を検出した。実際の OAuth 認証は公開前の別検査とする。

## Context and Orientation

apps/backend/wikimf/main.py の create_app が FastAPI の起動、認証と応答を制御する。apps/backend/wikimf/db.py は接続設定を Alembic（DB の表構成を更新するツール）と共有する。apps/dashboard は React の画面を生成し、同じ配信元の /api/v1 を呼ぶ。既存の .github/workflows/ci.yml は API、拡張、画面、Android、LAN の自動検査を実行する。

## Plan of Work

### 起動前の検査

apps/backend/wikimf/main.py と apps/backend/tests/test_production.py で公開モードの HTTPS 配信元、秘密値、認証設定、API 仕様画面の扱いを確認する。.gitignore と .dockerignore は本物の環境ファイルと鍵を除外し、値のない例だけを Git に残す。

### 配備の雛形

compose.prod.yaml と .env.production.example で本番の DB と API を分ける。deploy/ に DB 初回の一般ユーザー設定と Nginx の設定例を置く。管理者権限とテスト用ログインを API に渡さない。docs/releases/production.md に初回導入、更新時のバックアップ、復旧手順、GitHub Actions の設計を記す。

### ローカル統合検査

scripts/verify_production.py でランダムなプロジェクト名、試験用パスワード、仮の OAuth クライアントを使って本番コンテナを検査する。実在の利用者や認証サービスに接続しない。別途、使い捨て証明書と Nginx で静的ファイルと API の振り分けを検証する。

## Concrete Steps

Windows で Docker Desktop の Linux コンテナを起動し、リポジトリのルートから次を実行する。Python は既存の .venv、Node は 24 を使う。

    .venv\Scripts\python.exe -B -m pytest -q -p no:cacheprovider apps/backend/tests/test_production.py apps/backend/tests/test_lan.py
    .venv\Scripts\python.exe -B scripts/verify_production.py
    npm.cmd --prefix apps/dashboard run test:unit
    git diff --check

## Validation and Acceptance

環境変数が不足すれば起動前に拒否する。試験用設定では /health が 200、匿名の /api/v1/me は 401、GitHub への認証開始は対象 HTTPS URL への戻り先を含むリダイレクトとなる。DB の利用者は一般権限で接続する。Dashboard の直リンクは表示され、API の不明なパスは JSON の 404 になる。

## Idempotence and Recovery

検証は毎回専用の名前とボリューム（コンテナを作り直しても残るデータ領域）を使い、終了時にその検証分だけを削除する。運用データには触れない。検証失敗時は原因を修正して同じコマンドを再実行する。実環境での更新失敗時は書き込みを止め、旧版と互換性がある場合だけ戻し、DB 復元には最新の削除・失効台帳を適用する。

## Artifacts and Notes

初回調査の証拠はログイン開始が provider_not_configured、未設定の compose.yaml が .env 不在で失敗したこと。検査記録に実際の秘密値は残さない。

## Interfaces and Dependencies

Docker Compose v2、Python 標準ライブラリ、既存の FastAPI、PostgreSQL 17、Node 24、Nginx を使う。API 契約や Android の保存データには変更を加えない。

初版。対象のホスト名と確認の範囲を固定し、既存の開発・LAN 環境を維持するために作成した。
