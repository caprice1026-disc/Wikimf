# Android Reader

Kotlin/Compose reader for Japanese and English Wikipedia. The Wikipedia WebView remains mounted during search and account management. Guest navigation is available without linking. Local article history is optional per user. New device approval authorizes recording on that device, subject to the account's Web setting. Existing opt-outs remain in effect. Login and destructive account operations open the Dashboard in a separate browser.

Reader 0.1.8 (versionCode 12) uses JDK 17, Gradle 8.11.1, Android Gradle Plugin 8.10.1, Kotlin 2.0.21, SDK and target API 36, Build Tools 36.0.0 and minSdk 26. Keep `org.wikimf.reader` for in-place upgrades. Confirm ownership of this ID in Play Console before first submission.

```powershell
python apps/android/bootstrap.py
powershell -ExecutionPolicy Bypass -File apps/android/build.ps1
```

`bootstrap.py` installs tools under ignored `.tooling` only, presents/accepts the Android SDK license, and preserves global installations. Existing `JAVA_HOME` and `ANDROID_HOME` can be used. Node must be available for the shared tracker bundle. Build output: `app/build/outputs/apk/debug/app-debug.apk`. Unit reports: `app/build/reports/tests/testDebugUnitTest`; lint: `app/build/reports/lint-results-debug.html`. Debug signing keys stay in `.tooling` and are never release keys.

## Implementation decisions

Native SQLiteOpenHelper transactions provide the proposed Room persistence contract without an additional code-generation plugin. Queue rows bind permanently to the creating owner/device, preserve an immutable payload once pending article resolution is finalized, and remove only item ACKs. Terminal rejection, seven-day expiration, old recording epochs and article deletion remove the full payload and pending URL, leaving only event ID, owner, safe code and timestamp in a separate diagnostic table capped at 100 rows across the device. SQLite secure deletion is enabled. Database version 2 migrates existing quarantine rows to these bounded diagnostics while preserving active queue rows and article history. The 10 MiB limit counts only active queue payloads and stops new recording instead of overwriting records.

Credential storage is separate, encrypted with an Android Keystore AES-GCM key. Changing the API URL clears credentials and cloud consent before publishing the new destination, while preserving the old owner's queue. A request holding an earlier device credential is refused before HTTP if it differs from the current linked device. Setting the same URL, including a trailing slash, preserves the link.

Only exact Japanese/English HTTPS origins receive the AndroidX WebKit observation bridge. Each message is checked again for main-frame origin, payload size/rate, native-issued session ID, increasing sequence, interval/chunk validity and immutable document metadata. No token/user ID goes to Wikipedia JS. Older WebViews without the safe bridge retain Reader functionality and explain that measurement is unavailable. Tracker injection occurs after page readiness and never backfills missed time. Same-page anchors preserve the document session.

Current-article navigation accepts Japanese/English `/wiki/title` and `/w/index.php` with `title` or positive `curid`, including optional `action=view`. Edit/history/oldid/diff and conflicting identifiers remain ineligible; DOM namespace/disambiguation and Resolver trackability checks still decide measurement.

Search calls Wikipedia directly, with 300 ms debounce, IME composition suppression, actual HTTP cancellation and request generation checks. HTTP 429 establishes a process-wide, per-wiki monotonic deadline using Retry-After seconds or HTTP-date; invalid/missing values use 30 seconds. Cancellable retries and reopening Search respect the deadline, and only the latest query generation continues. Response-body reading, JSON parsing and closing finish on the OkHttp callback worker before the caller resumes; cancellation cancels the actual Call. Only articles actually opened enter the local search history. Search errors, empty results and loading are separate; HTML excerpts render as text.

