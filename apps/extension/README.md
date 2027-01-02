# Chrome MV3 client

## Chrome 拡張機能の公開版

[GitHub Releases の導入手順と ZIP](https://github.com/caprice1026-disc/Wikimf/releases/tag/chrome-v0.2.0)を利用してください。パソコンの Chrome 114 以上で使えます。以前の LAN 検証版とは接続先が異なります。

1. `wikimf-chrome-0.2.0.zip` を保存して展開し、フォルダーを残しておきます。
2. `chrome://extensions/` を開き、「デベロッパー モード」をオンにします。「パッケージ化されていない拡張機能を読み込む」で `manifest.json` があるフォルダーを選びます。
3. wikimf を開き、「アカウントと連携」を選びます。拡張に表示された8文字のコードを Web の確認ページに入力し、自分の端末だけを承認します。
4. Web の「記録と公開設定」で「全端末からのクラウド記録」をオンにして「設定を保存」を押します。拡張を開き直し、「この端末の新しい記録と送信を許可」もオンにします。

この ZIP は手動で更新する方式です。未送信の記録は更新前に同期してください。Chrome ウェブストアでの配布が始まったら、公開ページの入手先を切り替えます。

## 公開用 ZIP の作成と検査

リポジトリのルートで Node.js 24 と Python 3.10 以上を使います。次のコマンドで検査済みの `apps/extension/dist-store/wikimf-chrome-0.2.0.zip` を作ります。ストアへの送信は行いません。

```powershell
npm.cmd --prefix apps/extension test
npm.cmd --prefix apps/extension run build:store
python apps/extension/package_store.py --check apps/extension/dist-store/wikimf-chrome-0.2.0.zip
```

配布用は毎回空の作業ディレクトリから作り、検査に通った ZIP だけを置き換えます。API は `https://wikimf.yurufuwasystem.dev/api/v1`、Dashboard は `https://wikimf.yurufuwasystem.dev/app` です。別の `WIKIMF_API_ORIGIN`、`WIKIMF_DASHBOARD_ORIGIN`、LAN モード、独自の `WIKIMF_EXTENSION_OUTPUT` が残っていると失敗します。失敗時には以前の ZIP が残るため、成功したコマンドの成果物を使用します。ZIP には manifest.json が直下にあり、収録ファイル、接続先、スクリプト、権限、シークレットモードの無効化を検査します。

Chrome と Playwright を使える環境では `WIKIMF_NODE_MODULES` に playwright を含む node_modules の絶対パスを指定します。Chrome のパスは Windows の標準配置から変更する場合に `WIKIMF_CHROME` で指定します。

```powershell
npm.cmd --prefix apps/extension run test:chrome:store
npm.cmd --prefix apps/extension run test:chrome
npm.cmd --prefix apps/extension run test:chrome:queue
npm.cmd --prefix apps/extension run test:chrome:popup
```

最初のコマンドは ZIP を展開して新規のオフラインプロファイルで、端末未連携、記録オフ、空のキュー、本番 URL を確認します。残りは模擬通信を使います。ストア経由の更新と実アカウントでの承認は別途確認してください。共通ユーザーID（@ID）は作成後に変更できません。プロフィールで本人が変更できるのは表示名だけです。

記録中は自動送信します。完全に停止するには新しい記録と停止中の自動送信の両方をオフにします。認証エラーや端末の不一致を検出すると自動送信と新しい計測を停止し、元の端末の未送信分を保持します。元の権限が有効なら「今すぐ同期」で再送できます。元の端末の失効後に別の端末へ付け替える機能はありません。再連携しても新しい記録はオフで始まります。

## Local development

Build from the repository root with `node apps/extension/build.js`. Development defaults are `http://localhost:8000` and `http://localhost:5173`. For HTTPS testing, set `WIKIMF_API_ORIGIN` and `WIKIMF_DASHBOARD_ORIGIN`. Load `apps/extension/dist` as an unpacked extension in `chrome://extensions` with Developer mode enabled. Chrome 114 or newer is required. Rebuild and use Reload after source changes. Tokens and the durable queue stay under the same unpacked path and extension identity. Keep separate profiles for each environment. Removing the extension deletes its local records. Revoke its device in Dashboard before uninstalling.

Open the popup and link the account. The worker obtains a one-time device link, opens the backend's verification page, and exchanges its secret after the user approves in their regular browser session. The secret/token never appears in Wikipedia pages or the popup response. Cloud collection consent must also be enabled in Dashboard. Recording starts only after enabling the popup checkbox.

Only Japanese/English current articles in the focused window's active tab are eligible. The popup shows recording, sync, queued/rejected/lost counts, pause controls, retry, discard, unlink, and the Dashboard link. Local pause can retain queued observations without sending or continue their synchronization, according to the checkbox. This paused-delivery preference is saved independently while recording is ON; turning recording OFF does not reset it. Unlinking can synchronize first or explicitly discard unsent records. Explicit Sync overrides automatic-delivery OFF for that request only, while server collection and device authorization still apply. Sync-and-unlink drains acknowledged batches with a bounded loop; failure, no progress or collection OFF leaves the remaining queue and account link intact. Incognito is disabled. Article eligibility comes from the backend; anchor changes keep the current Document.

The worker restricts `storage.local` and `storage.session` to `TRUSTED_CONTEXTS`; Chrome does not encrypt local storage. Credentials, settings, and the owner/device-bound outbox have separate keys. An immutable event is saved before network delivery. Only its item ACK removes it; terminal rejection retains bounded diagnostic metadata. Authentication errors stop new measurement. Fresh recording control is required before disclosing a new article URL. A failed or superseded response suppresses resolution; current owner, recording preference and active document are rechecked after network waits. Controls are ordered across callers and applied with queue pruning, so an older response cannot overwrite a newer OFF, deletion marker or epoch, or prune newly recorded rows. Epoch/deletion controls prune stale records before upload and count losses. Article deletion stops the old session; automatic refresh starts a new one only after the cutoff and current control/resolution/eligibility gates succeed. Network delays or an inactive page can delay this beyond five minutes. The queue budget is 8 MiB to leave space under Chrome's 10 MiB storage quota; the age limit is seven days. Filling the queue stops new cloud measurement instead of replacing old records. After discard, control cleanup, or ACK, recording resumes when no expired row remains and there is room for one maximum-sized observation. Authentication, owner, device, and schema failures stay stopped until the user completes a new device link. The popup shows these stops as paused while preserving the recording checkbox.

Permissions are `storage`, `alarms`, the two Wikipedia hosts, and the configured backend origin. No history/cookies/all-sites permission, arbitrary proxy-fetch messaging, external messaging, or remote executable code is included.

Run `npm.cmd test --prefix apps/extension` for queue, recovery state, and trust-boundary tests. `node apps/extension/test/chrome-smoke.js` launches the installed Google Chrome in a new repository-local test profile, loads the unpacked client using official DevTools `Extensions.loadUnpacked`, and verifies actual DOM, content isolation, popup, tab arbitration, offline storage, service-worker stop/restart, and ACK. `node apps/extension/test/queue-recovery.chrome.js` checks full/expired queue recovery, terminal failure retention, popup/lease agreement, and worker restarts. Their APIs are explicit local fixtures; they do not claim production OAuth verification. Set `WIKIMF_CHROME` and `WIKIMF_NODE_MODULES` for other installations. Test extension builds, reports, screenshots, and profiles stay under the ignored `.browser-tests/` directory.

Use `dist/` for unpacked verification and the checked ZIP in `dist-store/` for a future submission. This is an independent unofficial service, and Wikipedia content stays rendered by Wikipedia.

`node test/backend-chrome.js` (from this package) uses the separately started local FastAPI QA server. The default fixture is `.tmp/backend-smoke.json` from the repository's PostgreSQL test server. Set `WIKIMF_BACKEND_FIXTURE` for another dedicated loopback fixture and specify `"database": "sqlite"` in it if using SQLite. The test approves a new synthetic device, checks that recording starts off, submits tracker events, verifies item acknowledgements and statistics, then revokes the new test device and checks that measurement stops. It runs separately from offline CI.

The [control-order follow-up](../../docs/releases/control-order-regressions.md) distinguishes production-source VM tests from actual Chrome/MV3 acceptance and records the current-source verification limits.


## LAN 検証 prerelease の ZIP

LAN版は通常版と異なる明示buildです。このPCの検証用入口 `http://192.168.11.10:8080` に固定し、同一LANの信頼できる端末だけで使います。通常buildのHTTPS/開発用loopback制限は維持します。明示LAN buildでも公開HTTP、DNS名、別Dashboard origin、userinfo/query/fragmentを拒否します。

PowerShellで `WIKIMF_LAN_TEST_MODE=1`、`WIKIMF_API_ORIGIN=http://192.168.11.10:8080`、`WIKIMF_DASHBOARD_ORIGIN=http://192.168.11.10:8080` をそのbuildプロセスに設定し、`npm --prefix apps/extension run build` を実行します。dist内の11ファイルだけをZIPに含め、source/test/tooling/profile/credentialsを混ぜません。配布先はGitHubのLAN検証用prereleaseです。ZIPを展開しChromeの拡張管理で「パッケージ化されていない拡張機能を読み込む」を選び、manifest.jsonのあるフォルダーを指定します。Chrome Web Store署名版ではありません。

端末連携はAndroidと同じLAN検証ユーザーで明示的に承認し、PC Dashboardの収集許可と拡張の記録ONを別々に選びます。ZIPを再展開して既存フォルダーを更新し、既存拡張の再読み込みを使います。同じフォルダー・同じ拡張IDならstorageを保持できます。別フォルダーや別IDへ読み込んだ場合は旧ローカルキューが自動移行されません。未送信がある旧拡張を削除せず、先に同期状態を確認してください。

新しいreading-v2拡張を使う前にPCの `/health` がreading-v2を返すことを確認します。実Google/GitHub OAuthはこのLANテストとは分けます。ルーター転送、トンネル、インターネット公開は行いません。
