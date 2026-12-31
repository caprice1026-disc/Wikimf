# Android verification

## Local Account UI regression on a disposable emulator

CI runs the Android 36 transport, lifecycle, privacy, measurement, control and sync
classes listed in `.github/workflows/ci.yml`. It omits `PendingRecordUiRegressionTest`.
Run that class separately for pending records, cancellation, the history owner and
the named switches. The fixture creates and discards synthetic records.

1. Create a fresh API 36 AVD in a separate AVD home. Disable external networking
   and keep loopback available. Use an unlocked foreground test session. From
   `apps/android`, run `gradle -PwikimfIsolatedUiTest=true :app:assembleDebug :app:assembleDebugAndroidTest`.
2. Set `SERIAL` to that emulator's exact serial. Check `adb -s "$SERIAL" emu avd name`
   against the new AVD and check `adb -s "$SERIAL" shell pm list packages org.wikimf.reader`
   returns no packages. Stop on any mismatch. Never reinstall over an existing app.
3. Run the following commands on that AVD only. Require the JUnit success count,
   then uninstall both packages, stop the AVD and delete just the disposable AVD
   from its dedicated home. No screenshots or external services are required.

```sh
adb -s "$SERIAL" install app/build/outputs/apk/debug/app-debug.apk
adb -s "$SERIAL" install app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb -s "$SERIAL" shell am instrument -w -e pending_record_ui true \
  -e class org.wikimf.reader.PendingRecordUiRegressionTest \
  org.wikimf.reader.uitest.test/androidx.test.runner.AndroidJUnitRunner
adb -s "$SERIAL" uninstall org.wikimf.reader.uitest.test
adb -s "$SERIAL" uninstall org.wikimf.reader.uitest
adb -s "$SERIAL" emu kill
```

## Android 16, Reader 0.1.7 — 2026-12-31 JST

The local API 36 x86_64 emulator ran 23 transport, lifecycle, privacy, Reader UI, measurement, recording control and sync tests with no failures on the final run. The first scheduling run retried after the fixture API stopped before the client saw its final revocation. Restarting that API allowed the actual WorkManager job to observe the rejection. The full suite then passed without clearing app data.

An in-place debug update from 0.1.6 (10) to 0.1.7 (11) preserved the custom QA endpoint, encrypted device credential, local and cloud consent choices, history and a pending payload digest. The local FastAPI and SQLite fixture accepted the event once and deduplicated its replay. Both Reader and Account prompted for a new link after revocation. A new approval for the same synthetic account issued a new device ID with cloud recording off. Both test devices were revoked. The test used a temporary adb reverse on port 18080 after the emulator's virtual network dropped a connection.