Foreground saves use WorkManager as a durable retry trigger, not a ten-second background guarantee. ACKs handle partial success, 413 splits, 422 diagnostics, Retry-After and jittered backoff; 401/403 wait for explicit re-linking. Current recording controls are fetched before replay so epoch/article deletion markers remove old queue payloads locally. When cloud consent or server collection is OFF, control cleanup remains allowed and pending URL resolution and event batches are suppressed. Reader resolution refreshes the same control immediately before sending the URL; control failure keeps the Wikipedia page available and suppresses resolution. A Settings-shared request-order guard rejects superseded control replies before pruning or persisting, across Reader and Worker Api instances. The API guard binds resolve/batch to that current control generation and owner/device, so delayed responses cannot restore permission or remove new-epoch rows. Article deletion markers stop the old session and defer a new session until strictly after cutoff, current resolution and Reader eligibility. A shared API guard rechecks permission before every resolve/batch request. Account explains that unsent rows remain local until reconsent and server collection are enabled, and provides an OFF-state discard action. Statistics and the three reading states use the server's owner-checked responses; manual state and privacy controls link to Dashboard.

Browser management links use the public `dashboard_url` returned by anonymous `GET /api/v1/config`. The validated origin is cached for the configured API; changing the API clears that cache. Offline/older servers retain the cached origin or use the API's origin. Overview, article/library and privacy paths are `/app`, `/app/articles/{id}` or `/app/library`, and `/app/settings/privacy`. Pairing URLs must match the configured Dashboard origin and displayed grant. Only a debug emulator configured with API host `10.0.2.2` maps the server's loopback Dashboard host to `10.0.2.2`; HTTPS release URLs retain their declared host.

## Emulator / ST checks

Build and JVM checks alone do not prove WebView lifecycle or actual provider login. Use a dedicated, unlinked API 36 emulator for these commands. The scheduling test runs a real WorkManager job and expects an empty, successful sync. After a pairing test, keep the local API running until the app observes the final revocation. Stopping the API while a device is still linked makes the job retry.

```powershell
powershell -ExecutionPolicy Bypass -File apps/android/build.ps1 -Tasks connectedDebugAndroidTest
# For a restricted desktop host where Gradle UTP cannot collect results:
powershell -ExecutionPolicy Bypass -File apps/android/test-device.ps1
```

For the separate in-place update test, preserve the old debug APK and its matching test APK first. Link a synthetic user, then run `RetainedStateRegressionTest` with `retention_stage=seed` and `verify`. Install both new APKs with `adb install -r` using the same signer and pass the original device ID, event ID and payload digest to `verify` and `sync`. For a local QA API on port 18080, use `10.0.2.2` or `adb -s <serial> reverse tcp:18080 tcp:18080` with `http://127.0.0.1:18080/api/v1`. Check one accepted event after replay, then revoke, relink and verify recording remains off. Remove the forwarding with `adb -s <serial> reverse --remove tcp:18080` after the test.

Instrumentation checks real SQLite reopen/immutability/account isolation/deletion epoch and Keystore encryption. Privacy regressions migrate an actual v1 database and use an emulator loopback HTTP server to verify control-only traffic while OFF and resolve/batch replay after resuming. They use a separate device-protected storage realm, preserving the actual Reader account. For the complete smoke test, install the debug APK, select 「アカウント」 → 「ログインを始める」 → 「コードをコピーしてWebを開く」, paste the eight-character code and approve the device in the browser. Check that the app shows the account automatically, enable Dashboard collection, and read an article actively for at least 30 seconds. Verify its owner, intervals, time and state in Dashboard. Repeat offline recovery, Account/Search/background pause, article/full deletion with a saved old queue, and unlink/re-link to a different account. Inspect only synthetic accounts and redact credentials from evidence. Real provider registration, HTTPS service reachability and final release signing remain operator prerequisites.

The live-page focus regression runs only when explicitly enabled against an already linked synthetic account with cloud recording enabled:

```powershell
adb -s emulator-5554 shell am instrument -w -e native_smoke true -e class org.wikimf.reader.ReaderFocusRegressionTest org.wikimf.reader.test/androidx.test.runner.AndroidJUnitRunner
adb -s emulator-5554 shell am instrument -w -e native_dashboard_smoke true -e class org.wikimf.reader.DashboardLinkIntegrationTest org.wikimf.reader.test/androidx.test.runner.AndroidJUnitRunner
```

The second command exercises the real Compose management buttons against the local API at `10.0.2.2:8000` with Dashboard origin `localhost:5173`. It captures the browser intents without signing in or accepting browser terms. Without their explicit flags, these external-service tests are skipped; the default runner's total is not evidence that they passed. [VERIFICATION.md](VERIFICATION.md) records the actual emulator run and its limits. `build.ps1 -Tasks assembleRelease` remains unsigned unless all release signing variables are supplied; use the staging procedure below for an installable ST APK.

