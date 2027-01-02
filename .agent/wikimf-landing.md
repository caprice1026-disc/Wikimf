# Wikimf の公開ページと連携端末の表示を整える

## Purpose / Big Picture

初めて訪れた人が、どのアプリで何を記録できるかを画面例から知り、インストールから記録開始まで進めるようにする。連携済みの人には記事ごとに設定案内を繰り返さず、解除した端末は一覧から除く。

## Progress

- [x] Web の表示、端末 API、配布物と既存試験を確認した。
- [x] 記事と設定の端末条件を共通化し、解除と空表示を検証した。
- [x] 画面例、配布リンク、はじめ方を公開ページに加えた。
- [x] ビルドとブラウザーでの回帰試験を行った。

## Surprises & Discoveries

端末 API は解除済みを含む。既存の Chrome 用 LAN 検証 ZIP は公開サービス用の接続先を持たない。Android の公開 APK には検証版の区別が必要。

## Decision Log

解除済みを Web 側の共通処理で除く。期限切れは設定から解除できるよう残すが、記録できる端末としては扱わない。読み込み中や取得失敗時に未連携と表示しない。画面例には実際の利用者の識別子や履歴を載せない。

## Outcomes & Retrospective

Web のビルド、単体試験、Chrome の合成データ試験76項目、実 API と一時 SQLite での16項目が通った。解除後に画面から行が消え、同じトークンでのアクセスが拒否されることを確認した。幅320、390、768、1024、1440px で公開ページに横スクロールがないことを確認した。

Android の画面は GitHub 配布版とハッシュが一致した 0.1.8-staging のログイン前を専用エミュレーターで撮影した。Chrome は未連携のポップアップ、Web は架空の読書記録を表示した。Chrome 0.2.0 の公開向け ZIP はローカルで検査し、オフラインの新規プロファイルで起動も確認した。

Web と Chrome は 0.2.0 として公開する。main の CI 成功後に同じコミットから chrome-v0.2.0 を作り、公開 ZIP とチェックサムを GitHub Releases から再取得して照合する。続いて web-v0.2.0 を作り、Web の自動配備と公開経路を確認する。過去の LAN 検証版は公開用のリンクに使わない。ストア公開時は Landing.tsx の配布先と案内文、smoke.mjs の期待値を更新する。

## Context and Orientation

apps/dashboard の React アプリが公開ページとログイン後の画面を提供する。API の端末失効処理や認証、同意の初期値は変えない。

## Plan of Work

hooks.ts から記事と設定画面に連携端末を渡す。公開トップを独立したコンポーネントに分け、既存のロゴ、テーマ、フッターを使う。ローカルで合成データを表示した画面例を用意し、配布先と設定名を実物と照合する。

## Concrete Steps

apps/dashboard で npm run test:unit と npm run build を実行する。npm run dev をループバックで起動し、DASHBOARD_URL を指定してブラウザー試験を実行する。

## Validation and Acceptance

Android と Chrome の片方でも有効なら記事に案内がなく、全件解除後には案内が出る。端末番号の重複や期限切れも試す。公開トップは未ログインで表示でき、狭い画面でも両アプリの配布先と記録設定に到達できる。画像や外部リンクを確認する。

## Idempotence and Recovery

データの削除や移行は不要。ブラウザー試験は合成データで繰り返す。既存の配布物は上書きしない。

## Artifacts and Notes

公開用の画面例だけをソースに含め、試験出力とユーザーの添付一式は取り込まない。

## Interfaces and Dependencies

GET /me/devices の items、revoked、expires_at と既存の DELETE を使う。新しい依存パッケージは追加しない。
