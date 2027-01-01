# Android実機1台で行うrelease版ST

検証は [ST計画](ST-plan.md) の6段階で進める。エミュレーターで機能を確認した後、ST専用鍵で署名した APK を実機へ入れ、実Wikipediaと実Backendの縦断、実機固有の挙動、3〜7日の自己利用を行う。

## 0.1.8-staging の実機検証

[Android のプレリリース](https://github.com/caprice1026-disc/Wikimf/releases/tag/android-v0.1.8-staging.1) から `wikimf-0.1.8-staging.apk` をダウンロードする。Android 8.0 以上で利用できる。0.1.7-staging を使っている場合は、アプリを削除せずに 0.1.8-staging（versionCode 12）へ更新する。ログインの手順は[実機へのインストールと接続](#実機へのインストールと接続)を参照する。

0.1.7（versionCode 11）以降は同じ ST 鍵で署名する。署名証明書の SHA-256 は `69f05d34afd68126e47bbdd6c3d41ddf75e9ecfae7bfc4cee0971fbad8ccf7ff`。0.1.7 より前の ST 版と debug 版は同じアプリ ID で署名が違うため上書きできない。未送信の記録や履歴が残るアプリは消さず、別の端末で検証する。LAN 版はアプリ ID が違うため併用できる。

## 過去の検証記録（0.1.0）

以下の `87ad275` APKは旧版で、#19〜#27と [収集制御・接続・停止設定の追加修正](control-order-regressions.md) を含まない。旧版の受入結果を修正版の合格には用いない。

2026-10-04、下記のcommitからrelease APKを作成した。APKはローカルの `dist/android-st-0.1.0-87ad275e62dd/` に保存し、Gitにはソースと [配布manifest](evidence/android-st-artifact-manifest.json) を記録している。

| 項目 | 値 |
|---|---|
| ソース | `87ad275e62ddba6a83d8467b0ab58e568bbad5ad` |
| ファイル | `wikimf-0.1.0-staging-release.apk`、7,347,666 bytes |
| APK SHA-256 | `5d976c84e5f877783d8ce26f952251aa30bc6b95ad7c9d61083be48ae59a3e95` |
| 署名証明書 SHA-256 | `ec08dcc593a05822dbd25d08a712de495b83e0d7fb7a433c1bbd50c56ecb1f84` |
| 配布設定 | `org.wikimf.reader`、0.1.0/code1、minSdk26、targetSdk35 |
| ビルド検査 | release単体10件成功・skip0、assembleRelease/lintRelease成功、v2署名・RSA3072・署名者1、debug鍵と異なる |
| アプリ設定 | debuggable無効、WebView debuggingはfalseを指定、cleartext禁止、debug専用network設定なし |

[ビルド・署名ログ](../../apps/android/verification/staging-release-build.txt) に結果を保存した。同梱trackerのSHA-256は `c254a5cdd9f4ec4936988c8c42ca4fc94bcd6bdda9666827579b300a50cd32b5` で、検証した共通ソースからの生成物と一致する。実HTTPS/OAuth、物理端末でのtoken保存・再起動、3〜7日の利用は未実施である。

## release APKのエミュレーター確認

既存debug版を保持したまま、別AVD `wikimf_release_api35` / API35 / WebView124.0.6367.219へ、この配布APKそのものをインストールした。ゲストで日英検索・記事表示・スクロール、HTTP接続先の拒否、端末内履歴を確認した。force-stop後、OS再起動後、同じAPKの `install -r` 後も、履歴・端末内保存同意・HTTPS設定が保持された。同版の再インストールであり、異なるversion間のmigration確認ではない。

[release検証集計](../../apps/android/verification/release-emulator-summary.json) に操作、APKの前後hash一致、更新時刻、各画面を記録した。日本語版はUnicode、英語版はEarthを使用した。検索語の入力はASCIIであり、日本語IME変換の確認は実機STに残す。クラウド未連携のゲスト操作なので、release版の認証token・Keystore保持・API同期の成功証拠にはしない。

このAVDは `ro.build.type=userdebug` / `ro.debuggable=1` で、アプリがfalseを指定してもWebViewのDevTools socketが存在し、読取専用の `/json/list` にゲストページが表示された。[診断結果](../../apps/android/verification/release-emulator-debug-diagnosis.json) を保存した。同じ124版のChromiumは、debug OSまたはdebugアプリでは [初期化で強制有効](https://github.com/chromium/chromium/blob/124.0.6367.219/android_webview/glue/java/src/com/android/webview/chromium/WebViewChromiumAwInit.java) にし、[無効化要求を受け付けない](https://github.com/chromium/chromium/blob/124.0.6367.219/android_webview/glue/java/src/com/android/webview/chromium/SharedStatics.java)。本アプリのrelease設定は変更せず、通常の `user` OS上でDevToolsから接続できないことを実機STへ残す。一時的なADB forwardは削除済みで、この診断によるページ操作は行っていない。

## ST用release APKのビルド

ローカルST鍵を初回だけ作成し、以後は同じ鍵を再利用する。鍵と保護されたパスワードは `apps/android/.local/signing/` に保存する。既存鍵は上書きしない。

```powershell
pwsh -ExecutionPolicy Bypass -File apps/android/release-signing.ps1 -Create
pwsh -ExecutionPolicy Bypass -File apps/android/build.ps1 -StagingRelease
```

0.1.7 以降は `apps/android/app/build/outputs/apk/staging/app-staging.apk` に出力し、バージョン名の末尾に `-staging` が付く。ビルドは署名と証明書の一致、debug鍵との分離、debuggable無効、cleartext禁止、debug用network設定の除外を検査する。既存の ST 版を更新できるよう application ID は `org.wikimf.reader` を維持する。

鍵をGit、APKと同じ配布フォルダ、ログへ含めない。ローカルパスワードはWindows DPAPIで保護し、現在のWindows利用者とマシンに依存する。暗号化ファイルを別のPCへコピーするだけで復元できると考えず、将来の移行では秘密管理の保管先を用意する。正式公開用鍵はST鍵と分離する。

Play 用の AAB は[署名済みビルド手順](../../apps/android/README.md#play-build-and-verification)に従い、専用のアップロード鍵と証明書の SHA-256 を指定する。値をコマンド例やログへ貼らない。署名方式は [Android公式の署名手順](https://developer.android.com/studio/publish/app-signing) を参照する。

## 実機へのインストールと接続

配布時のAPK hashと証明書digestを検証記録と照合し、USB接続で `adb -s <実機serial> install -r <APKの絶対パス>` を実行するか、実機へAPKを転送して開く。既存debug版とは署名が異なるため、その上へ更新できない。署名エラー時に自動アンインストールせず、旧版の未送信queueと履歴を確認する。同じST鍵で署名した後続APKを更新し、設定・履歴が保持されることも確認する。

通常版では、更新時にログイン済みなら以前の接続先を維持する。新しくログインするときは `https://wikimf.yurufuwasystem.dev/api/v1` に接続する。接続先を入力するのは LAN 検証版のみ。release 版では HTTP 例外の追加や TLS 検証の無効化を行わない。

Android の「アカウント」で「ログインを始める」を押す。日本時間の期限を確認し、「コードをコピーしてWebを開く」を押す。YurufuwaSystem 共通アカウントでログインし、連携先の表示名と @ID を確認する。確認コードを貼り付けて端末を承認する。アプリに戻り、追加操作なしで利用者名と端末番号が表示されることを確かめる。Web で「全端末からのクラウド記録」をオンにして保存し、日英記事を実際に読む。オフにして保存したときもアプリへ戻ると反映されることを確認する。アカウントの本人確認や端末の認証情報を証跡へ貼らない。

## 実機で集中して確認する項目

| 対象 | 操作 | 確認する結果 |
|---|---|---|
| WebView | 10〜20記事、日英、長短、画像/表、scroll、fragment、戻る/進む | 閲覧位置と履歴が自然で、不要な二重記録がない |
| ライフサイクル | Home、別アプリ、画面OFF/lock、放置、task終了、OS kill、復帰 | backgroundの時間が増えず、新session/再開が妥当 |
| 配送 | Wi-Fi→モバイル、Wi-Fi OFF、機内モード、offlineで数分読書、online復帰 | queue→WorkManager→API ACK→Dashboardが通り、送信が止まったままにならない |
| 外部ブラウザ | Android→Chrome等→ログイン/コード→Android | 元利用者・端末の連携が成立し、別account/取消では勝手に進まない |
| Keystore | release APKで保存後、アプリ終了/再起動/端末再起動 | 認証情報を再び読み出し、明示解除まで使える |
| 操作感 | 日本語IME、keyboard、回転、フォントサイズ、必要に応じlight/dark | 入力や読書を妨げず、重要操作が隠れない |

縦断では同じownerの実記事ID・source・active時間・coverage・ACK・Dashboard値を照合する。強制停止中のWorkManager停止はOSの挙動として区別し、手動起動後に未送信分を回復させる。実回線と物理端末のKeystore/電池はエミュレーター結果で代用しない。

表示済み記事をofflineで読み、その計測を後から同期する経路は検証対象に含む。記事本文をoffline向けに保存する機能はなく、offline中にプロセスが終了してWebViewを作り直すと本文を再取得できないことがある。この場合も未送信queueと履歴を保持し、オンラインへ戻って再読する。

## 3〜7日の自己利用記録

開始日、終了日、実際に使った日数、端末/OS/WebView、APK/source、読んだ記事数を記録する。毎日、未送信が残っていないか、昨日の記事や時間に不自然な重複がないかを確認する。時間が短すぎる、partialに偏る、検索後に記録が切れる、長い放置後に復帰しない、といった違和感は操作時刻と画面の状態を添える。

idle60秒などの測定条件も照合し、仕様と不具合を分ける。修正した場合は対象ケースを再確認してAPK/sourceを更新する。未利用日を実施日に数えず、数分の確認を数日利用の代わりにしない。結果は [Issue #13](https://github.com/caprice1026-disc/Wikimf/issues/13) へ集約する。