Debug builds alone permit HTTP to `10.0.2.2`, `127.0.0.1` and `localhost` for local integration tests. Release builds require HTTPS. No arbitrary external cleartext API is accepted.

## Play build and verification

Run these commands from the repository root with the signing environment unset. The resulting `apps/android/app/build/outputs/bundle/release/app-release.aab` is an unsigned verification artifact. The APK for inspecting the release manifest is `app/build/outputs/apk/release/app-release-unsigned.apk`.

```powershell
& ./apps/android/build.ps1 -Tasks @('testReleaseUnitTest','testStagingUnitTest','assembleRelease','assembleStaging','bundleRelease','lintRelease','lintStaging')
```

For a Play upload, provide the existing PKCS12 upload key via `WIKIMF_SIGNING_KEYSTORE`, `WIKIMF_SIGNING_STORE_PASSWORD`, `WIKIMF_SIGNING_KEY_ALIAS`, `WIKIMF_SIGNING_KEY_PASSWORD` and set `WIKIMF_UPLOAD_CERT_SHA256` to the independently verified SHA-256 fingerprint of its upload certificate. Use the upload certificate registered for this app. Store credentials outside Git and logs.

Run `powershell -ExecutionPolicy Bypass -File apps/android/build.ps1 -PlayRelease`. Only after checking the signature and certificate does it copy the AAB to `apps/android/app/build/outputs/play/wikimf-play.aab`. Use this copy only after the command reports success. A previous build can remain after a failed command. No command here uploads to Play.

Before rollout, test an update through a Play internal track on a physical Android 16 device, including a 16 KB page-size device. Verify the actual browser link, app return, edge-to-edge controls, Back, offline restart, retained history, pending events, consent, device revocation and new approval. Keep a separate device for each signer. Changing the signer or app ID prevents an in-place update. Do not uninstall an app containing unsent events to work around a signature mismatch.

## Signed staging APK for one-device ST

Complete emulator function checks, build the release APK, install it on one personal Android, verify real Wikipedia/API/PG/Dashboard end to end, then focus on lifecycle/network/Keystore/browser/IME behavior and use it normally for 3–7 days. Emulator success is not physical-device acceptance. The [Japanese device ST guide](../../docs/releases/android-device-ST.md) contains the concrete sequence and prerequisites.

```powershell
# PowerShell 7. Create a key only when starting a new ST signing series.
pwsh -ExecutionPolicy Bypass -File apps/android/release-signing.ps1 -Create
pwsh -ExecutionPolicy Bypass -File apps/android/build.ps1 -StagingRelease
```

The 0.1.7 staging series uses a new ST key. The old `87ad275` APK cannot be updated in place. Preserve any unsent data on existing installations and use a separate test device. Reuse the 0.1.7 signing key for subsequent ST updates. See the [certificate and installation guide](../../docs/releases/android-device-ST.md).

The signed test APK is `app/build/outputs/apk/staging/app-staging.apk` with a `-staging` version suffix and the original ST application ID. The helper checks its signature, expected certificate, separation from the debug certificate and compiled manifest. Staging and release both reject cleartext and disable WebView debugging.

Staging material stays in ignored `.local/signing/`. Windows DPAPI protects its password. Keep this key for later ST updates. Use `-StagingRelease` on its own. The local ST key cannot sign the Play artifact.

Standard builds default to `https://wikimf.yurufuwasystem.dev/api/v1` and retain a configured endpoint across upgrades. Only LAN builds expose the address field. The five-minute login code shows a Japan-time deadline. An activity-scoped ViewModel polls the validated grant at the server's interval, with encrypted pending state for process recreation. The shared @ID is permanent. Only the owner can edit the display name in the shared profile.

LAN HTTP 検証版は別 applicationId `org.wikimf.reader.lan` で通常版と並存します。[直接インストールと PC 起動手順](../../docs/releases/android-lan-verification.md) に従ってください。release は HTTPS のみです。
