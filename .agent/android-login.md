# Android のログインを Web 承認だけで完了できるようにする

この計画はルートの `PLANS.md` に従い、作業と検証を進めるたびに更新する。

## Purpose / Big Picture

Android で確認コードをコピーして Web を開き、ログインして承認すると、アプリが自動でログイン済みになる。どの端末でも有効期限を日本時間で読める。通常の利用者は接続先の入力も、承認後の追加ボタンも必要ない。読むだけならゲストのまま使える。クラウドに送る内容は承認前に知らせ、Web で停止中の記録は送らない。

## Progress

- [x] 2027-01-01 23:37 JST　リモート main とローカルの cf0082b が一致。既存の未追跡ファイルを確認し、変更対象を分けた。yomiyasu の原文検査を実施した。
- [x] 2027-01-01 23:47 JST　確認コードのコピー、日本時間表示、自動ログイン、記録と同期の一時停止、日本語の画面と Web の案内を変更した。Android の単体37件、試用アプリと計装テストのビルド、Lint（エラー0）、Web のビルドと単体試験、ブラウザーの71シナリオが成功した。
- [ ] 第1周でコードレビュー、修正、利用者によるインストールと試用、アンインストール、修正、検証、push を順に実施する。
- [ ] 第2周で同じ順序を繰り返し、文言検査と後片付けを確認する。

## Surprises & Discoveries

開始時の main は添付画面より新しく、通常版でも詳細設定を開くと API の入力欄が出る。時刻は端末のタイムゾーンで時分だけ表示していた。サーバーは既に有効期間 5 分、確認間隔 5 秒の情報を渡しており、間隔が短いと HTTP 429 を返す。成功した交換は再利用できない。

## Decision Log

2027-01-01　新しい端末の Web 承認を端末での利用開始とする。既存の停止設定、Web の全端末設定、公開範囲、端末内履歴の選択を変更しない。LAN は社内ネットワークで試す専用ビルドで、既定の接続先が空のため、ここだけ入力欄が要る。通常版の接続先は画面から外す。

2027-01-01　確認中の秘密を Web の URL や画面保存データに含めない。Android の既存の暗号化した保存先を使い、ブラウザへの切り替え中にアプリが再生成されても未完了の確認を再開する。確認操作の重複や取り消し後の保存を防ぐ。

## Outcomes & Retrospective

初回実装は単体試験と Web の画面試験を通過した。タグ作成、リリース、実ユーザーによる外部ログインは対象外とする。

## Context and Orientation

リポジトリのルートから作業する。`apps/android/app/src/main/java/org/wikimf/reader/` の MainActivity.kt が画面全体、AccountScreen.kt がログインと記録の設定、Storage.kt が認証情報と端末の設定、Api.kt がサーバーとの通信、SyncUi.kt が停止理由を担当する。`apps/backend/wikimf/main.py` の device-links は確認コードの発行、ブラウザでの承認、端末専用の秘密と認証情報の交換を行う。`apps/dashboard/src/Settings.tsx` の PairingRequest は Web でコードを受け取る。

## Plan of Work

最初に DeviceLogin.kt で承認を待つ処理を画面の切り替えから独立させる。次に AccountScreen から手動確認と追加の同意を外し、アカウント、記事の閲覧、記録の停止、連携解除を日本語で案内する。Dashboard の承認後と記録設定の案内を対応させ、Chrome 拡張の案内は分ける。用語は実際の画面で確認する。

## Milestones

第1段階で確認間隔、通信失敗、失効、日付の変換を単体試験し、アプリと Web をビルドする。第2段階と第3段階では各回のコードレビュー指摘を修正した版を、利用者役が Computer Use で試す。毎回、専用端末から試用アプリを削除し、指摘を直してから通常の push を行う。

## Concrete Steps

PowerShell でルートから次を実行する。Android SDK と JDK 17 は apps/android/.tooling、Node は .tooling、Python は .venv を使う。

    & ./apps/android/build.ps1 -Tasks @('--offline','-PwikimfIsolatedUiTest=true','testDebugUnitTest','assembleDebug','assembleDebugAndroidTest','lintDebug')
    npm.cmd --prefix apps/dashboard run build
    npm.cmd --prefix apps/dashboard test
    git diff --check
    git push --no-follow-tags origin HEAD:refs/heads/main
    git ls-remote origin refs/heads/main

## Validation and Acceptance

通常版のアカウント画面に API 欄がなく、コードだけをコピーできることを確かめる。UTC の 1 月 1 日 15 時 5 分は日本時間の 1 月 2 日 0 時 5 分と表示する。Web で承認したら数秒で利用者名と端末番号が表示され、端末で追加の同意を求めない。失効時はコードを再発行でき、取り消し後や停止中は勝手に連携や送信をしない。別の人の履歴や未送信の記録は変更しない。

## Idempotence and Recovery

既存の仮想端末と区別できる専用端末と `org.wikimf.reader.uitest` を使う。試用はループバック接続と架空の利用者で行う。削除前に端末名とパッケージを照合する。push 前は変更したファイルだけを指定し、競合したら先端と差分を確認する。強制 push やタグの操作は行わない。

## Artifacts and Notes

試用環境、ログは Git 管理外の .tmp/login-flow 以下、推敲用に抽出した画面文言は dist/login-ui-text 以下で扱う。秘密や利用者情報を証跡に含めない。

## Interfaces and Dependencies

既存の Kotlin コルーチンで端末ごとに1つの確認を続け、Api.request のキャンセルと DashboardUrls.pairing の URL 検査を使う。日付は Android の java.time と Web の Intl で Asia/Tokyo を指定する。サーバーの API は変更しない。

初版を 2027-01-01 に作成した。既存の手動連携と、承認後に自動でログインする仕様の違いを明記した。

初回の変更に合わせ、2027-01-01 にビルドとブラウザー試験の結果を追記した。
