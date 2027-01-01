# wikimf

Wikipedia の読書記録を、自分の非公開履歴・統計へまとめるサービスです。日本語・英語の本家記事を Android Reader と Chrome 拡張で読み、Dashboard で振り返ります。Wikipedia / Wikimedia Foundation とは独立した非公式サービスです。記事のライセンス・出典は本家の導線から確認してください。

読書状態は「閲覧」「途中まで読んだ」「読了」。表示された本文とアクティブ時間から推定するため、理解度の証明ではありません。手動設定では時間・推定文字数を増やしません。

LAN検証用の [0.1.5 prerelease](https://github.com/caprice1026-disc/Wikimf/releases/tag/v0.1.5-lan.1) は、Androidの破棄確認/同意案内、Chromeの同期/期限注意、Dashboardの単位と一覧復帰を改善します。[導入・更新・検証範囲](docs/releases/ui-feedback-0.1.5.md)を確認し、既存の履歴・未送信・署名・拡張IDを保持して更新してください。ソース公開と稼働LANサービス/DBの配備は別で、このRelease作業では実サービスを更新しません。

M0〜M10の機能を実装し、PostgreSQL・実Chrome・Android15エミュレータで閉じた検証を完了しました。一般公開前に必要な共通アカウントでの実ログイン、HTTPS配備、物理実機、正式配布用の鍵・署名と継続利用の確認は [ST計画](docs/releases/ST-plan.md) と [Issue #13](https://github.com/caprice1026-disc/Wikimf/issues/13) に残しています。

Androidは「エミュレーターで機能確認 → ST専用鍵で署名したrelease APK → 自分の実機1台へインストール → 実Wikipedia/Backendで縦断確認 → 実機固有の挙動 → 3〜7日の普段使い」の順で進めます。実機では画面OFF/復帰、回線切替と未送信の再同期、外部ブラウザ連携、Keystore、日本語IMEを重点的に確認します。HTTPS接続先は未準備のため、用意後にAccountで設定します。[ST署名・実機への移行手順](docs/releases/android-device-ST.md) にビルドと確認項目をまとめています。

ST専用鍵で署名したrelease APKを `dist/android-st-0.1.0-87ad275e62dd/wikimf-0.1.0-staging-release.apk` に作成しました。[配布manifest](docs/releases/evidence/android-st-artifact-manifest.json) でソース・APK hash・署名を照合できます。APKと秘密鍵はGitに含めていません。長時間停止時の計測イベント、複数バッチの同期、解決できない記事による送信停止、WebViewクラッシュ後の再読み込みを修正し、日英の実記事からAPI/PG/Dashboardまで追加検証しました。配布APKも別エミュレーターで日英のゲスト閲覧、再起動、同じAPKの更新後の履歴保持を確認済みです。[release検証結果と環境制約](docs/releases/android-device-ST.md#release-apkのエミュレーター確認) を実機STへ引き継ぎます。

Webダッシュボードの「Overview」では、記録した記事数、読了数、直近7日の読書時間と推定文字数を確認できます。グラフの曜日を選ぶと、その日に読み始めた記事の一覧が開きます。記事名で探すときは検索欄を使ってください。スマートフォンでは虫眼鏡から検索できます。

Issue #19〜#27の通常経路を修正しました。同期と統計の読み取り整合性、Chromeの収集停止・明示同期、時計逆行と削除後の再開、Androidの本文更新・遅延HTTP・正規URL、Composeの特殊文字パスワードを改善し、実PostgreSQLとAPI35 Native回帰を含むCI全4jobが成功しています。[修正と検証範囲](docs/releases/issue-fixes-19-27.md) を参照してください。追加レビューで見つかった収集controlの応答順序、DB接続、停止時の送信希望の回帰も修正し、[追加修正・検証記録](docs/releases/control-order-regressions.md) に今回の結果と未実行の境界をまとめました。上記の旧ST署名APKには#19〜#27と追加修正が含まれないため、修正後の検証済みsourceから同じST鍵で再buildし、新しいhashを記録してから実環境受入へ進みます。

![直近7日の読書時間と最近読んだ記事を並べたダッシュボード](docs/dashboard/overview-desktop.png)

画面例には架空の読書記録を使用しています。[スマートフォンのライト表示](docs/dashboard/overview-mobile.png)と[ダーク表示](docs/dashboard/overview-mobile-dark.png)も確認できます。Issue #14〜#18 の記録は[以前の画面と検証結果](docs/releases/issue-fixes-dashboard.md)にあります。

## 構成と仕様

| パス | 内容 |
|---|---|
| `apps/backend` | FastAPI / SQLAlchemy / PostgreSQL、認証、端末連携、観測受付、統計・削除 |
| `apps/android` | Kotlin / Compose / WebView、検索、永続Outbox、Keystore |
| `apps/extension` | Chrome Manifest V3、タブ調停、永続Outbox |
| `apps/dashboard` | React / TypeScript / Vite、履歴・統計・アカウント管理 |
| `packages/tracker` | 共通の本文抽出・時間・coverage計測 |
| `packages/contracts` | API契約とPydanticから生成するJSON Schema |
| `.agent/m0-m10.md` | 実行計画と判断記録 |

初期の設計資料は [詳細設計](docs/wikimf-detailed-design-v0.1.md)、[実装計画](docs/wikimf-implementation-plan-v0.1.md)、[Dashboard設計](docs/wikimf-dashboard-ui-design-v0.1.md)。現在の認証と API は [API 契約](packages/contracts/api.md) と [本番構成](docs/releases/production.md) を参照してください。投稿、Neighbours、ゲームはMVP-A後の対象です。

## Web 公開の準備

公開予定の `wikimf.yurufuwasystem.dev` では [本番用の構成と事前検査](docs/releases/production.md) を使います。ホストの Nginx が Dashboard を配信し、`/api/` を Docker 内の FastAPI に転送します。DB はコンテナ間だけで接続します。開発用の `compose.yaml` とテストログインを含む `compose.lan.yaml` は公開に使わないでください。

Web 版の配布は、リポジトリ所有者が `main` の先頭に `web-v0.1.1` 形式の新しいタグを付け、GitHub に push した時点で承認されます。CI が成功すると、GitHub Actions が検査した API イメージを GHCR で公開し、Dashboard と配備設定を GitHub Release に添付します。[サーバー側の自動更新](deploy/README.md) が有効な環境では、そのタグが更新の承認にもなります。DNS の公開、証明書、共通アカウントの設定は別に行います。

## ローカル起動

ルートで実行します。Python 3.13、Node.js、PostgreSQL 17を使用します。Python依存は `requirements.lock`、フロント依存は各 `package-lock.json` で固定しています。

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r apps/backend/requirements.lock
Copy-Item .env.example .env
docker compose up -d db
$env:DATABASE_URL='postgresql+psycopg://wikimf:wikimf@127.0.0.1:54329/wikimf'
.venv\Scripts\python.exe -m alembic -c apps/backend/alembic.ini upgrade head
.venv\Scripts\python.exe -m uvicorn wikimf.main:app --app-dir apps/backend --host 127.0.0.1 --port 8000 --no-access-log
```

`GET http://localhost:8000/health` が `{"status":"ok",…}` を返せば起動確認は完了です。`.env` はComposeが読みます。Pythonを直接起動する場合は必要な設定を環境変数へ渡してください。Windowsのvenv/pipが一時領域ACLで失敗する場合は、既存pipの `python -m pip --python .venv\Scripts\python.exe install -r apps/backend/requirements.lock` を使えます。

Dockerが使えないWindowsでは `python scripts/prepare_postgres.py` で `.tooling/` にPostgreSQLを配置できます。`initdb` と `pg_ctl` で `127.0.0.1:54329` に起動してください。trust認証は隔離したローカル検証専用です。既存DBのvolume/dataは削除しないでください。

```powershell
npm.cmd --prefix apps/dashboard ci
npm.cmd --prefix apps/dashboard run dev
npm.cmd --prefix packages/tracker run build
npm.cmd --prefix apps/extension run build
python apps/android/bootstrap.py
powershell -ExecutionPolicy Bypass -File apps/android/build.ps1
```

Dashboard は `http://localhost:5173`。開発用の拡張は `chrome://extensions` で `apps/extension/dist` を読み込みます。Android は JDK 17 と SDK 36 を使用します。Play 向け AAB は [Android 手順](apps/android/README.md)、本番用 ZIP は [Chrome 拡張手順](apps/extension/README.md) の `npm --prefix apps/extension run build:store` で作成できます。

通常のローカル起動には本番の認証情報を使いません。シークレット未設定時は共通ログインを開始できません。手元での画面検証には [Dashboard のテスト](apps/dashboard/README.md)、閉じた LAN での実機検証には [LAN 専用の手順](docs/releases/android-lan-verification.md) を使います。

## 認証と記録の管理

Web で「YurufuwaSystem」の共通アカウントにログインします。初回は共通ユーザー ID を作成し、表示名は任意で設定します。Google・GitHub との連携や表示名の変更は、Dashboard の Account から開く[共通アカウントの設定](https://auth.yurufuwasystem.dev/realms/yurufuwa/account/)で行います。Wikimf に表示する `名前 (@ユーザーID)` または `@ユーザーID` は次回ログイン時に更新します。プロフィールを公開すると、共通 ID から別のサービスでの活動と結び付く可能性があります。

Wikimf の Backend は OpenID Connect（OIDC）で共通認証に接続します。戻り先は `https://wikimf.yurufuwasystem.dev/api/v1/auth/oidc/callback` です。Google・GitHub のクライアント ID やシークレットは共通認証側で管理します。Wikimf のログアウトやアカウント削除は Wikimf 内だけに作用し、共通アカウントと他サービスのセッションは残ります。

Android と Chrome 拡張は、外部ブラウザで共通ログインを済ませ、元の端末にだけ表示された確認コードと端末名を確認して連携します。承認は一度だけ端末用トークンと交換できます。アカウント管理には Web での操作が必要です。

Wikimf アカウントや履歴全体の削除、プロフィールや統計の公開範囲を広げる操作には、共通アカウントでの本人確認から10分以内の Web セッションと CSRF トークンが必要です。期限が切れたら同じ共通アカウントで本人確認を行い、操作を再度選びます。公開停止と収集停止はこの期限に関係なく行えます。

DB の変更 `0005_oidc_flows` は、ログイン要求を一度だけ受け付けるためのテーブルを追加します。旧版で Google・GitHub に直接ログインしたときの履歴や端末情報は残りますが、新しい共通アカウントには自動で引き継がれません。既存データを移す場合は、切り替え前に旧アカウントと共通アカウントの両方で本人を確認できる移行方法を用意してください。

Android は「アカウント」から「ログインを始める」を選びます。「コードをコピーしてWebを開く」を押し、Web でログインしてコードを貼り付け、この端末を承認してください。数秒後にアプリにもログインが反映されます。確認コードは5分間有効で、期限は日本時間で表示します。接続先の入力は LAN 検証版だけに表示します。

ローカル履歴、クラウド記録、公開は別の同意です。初期はクラウドOFF・プロフィール非公開。端末の一時停止で他端末を止めません。既存の未送信記録は送信/破棄を選べます。キー入力内容、検索途中の語、Wikipedia本文、Cookie、外部referrerは収集しません。

Android の新しい連携では端末の承認が記録の許可を兼ねます。Web の「全端末からのクラウド記録」がオンのときだけ読書記録を同期します。端末で「記録と同期を一時停止」するか Web で記録を止めると、記事URLや読書イベントは送らず、設定の確認と削除処理だけを行います。以前の端末設定で同期を止めていた場合も停止を保ちます。未送信の記録は再開前に破棄できます。再連携しても以前の未送信記録は送信しません。期限切れ・削除済み・拒否済みの記録は端末から消し、診断だけを最大100件保持します。Chromeは容量上限や期限切れの原因を解消すると記録を再開し、端末失効などのエラーは再連携まで維持します。

再送は一回だけ計上し、複数端末の重複時間は和集合にします。記事削除のcutoffはサーバー時刻に5分を加えます。cutoff経過後、制御更新・記事解決と計測条件が揃った時点で、新しいsessionから自動再開します。通信や非表示状態によって再開が遅れる場合があります。全消去はepochを更新して古いOutboxを直ちに拒否します。推定文字数は記事別session最大値を使い、再読ごとに増やしません。

## 検証とリリース境界

```powershell
$env:TEST_DATABASE_URL=$env:DATABASE_URL
.venv\Scripts\python.exe -m pytest -q -p no:cacheprovider
.venv\Scripts\python.exe scripts/generate_contracts.py --check
npm.cmd --prefix packages/tracker test
npm.cmd --prefix apps/extension test
npm.cmd --prefix apps/dashboard run test:unit
npm.cmd --prefix apps/dashboard run build
.venv\Scripts\python.exe scripts/verify_recovery.py
.venv\Scripts\python.exe scripts/verify_performance.py
```

PGテストは専用schemaを使用します。`TEST_DATABASE_URL`未設定時はSQLiteで実行し、PG並行処理をskipします。skipを確認済みには数えません。`scripts/local_smoke_server.py` は合成アカウントを使うローカル検証専用で、公開しません。

復旧・性能スクリプトは隔離DB/schemaを作成できるローカル検証権限を必要とします。既存DBの保持データを削除しません。Chromeの実デバッグ、Androidの正の時間/coverage/ACK、同ユーザーDashboard表示、実pg_dump/pg_restoreを確認しています。合成provider/記事metadataを使った確認を実OAuthの成功とは数えません。

[検証結果・既知の制約](docs/releases/verification.md)、[70ケース受入台帳](docs/releases/acceptance-matrix.md)、[復旧・配布手順](docs/releases/operations.md) に結果を記録します。既存の `python scripts/package_release.py` は `dist/0.1.0-<commit>/` にdebug APK、拡張ZIP、Dashboard ZIP、SHA256付きmanifestを出力します。実機ST向けの署名済みrelease APKは [ST手順](docs/releases/android-device-ST.md) の `build.ps1 -StagingRelease` で作成します。

## Android 実機の LAN 検証

同じ Wi-Fi の PC に単一ポートで接続する検証環境と、通常版と並存する LAN APK は [日本語手順](docs/releases/android-lan-verification.md) を参照してください。