All five variants passed 31 JVM tests each and lint without errors. Release had 25 warnings. Both LAN variants passed the APK signature and network checks. Release APK ZIP alignment and all native library load segments in the APK and unsigned AAB passed static 16 KB checks. This emulator used 4 KB pages. Physical 16 KB execution, upload signing, Play updates and production login remain unverified. See the [build and device checklist](README.md#play-build-and-verification).

## Earlier verification — 2026-10-04 JST

2026-10-11 update: [Issue #19–#27 verification](../../docs/releases/issue-fixes-19-27.md) records subsequent API35 fixture regressions. [Control-order follow-up](../../docs/releases/control-order-regressions.md) records the independently reproduced stale-response race, its repair and current checks/limits. Counts and source identities below remain historical. The signed `87ad275` APK does not contain those fixes; it must be rebuilt with the existing ST key before current-source physical acceptance.

The latest emulator ST used API 35 x86_64, Windows Hypervisor Platform and WebView 124.0.6367.219. Search, article DOM and MediaWiki metadata used actual Japanese and English Wikipedia. Native pairing, recording, item ACKs, deletion, statistics and background recovery used a dedicated local FastAPI/PostgreSQL QA account at port 8002, with Dashboard at port 5174. Only the QA identity was synthetic. Production OAuth and deployed HTTPS are not covered.

## Recorded emulator ST — source `87ad275e62ddba6a83d8467b0ab58e568bbad5ad`

[Compact results](verification/emulator-st-summary.json) contain assertions, flags, artifact SHA-256 and remaining ST. [Timestamped observations](verification/emulator-st-observations.json) retain public event structure, immutable queue hashes, native UI, process IDs and actual API results without authentication values.

| Check | Observed result | Evidence |
| --- | --- | --- |
| Final Windows build | `testDebugUnitTest assembleDebug assembleDebugAndroidTest assembleRelease lintDebug` succeeded in 64 seconds; JVM 10, skip 0; lint 0 errors / 9 warnings | [emulator-build.txt](verification/emulator-build.txt) |
| Final native APK suite | **11 passed**, 0 failed / skipped, 72.09 seconds: privacy/Worker HTTP 6, persistence/Keystore 2, JA focus 1, management Intent 1, JA/EN Search UI 1; all external-service flags enabled | [emulator-final-native-suite.txt](verification/emulator-final-native-suite.txt) |
| Actual Native pairing transport | Separate opt-in preparation: grant start → Web CSRF approval → Native exchange; 1 passed, original encrypted preferences backed up first | [emulator-qa-preparation.txt](verification/emulator-qa-preparation.txt), [EmulatorQaPreparationTest.kt](app/src/androidTest/java/org/wikimf/reader/EmulatorQaPreparationTest.kt) |
| Actual JA / EN identity and recording | `jawiki:2460204` and `enwiki:9228`, nonquarantined activities above 10 seconds; same QA owner verified in actual Dashboard Library and Activity | [emulator-st-summary.json](verification/emulator-st-summary.json), [Dashboard evidence](../../docs/releases/evidence/android-live-dashboard.json) |
| Search and initial navigation UI | Actual JA/EN candidates; candidate display does not add history; selected URL / live DOM / stored page IDs match; reselection deduplicates; empty query shows both histories; unmatched query shows no results; OS back retains Reader; initial history buttons disabled | [NativeSearchUiRegressionTest.kt](app/src/androidTest/java/org/wikimf/reader/NativeSearchUiRegressionTest.kt) |
| Offline Search / retry | Actual native error and retry controls; restoring network and retrying shows no results; history unchanged. OS back with empty Reader history moves the task to Launcher | [Timestamped observations](verification/emulator-st-observations.json) |
| Real WorkManager recovery | Network unavailable for 165.393 seconds; restored while Reader remained in background / swipe lock. Worker succeeded and ACK drained queue within 19.728 seconds, without foreground launch; accepted 15,546 ms | [emulator-st-summary.json](verification/emulator-st-summary.json) |
| Screen OFF / awake swipe lock | OFF cumulative time stayed 15,000 ms; awake locked cumulative API time stayed 43,984 ms over 24.909 seconds after settling. Swipe lock was nonsecure | [emulator-st-summary.json](verification/emulator-st-summary.json) |
| Process recreation / force-stop | Original immutable queue rows preserved; force-stop/relaunch retained five rows with identical ID / owner / device / payload SHA. Online process recreation restored Earth, scrollY 1800, history length 2, new process and new session | [emulator-st-summary.json](verification/emulator-st-summary.json) |
| Font configuration recreation | OS font scale 1.0 → 1.3 preserved Earth / scrollY 1800 and started a new session; restored 1.0 afterward | [emulator-st-summary.json](verification/emulator-st-summary.json) |
| Article deletion / epoch | Real Web+CSRF deletion removed stale article payloads; all-history deletion incremented epoch 1 → 2 and cleared four stale-epoch payloads. Server history did not resurrect; local history retained | [emulator-st-summary.json](verification/emulator-st-summary.json) |
| Final long timer freeze / ACK | **141.977 seconds frozen**: measured prefix preserved at seq 5 / 11,000 ms / cumulative 20,339 ms; seq 6 / 56 ms adds zero active time; subsequent real activity reaches 41,237 ms. Actual API ACK, background Worker success, queue 0, `invalid_event` diagnostic delta 0 | [emulator-st-summary.json](verification/emulator-st-summary.json) |
| Renderer crash / retry | Actual `Page.crash` produced the native retry control. Retry restored the original Earth URL / page 9228 and a fresh focused session. New WebView starts at scroll 0 / history length 1 | [emulator-st-summary.json](verification/emulator-st-summary.json) |
| External URL / new window | A test anchor outside article content, clicked with an actual user gesture, displayed the external confirmation; cancel retained the document. `target=_blank` followed the same flow; `intent:` was rejected with a native message | [Timestamped observations](verification/emulator-st-observations.json) |
| Overview / Privacy management | Real Compose clicks captured `http://10.0.2.2:5174/app` and `/app/settings/privacy`, independent of the API port | [DashboardLinkIntegrationTest.kt](app/src/androidTest/java/org/wikimf/reader/DashboardLinkIntegrationTest.kt) |
| Original data / environment restoration | Both original preference XML files match backup hashes; Keystore preserved without uninstall. Existing owner history stays searched 2 / viewed 3, queue 0. Wi-Fi/data, font 1.0, automatic rotation / portrait and original disabled lockscreen restored; app force-stopped | [emulator-preferences-restored.json](verification/emulator-preferences-restored.json) |

Background sync now drains up to twenty progressing batches per Worker run, refreshing control before each batch. Current-device pending rows include future retries; old-device rows do not cause endless retry. The real emulator HTTP regressions cover row/byte splitting, 1,001 rows across the bounded run, partial/missing ACKs, future deadlines, and a fifty-row terminal-resolution prefix followed by a valid row. Known terminal article codes remove only that row; unknown 404 / invalid-server responses / transient failures retain the payload and retry.

The old timer freeze produced a 97,999 ms interval and two retained `invalid_event` diagnostics. Those remain historical failure evidence. The shared tracker now saves the measured prefix before skipping an unobserved long gap, and the native bridge rejects intervals above the API's 60,000 ms limit. The final check confirms prefix/span preservation and accepted later events, rather than treating dropped events as success. CDP `active` alone leaves the document hidden; an actual Home → Reader transition restored visibility in this test. Renderer recovery previously loaded the language homepage; the fixed startup URL policy preserves the current trusted article.

Failed Search and management automation attempts remain in separate `*-attempt.txt` files and are excluded from passing counts. The final management harness waits for visible Account content after Activity transitions. Its follow-up test-only APK build succeeded in 19 seconds; the production APK and tracker hash did not change.

Reproduction uses `python apps/android/prepare-emulator-qa.py .tmp/backend-live-smoke.json` with the private local QA fixture, explicit `native_smoke`, `native_dashboard_smoke` and `native_search_smoke` instrumentation flags, and the dedicated `native_search_owner`. Public action evidence is recorded with `python apps/android/verify-emulator.py <operation> <label> [args]`; it targets only `emulator-5554`. `prepare-emulator-qa.py restore` stops the app and restores the encrypted preference backup without printing credentials. The existing backup must be explicitly archived before another preparation.

The latest signed staging release and physical-device entry procedure are documented in [Android device ST](../../docs/releases/android-device-ST.md). The [release emulator results](verification/release-emulator-summary.json) confirm this same APK's guest JA/EN search and reading, HTTP rejection, and consent/history retention after process restart, OS reboot and same-APK reinstall on a separate AVD. Package debuggable is false; its userdebug OS forces WebView DevTools on despite the application's false request, so effective disabling on a normal user OS remains ST. Remaining validation is production OAuth / HTTPS, release linked-token Keystore/cloud E2E, one physical device including secure lock and hardware Keystore, and 3–7 days of normal use. Actual HTTP 429 injection, small-screen large-font visual quality, SSL-error / unsupported WebView environments and completed external-browser login remain explicit ST cases. Offline process recreation has no offline article cache: queue/history survive while the page shows a network error.

## Historical M10 / Issue #15 and #17 baseline

The earlier baseline below used real public English Wikipedia rendering but synthetic MediaWiki metadata and OAuth identity. Its unsigned-release and smaller-suite rows describe those earlier runs, not the current signed ST release.

| Check | Observed result | Evidence |
| --- | --- | --- |
| JVM boundary / Dashboard URL / search cooldown tests | 10 passed, 0 failed | `app/build/test-results/testDebugUnitTest/TEST-org.wikimf.reader.BoundaryTest.xml`, `TEST-org.wikimf.reader.DashboardUrlsTest.xml`, `TEST-org.wikimf.reader.SearchCooldownTest.xml` |
| Native persistence / Keystore | 2 passed, 0 failed | [persistence.txt](verification/persistence.txt) |
| Explicit live-page focus regression | 1 passed, 0 failed in 26.046 seconds; `native_smoke=true` | [native-smoke.txt](verification/native-smoke.txt) |
| Explicit management button / browser Intent regression | 1 passed, 0 failed in 5.356 seconds; actual Overview and Privacy `ACTION_VIEW` values captured | [dashboard-intents.txt](verification/dashboard-intents.txt), [dashboard-links.json](verification/dashboard-links.json) |
| Final APK native suite | 4 passed, 0 failed in 28.407 seconds; both external-service flags enabled; includes API destination credential boundary | [native-final-suite.txt](verification/native-final-suite.txt) |
| Issue #15 / #17 final APK suite | 8 passed, 0 failed in 41.655 seconds; privacy 4, persistence 2, real Wikipedia focus 1, management Intent 1 | [privacy-final-suite.txt](verification/privacy-final-suite.txt), [privacy-regressions.json](verification/privacy-regressions.json) |
| v1 → v2 DB migration | 220 legacy quarantined payloads totaling over 10 MiB removed; 100 bounded diagnostics, active queue and article history retained; deleted marker absent from SQLite file | [PrivacyRegressionTest.kt](app/src/androidTest/java/org/wikimf/reader/PrivacyRegressionTest.kt) |
| Terminal payload cleanup / capacity | Expiry, epoch and article deletion including future retry rows remove payloads; rejection diagnostics capped at 100; new valid enqueue succeeds | [PrivacyRegressionTest.kt](app/src/androidTest/java/org/wikimf/reader/PrivacyRegressionTest.kt) |
| OFF / reconsent HTTP boundary | Actual emulator loopback HTTP: local consent OFF, collection OFF and consent revoked during control send only control; reconsent sends resolve then batch and drains queue | [privacy-regressions.json](verification/privacy-regressions.json) |
| Reader fresh control / failure | Cached permission true with fresh collection OFF or control HTTP 503 sends only control and no article URL | [privacy-regressions.json](verification/privacy-regressions.json) |
| Debug build / lint | Build succeeded; lint 0 errors, 9 warnings | `app/build/reports/lint-results-debug.html` |
| Unsigned release build | `assembleRelease` succeeded | [Artifact size and SHA-256](verification/native-e2e.json) |
| Linked native recording / shared owner stats | Earth session accepted 120,629 ms, nonzero coverage, `partial`, no quarantine; outbox drained to 0 | [native-e2e.json](verification/native-e2e.json) |
| Account pause | Accepted time remained 44,980 ms over a 12-second observation after settling | [native-e2e.json](verification/native-e2e.json) |
| Real offline recovery | Wi-Fi/data disabled: 2 durable rows; restored: 0 rows, accepted cumulative time 81,821 ms, no quarantine | [offline-observation.json](verification/offline-observation.json) |
| Android Home / background pause | Accepted time remained 34,989 ms over 12 seconds; foreground return preserved session and position | [background-pause.json](verification/background-pause.json) |
| Reader → Search → Reader | URL, scrollY 1800, history and session preserved; WebView regained focus | [lifecycle-observations.json](verification/lifecycle-observations.json) |
| Same-page fragment | Session preserved | [lifecycle-observations.json](verification/lifecycle-observations.json) |
| Activity recreation / rotation | Moon position 1030.545 preserved in landscape and portrait; each recreation started a new session | [lifecycle-observations.json](verification/lifecycle-observations.json) |
| Native back / forward after recreation | Earth → Moon search-history navigation, back to Earth, forward to Moon; Moon position restored | [lifecycle-observations.json](verification/lifecycle-observations.json) |

The focus regression reproduced the search/native controls retaining input focus, then confirmed that Reader requests WebView focus before measuring. A `loadDataWithBaseURL` fixture with a final `about:blank` URL was rejected by the trusted-document check; successful recording used the actual Wikipedia URL. The strict main-frame/origin boundary remains enabled.

The historical Issue #15 / #17 passing count was eight: four privacy tests, two persistence tests, one explicit live-page focus test and one explicit management Intent test. All eight ran together on that APK, with real Wikipedia activity accepted above 10,000 ms by the restarted API/PG service. The current eleven-case suite above supersedes that count. The ordinary instrumentation run skips external-service tests unless explicitly enabled; skipped cases are not included in passing counts. Gradle's UTP result collector failed in this restricted Windows host; actual AndroidJUnitRunner results were obtained directly through adb.

Database version 2 preserves the active queue and local article history, replaces terminal quarantine rows with safe diagnostics containing only event ID, owner, code and timestamp, and limits diagnostics to the latest 100 across the device. SQLite secure deletion is enabled. The migration regression checks both logical rows and absence of the erased marker from the actual database file. Diagnostic counts represent retained bounded entries, not a lifetime total. The first implementation's `execSQL` use for the result-returning PRAGMA was rejected on the emulator; `rawQuery` corrected it, and that failed attempt is excluded from passing counts.

Both background sync and Reader use the same fresh recording control and local cleanup. The shared HTTP guard rechecks consent, collection and device binding before each reading-content request. Control errors suppress Reader URL resolution while Wikipedia remains available. OFF-state UI explains local retention and offers discard before reconsent. The HTTP regressions exercise the actual Android OkHttp/SQLite/Keystore path against a synthetic emulator loopback server, using isolated storage; they do not exercise production OAuth or HTTPS.

The Keystore persistence test uses a separate device-protected storage realm and verifies that setting the same API URL or a trailing-slash variant preserves credentials and consent. Changing the destination clears both before publishing the new URL, preserves the old owner/device queue, and rejects an already captured old credential before any HTTP request. The actual linked test account remains in credential-protected storage and was preserved.

The three search cooldown regressions cover Retry-After seconds, HTTP-date, past dates, invalid-value fallback and overflow; independent wiki deadlines, extension and expiration; and cancellation of an earlier query while the latest generation waits for the retained deadline. An actual injected HTTP 429 UI scenario remains ST-06.

The API's public config returned `http://localhost:5173`; the debug emulator cached `http://10.0.2.2:5173` independently of its API at port 8000. Real Compose button clicks produced `http://10.0.2.2:5173/app` and `http://10.0.2.2:5173/app/settings/privacy`. A separate physical click launched Chrome with the privacy URL. Chrome remained on its first-run screen, without terms acceptance or sign-in; completed browser login/navigation remains ST. Initial automation attempts could not search Compose virtual nodes or scroll its lazy list; native-tree traversal and a touch swipe corrected the test harness. Failed attempts are not passing tests.

The remaining lint warnings concern synchronous preference persistence, intentionally pinned dependency versions and backup rules with backup disabled. These historical runs did not cover production HTTPS, Google/GitHub registrations or physical-device ST. The latest emulator section above adds renderer recovery and real deletion/epoch/pairing checks. No account deletion or shared test-owner unlink was performed.

Tool downloads, emulator files, caches, debug keys and local database snapshots are ignored under `.tooling`. Evidence files contain no tokens, OAuth secrets, cookies or device-link secrets. Wi-Fi/data and rotation settings were restored after testing.
