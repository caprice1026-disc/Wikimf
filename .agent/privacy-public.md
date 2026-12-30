# 未ログインでも Wikimf のデータの扱いを確認できるようにする

この ExecPlan はルートの PLANS.md に従い、進捗、発見、判断、結果を更新する。

## Purpose / Big Picture

利用者はログインする前に、記事の記録がどこへ送られるか、保存と公開をどう止めるか、どう削除するかを読める。Dashboard のトップ、ログイン、プライバシー設定から同じ文書に移動できる。公開用 URL は https://wikimf.yurufuwasystem.dev/privacy とする。サイトの実配備は行わない。

## Progress

- [x] (2026-12-30 13:18Z) Dashboard、認証処理、記事の解決、保存期間、削除処理、既存の公開準備を照合した。
- [x] (2026-12-30 13:20Z) 静的ページ、リンク、配信設定、テストを追加した。
- [x] (2026-12-30 13:24Z) ローカルで画面と配信を検証し、結果を記録した。

## Surprises & Discoveries

apps/dashboard/src/Privacy.tsx はログインを要求する設定画面。公開する説明文と役割が異なる。apps/backend/wikimf/main.py は記事単位の削除時に古い記録の再送を防ぐ目印を残す。サーバーの履歴削除と端末内のデータ消去は別操作となる。

## Decision Log

2026-12-30 Codex。JavaScript が動かず API が停止していても本文が届くよう、静的 HTML を配信する。文書版は既存の同意識別子 privacy-v1 と揃える。未確認のメールアドレスやバックアップ日数を作らず、公開の質問にはプロジェクトの Issues を案内する。

## Outcomes & Retrospective

Dashboard の単体テスト、ビルド、Chrome の合成データによる54シナリオ、本番構成の一時コンテナを使った検査が成功した。幅320、390、1280px で JavaScript を無効にして API への通信がないこと、横にはみ出さないこと、目次のリンク先を確認した。Nginx で /privacy が HTTP 200 で本文を返し、既存の設定画面は従来のまま動く。公開前には運営者・連絡先と実際のバックアップ運用を照合する。実サイトへの配備と外部サービスの登録はこの変更に含めない。

## Context and Orientation

apps/dashboard の Vite はフロントエンドを配布用に変換する。deploy/wikimf.nginx.conf は本番、apps/dashboard/nginx.lan.conf は LAN で使う。両者は画面の直リンクを通常 index.html へ向けるため、説明文を独立して扱う。

## Plan of Work

### 文書と導線

apps/dashboard/privacy.html と専用スタイルを追加する。apps/dashboard/vite.config.ts にビルド対象を加え、Shell.tsx のフッターと Privacy.tsx の同意説明から移動できるようにする。既存の同期や認証の動作を変えない。

### 配信とテスト

Nginx の /privacy で静的ファイルを返す。apps/dashboard/scripts/smoke.mjs と scripts/verify_production.py に未認証での移動と本文チェックを追加する。docs/releases/production.md に登録 URL と公開前の確認事項を記す。

## Concrete Steps

リポジトリ直下で Node 24、Python、Linux コンテナを使える Docker Desktop を用意する。既存の dist を残すために出力先を変える。

    npm.cmd --prefix apps/dashboard run test:unit
    npm.cmd --prefix apps/dashboard run build -- --outDir ../../.tmp/privacy-check-7f21
    .venv\Scripts\python.exe -B scripts/verify_production.py --dashboard .tmp/privacy-check-7f21

## Validation and Acceptance

ブラウザで未ログインのトップとログイン画面から /privacy を開き、見出し、保存期間、削除方法、問い合わせ先を確認する。小さな画面でも横にあふれず、JavaScript 無効時にも説明文が見えること。検査用 Nginx でも API の応答に頼らず同じ本文を返す。

## Idempotence and Recovery

既存の LAN 用設定、証明書、運用 DB に触れない。各検査は専用の出力先を使い、失敗時は修正後に再実行する。配布用のファイルや履歴に秘密値を含めない。

## Artifacts and Notes

公開文書へのリンクは /privacy、記録と公開を操作する画面は /app/settings/privacy。公開ページでは設定の変更を受け付けない。

## Interfaces and Dependencies

Vite、HTML、CSS と既存の Nginx を使う。データベースや API の契約に変更はない。

初版。ログインに依存しない形で現在のデータの扱いを説明するために作成した。

2026-12-30 追記。実装した経路と動作検証の結果、運用時に確認する点を記録した。
