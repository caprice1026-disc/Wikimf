package org.wikimf.reader

import android.app.Activity
import android.app.Instrumentation
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Rect
import android.os.Build
import android.view.accessibility.AccessibilityNodeInfo
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.test.platform.app.InstrumentationRegistry
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.time.Instant
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/** Opt-in real Account UI with isolated data and loopback-only API fixtures. */
class PendingRecordUiRegressionTest {
    private val instrumentation get()=InstrumentationRegistry.getInstrumentation()
    private var lastClick="none"
    private fun bringForward(activity:MainActivity) {
        // Bring this exact fixture task forward; launching the component again
        // can create a fresh App and replace the injected Account content.
        instrumentation.uiAutomation.adoptShellPermissionIdentity(android.Manifest.permission.REORDER_TASKS)
        try {
            instrumentation.targetContext.getSystemService(android.app.ActivityManager::class.java).moveTaskToFront(activity.taskId,0)
        } finally { instrumentation.uiAutomation.dropShellPermissionIdentity() }
        await("The fixture Activity must own the focused window") {
            var focused=false;instrumentation.runOnMainSync { focused=activity.hasWindowFocus() };focused
        }
    }
    private fun find(node: AccessibilityNodeInfo, predicate:(AccessibilityNodeInfo)->Boolean): AccessibilityNodeInfo? {
        if (node.isVisibleToUser && predicate(node)) return node
        for(i in 0 until node.childCount) node.getChild(i)?.let { child -> find(child,predicate)?.let { return it } }
        return null
    }
    private fun text(label:String)=instrumentation.uiAutomation.rootInActiveWindow?.let { root ->
        find(root) { it.text?.toString()?.contains(label)==true || it.contentDescription?.toString()==label }
    }
    private fun await(message:String, condition:()->Boolean) {
        repeat(100) { if(condition())return;Thread.sleep(100) }
        failWithScreen(message)
    }
    private fun failWithScreen(message: String): Nothing {
        instrumentation.uiAutomation.takeScreenshot()?.let { bitmap ->
            java.io.File(instrumentation.targetContext.cacheDir,"pending-record-failure.png").outputStream().use {
                bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)
            }
            bitmap.recycle()
        }
        error("$message; last fixture click: $lastClick")
    }
    private fun show(label:String):AccessibilityNodeInfo {
        val automation = instrumentation.uiAutomation
        repeat(15) { attempt ->
            // Compose may reuse a virtual node as a row scrolls into view.
            // Read the new node rather than the cached offscreen bounds.
            if (attempt > 0 && Build.VERSION.SDK_INT >= 34) automation.clearCache()
            text(label)?.let { return it }
            if (attempt == 14) return@repeat
            val root = automation.rootInActiveWindow
            val list = root?.let { find(it) { node -> node.isScrollable && node.className != "android.webkit.WebView" } }
            // A Compose action may return false even though a scroll has started.
            val direction = if (attempt < 7) AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                else AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
            list?.performAction(direction)
            Thread.sleep(150)
            automation.waitForIdle(400, 5000)
        }
        failWithScreen("Account text did not appear: $label")
    }
    private fun click(label:String, accessibility: Boolean = text(label) == null):AccessibilityNodeInfo {
        show(label)
        // ACTION_SCROLL_FORWARD animates, so Main idle alone does not mean
        // accessibility coordinates have stopped moving.
        instrumentation.uiAutomation.waitForIdle(200,5000)
        instrumentation.waitForIdleSync()
        var clicked:AccessibilityNodeInfo?=null
        await("Clickable target unavailable: $label") {
            // Account also has a non-clickable page heading; choose an actual action.
            var node=instrumentation.uiAutomation.rootInActiveWindow?.let { root -> find(root) { candidate ->
                if(candidate.text?.toString()!=label && candidate.contentDescription?.toString()!=label) false else {
                    var parent:AccessibilityNodeInfo?=candidate
                    while(parent!=null&&!parent.isClickable)parent=parent.parent
                    parent?.isEnabled==true
                }
            } }
            while(node!=null&&!node.isClickable)node=node.parent
            if(node!=null&&node.isEnabled){clicked=node;true}else false
        }
        // Newly inserted or scrolled rows can move between layout and touch dispatch.
        // Exercise their accessibility action and assert the resulting dialog.
        if (accessibility) {
            lastClick = label
            clicked!!.performAction(AccessibilityNodeInfo.ACTION_CLICK)
            return clicked!!
        }
        // Use the same touch path as the independent review. Virtual Compose
        // ACTION_CLICK can return false while asynchronously opening a dialog.
        val bounds=android.graphics.Rect();clicked!!.getBoundsInScreen(bounds)
        val window=android.graphics.Rect();instrumentation.uiAutomation.rootInActiveWindow?.getBoundsInScreen(window)
        lastClick="$label bounds=$bounds window=$window"
        val down=android.os.SystemClock.uptimeMillis()
        for(action in listOf(android.view.MotionEvent.ACTION_DOWN,android.view.MotionEvent.ACTION_UP)) {
            val event=android.view.MotionEvent.obtain(down,android.os.SystemClock.uptimeMillis(),action,bounds.exactCenterX(),bounds.exactCenterY(),0).apply { source=android.view.InputDevice.SOURCE_TOUCHSCREEN }
            try {assertTrue(instrumentation.uiAutomation.injectInputEvent(event,true))}finally{event.recycle()}
            if(action==android.view.MotionEvent.ACTION_DOWN)Thread.sleep(60)
        }
        instrumentation.waitForIdleSync()
        return clicked!!
    }
    private class Fixture(val settings:Settings,val store:LocalStore,val device:LinkedDevice,val other:LinkedDevice) {
        fun rows()=store.rows(device).associate { it.id to it.payload }
        fun add(device:LinkedDevice=this.device):String {
            val id=UUID.randomUUID().toString()
            assertTrue(store.enqueue(device,JSONObject().put("event_id",id).put("recording_epoch",1).put("synthetic_progress",123),null))
            return id
        }
    }
    private fun fixture(quarantine:Boolean=true,appOwned:Boolean=false,block:(Fixture,MainActivity)->Unit) {
        assumeTrue(InstrumentationRegistry.getArguments().getString("pending_record_ui")=="true")
        assertTrue("Use the dedicated Debug test variant",BuildConfig.DEBUG)
        assertTrue("Build the isolated UI app with -PwikimfIsolatedUiTest=true",BuildConfig.APPLICATION_ID=="org.wikimf.reader.uitest")
        val context=if(appOwned) instrumentation.targetContext else instrumentation.targetContext.createDeviceProtectedStorageContext()
        val settings=Settings(context)
        assertTrue("The isolated fixture must start unlinked; never replace existing credentials",settings.device()==null)
        val previousApi=settings.apiUrl;val previousCloud=settings.cloudConsent;val previousLocal=settings.localConsent
        val previousEnabled=settings.serverEnabled;val previousPause=settings.paused;val previousEpoch=settings.epoch
        val previousStatus=settings.status
        val previousMarkers=settings.deletionMarkers()
        val device=LinkedDevice(UUID.randomUUID().toString(),UUID.randomUUID().toString(),"synthetic-no-authority-token","Confirmation fixture")
        val other=LinkedDevice(UUID.randomUUID().toString(),UUID.randomUUID().toString(),"synthetic-no-authority-token","Other fixture")
        var activity:MainActivity?=null
        val store=LocalStore(context);val f=Fixture(settings,store,device,other)
        MockWebServer().use { server ->
            val body="""{"library":{"qualified_article_count":0,"state_counts":{"completed":0}},"activity":{"active_ms":0,"estimated_unique_read_chars":0}}"""
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val data = when (request.path) {
                        "/api/v1/me/stats" -> body
                        "/api/v1/me/recording-control" -> JSONObject().put("device_id", device.deviceId)
                            .put("user_id", device.userId).put("collection_enabled", true).put("recording_epoch", 1).toString()
                        else -> "{}"
                    }
                    return MockResponse().setHeader("Content-Type","application/json").setBody(data)
                }
            }
            server.start()
            try {
                settings.apiUrl=server.url("/api/v1").toString();settings.saveDevice(device)
                settings.serverEnabled=true;settings.cloudConsent=false;settings.localConsent=true;settings.paused=false
                repeat(8) { f.add() };repeat(3) { f.add(other) }
                if(quarantine) store.quarantine(f.add(),"schema_invalid")
                store.quarantine(f.add(other),"schema_invalid")
                store.remember(device.userId,"recent",HistoryEntry(wiki="enwiki",key="confirmation-fixture",title="Retained fixture history",pageId=null,url="https://en.wikipedia.org/wiki/Imoni"))
                activity=instrumentation.startActivitySync(Intent(instrumentation.targetContext,MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)) as MainActivity
                block(f,activity)
            } finally {
                activity?.let { current ->
                instrumentation.runOnMainSync { current.finish() }
                // finish() schedules destruction; closing a DB still owned by a live Compose UI races its next frame.
                await("Fixture Activity must be destroyed before its external DB is closed") {
                    var destroyed=false;instrumentation.runOnMainSync { destroyed=current.isDestroyed };destroyed
                }
                instrumentation.waitForIdleSync()
                }
                store.discard(device.userId);store.discard(other.userId);store.clearHistory(device.userId);store.close()
                settings.unlink();settings.apiUrl=previousApi;settings.saveControl(previousEpoch,previousEnabled,previousMarkers)
                settings.cloudConsent=previousCloud;settings.localConsent=previousLocal;settings.paused=previousPause
                settings.status=previousStatus
            }
        }
    }
    private fun account(f:Fixture,activity:MainActivity, openBrowser: (String) -> Unit = {}) {
        instrumentation.runOnMainSync { activity.setContent { MaterialTheme(colorScheme = ReaderColors) {
            AccountScreen(instrumentation.targetContext.createDeviceProtectedStorageContext(),f.settings,f.store,f.device,activity.login,openBrowser=openBrowser,changed={},logout={})
        } } }
        bringForward(activity)
        await("Dedicated Account Activity must be foreground") {
            instrumentation.uiAutomation.rootInActiveWindow?.packageName?.toString()==instrumentation.targetContext.packageName
        }
        // The loopback stats response inserts content above the actions.
        // Wait for it before reading coordinates, rather than tapping an old layout.
        await("The fixture stats response must be visible") { text("自動で記録した記事")!=null }
        instrumentation.uiAutomation.waitForIdle(200,5000)
        instrumentation.waitForIdleSync()
    }
    @Test fun officialSiteOpensWithoutAccountOrArticleData() = fixture { f, activity ->
        val destination = AtomicReference<String>()
        account(f, activity) { destination.set(it) }
        click("ゆるふわシステムの公式サイトを開く", accessibility = true)
        await("Official site link must open the browser") { destination.get() != null }
        assertEquals("https://yurufuwasystem.dev/", destination.get())
    }

    @Test fun emptyPendingRecordsShowNoTargetAndReactToNewRowsAndAck()=fixture(quarantine=false) { f,activity ->
        f.rows().keys.forEach(f.store::ack)
        account(f,activity)
        show("ダッシュボードを開く")
        assertNull(text("エラー情報"))
        assertNull(text("未送信の記録とエラー情報を削除"))
        val id=f.add()
        show("未送信の記録とエラー情報を削除")
        assertNotNull(text("未送信 1件"))
        click("未送信の記録とエラー情報を削除", accessibility = true)
        await("New row must open its confirmation") { text("未送信の記録とエラー情報を削除しますか？")!=null && text("未送信 1件・エラー情報 0件")!=null }
        click("キャンセル");assertEquals(setOf(id),f.rows().keys)
        await("Cancel must return to Account") { text("未送信の記録とエラー情報を削除") != null }
        f.store.ack(id)
        await("Discard action must disappear after the last ACK") { text("未送信の記録とエラー情報を削除") == null }
        assertNull(text("未送信の記録とエラー情報を削除"))
        // Diagnostic-only data is still a valid discard target.
        val diagnostic=f.add();f.store.quarantine(diagnostic,"schema_invalid")
        await("Quarantine must replace the pending row") { text("未送信 0件・エラー情報 1件") != null }
        click("未送信の記録とエラー情報を削除", accessibility = true)
        await("Diagnostic-only confirmation must be explicit") { text("未送信の記録とエラー情報を削除しますか？")!=null && text("未送信 0件・エラー情報 1件")!=null }
        click("キャンセル");assertEquals(1,f.store.quarantined(f.device.userId))
    }
    @Test fun actualAccountRequiresConfirmationCancelPreservesPayloadAndDoubleConfirmKeepsOtherData()=fixture { f,activity ->
        account(f,activity);val original=f.rows();val otherRows=f.store.rows(f.other).associate { it.id to it.payload }
        click("未送信の記録とエラー情報を削除")
        await("Confirmation dialog missing") { text("未送信の記録とエラー情報を削除しますか？")!=null }
        assertNotNull(text("Confirmation fixture"));assertNotNull(text("未送信 8件・エラー情報 1件"));assertNotNull(text("元に戻せません"))
        assertEquals(original,f.rows());click("キャンセル")
        await("Cancel must close the dialog") { text("未送信の記録とエラー情報を削除しますか？")==null }
        assertEquals(original,f.rows());assertEquals(1,f.store.quarantined(f.device.userId))
        click("未送信の記録とエラー情報を削除")
        val confirm=click("まとめて削除する");confirm.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        await("Confirmed records did not drain") { f.store.count(f.device.userId)==0 }
        assertEquals(0,f.store.quarantined(f.device.userId))
        assertEquals(otherRows,f.store.rows(f.other).associate { it.id to it.payload });assertEquals(1,f.store.quarantined(f.other.userId))
        assertTrue(f.store.history(f.device.userId,"recent","enwiki").any { it.title=="Retained fixture history" })
    }
    @Test fun sameCountWithDifferentEventIdsRequiresANewConfirmation()=fixture { f,activity ->
        account(f,activity);click("未送信の記録とエラー情報を削除")
        await("Initial confirmation snapshot must be visible") { text("未送信の記録とエラー情報を削除しますか？")!=null && text("未送信 8件・エラー情報 1件")!=null }
        f.store.ack(f.rows().keys.first());f.add();val replacement=f.rows()
        assertEquals(8,replacement.size);click("まとめて削除する")
        assertEquals(replacement,f.rows());assertEquals(1,f.store.quarantined(f.device.userId))
        show("記録や設定が変わりました")
    }
    @Test fun newlyQueuedEventRequiresANewConfirmation()=fixture { f,activity ->
        account(f,activity);click("未送信の記録とエラー情報を削除")
        await("Initial confirmation snapshot must be visible") { text("未送信の記録とエラー情報を削除しますか？")!=null && text("未送信 8件・エラー情報 1件")!=null }
        f.add();val changed=f.rows();click("まとめて削除する")
        assertEquals(9,changed.size);assertEquals(changed,f.rows())
        show("記録や設定が変わりました")
    }
    @Test fun permissionOrBindingChangesAndDelayedConfirmCannotEraseNewRows()=fixture { f,_ ->
        val original=f.rows()
        var confirmation=PendingDiscardConfirmation(f.device.deviceId,f.store.pendingDiscardSnapshot(f.device.userId))
        f.settings.cloudConsent=true
        assertFalse(confirmPendingDiscard(f.settings,f.store,confirmation));assertEquals(original,f.rows())
        f.settings.recheckControl(f.device)
        confirmation=PendingDiscardConfirmation(f.device.deviceId,f.store.pendingDiscardSnapshot(f.device.userId))
        assertFalse(confirmPendingDiscard(f.settings,f.store,confirmation));assertEquals(original,f.rows())
        f.settings.cloudConsent=false
        confirmation=PendingDiscardConfirmation(f.device.deviceId,f.store.pendingDiscardSnapshot(f.device.userId))
        f.settings.saveDevice(f.other)
        assertFalse(confirmPendingDiscard(f.settings,f.store,confirmation));assertEquals(original,f.rows())
        f.settings.saveDevice(f.device);f.settings.serverEnabled=true
        confirmation=PendingDiscardConfirmation(f.device.deviceId,f.store.pendingDiscardSnapshot(f.device.userId))
        assertTrue(confirmPendingDiscard(f.settings,f.store,confirmation));assertEquals(0,f.store.count(f.device.userId))
        f.add();val newRows=f.rows()
        assertFalse(confirmPendingDiscard(f.settings,f.store,confirmation));assertEquals(newRows,f.rows())
        assertEquals(3,f.store.count(f.other.userId));assertEquals(1,f.store.quarantined(f.other.userId))
    }
    @Test fun historyRequiresConfirmationAndOnlyClearsThisReader() = fixture { f, activity ->
        val other = f.other.userId
        val owner = f.device.userId
        val entry = f.store.history(owner, "recent", "enwiki").single()
        f.store.remember(other, "recent", entry)
        try {
            account(f, activity)
            click("端末内の記事履歴をすべて消去")
            show("このアカウント")
            click("キャンセル")
            assertEquals(1, f.store.history(owner, "recent", "enwiki").size)
            click("端末内の記事履歴をすべて消去")
            click("履歴を消去する")
            await("Confirmed history should disappear") { f.store.history(owner, "recent", "enwiki").isEmpty() }
            assertEquals(1, f.store.history(other, "recent", "enwiki").size)
            assertEquals(8, f.store.pending(f.device))
        } finally { f.store.clearHistory(other) }
    }

    @Test fun historyConsentFollowsTheReaderAndRejectsLatePageCallbacks() = fixture { f, _ ->
        val settings = f.settings
        val prefs = instrumentation.targetContext.createDeviceProtectedStorageContext()
            .getSharedPreferences("preferences", android.content.Context.MODE_PRIVATE)
        val old = prefs.all["local_consent"] as? Boolean
        val first = f.device.userId
        val second = f.other.userId
        val entry = f.store.history(first, "recent", "enwiki").single()
        try {
            prefs.edit().putBoolean("local_consent", true).apply()
            settings.unlink()
            assertFalse(settings.localConsent)
            settings.localConsent = true
            val guest = settings.historyOwnerAtNavigation()
            assertEquals("guest", guest)
            settings.saveDevice(f.other)
            assertFalse("Legacy opt-in cannot authorize a new user", settings.localConsent)
            assertTrue(settings.needsHistoryChoice(second))
            val beforeConsent = settings.historyOwnerAtNavigation()
            settings.setHistoryConsent(first, false)
            assertTrue(settings.savesHistory(first))
            settings.localConsent = true
            settings.rememberArticle(f.store, guest, "viewed", entry)
            settings.rememberArticle(f.store, beforeConsent, "viewed", entry)
            assertTrue(f.store.history(second, "viewed", "enwiki").isEmpty())
            assertTrue(f.store.history("guest", "viewed", "enwiki").isEmpty())
            val loading = settings.historyOwnerAtNavigation()
            settings.paused = true
            settings.rememberArticle(f.store, loading, "searched", entry)
            assertEquals(1, f.store.history(second, "searched", "enwiki").size)
            settings.localConsent = false
            settings.rememberArticle(f.store, loading, "viewed", entry)
            settings.saveDevice(f.device.copy(deviceId = UUID.randomUUID().toString()))
            assertTrue(settings.localConsent)
            settings.rememberArticle(f.store, loading, "viewed", entry)
            assertTrue(f.store.history(first, "viewed", "enwiki").isEmpty())
            assertEquals(entry, f.store.history(first, "recent", "enwiki").single())
            settings.saveDevice(f.other)
            assertFalse(settings.localConsent)
            assertTrue(f.store.history(second, "viewed", "enwiki").isEmpty())
            settings.unlink()
            assertTrue(settings.localConsent)
        } finally {
            f.store.clearHistory(second)
            val edit = prefs.edit()
            if (old == null) edit.remove("local_consent") else edit.putBoolean("local_consent", old)
            edit.apply()
        }
    }

    @Test fun searchShowsEditionAndExplainsSuggestionsBeforeInput() = fixture(appOwned = true) { f, activity ->
        val language = f.settings.language
        try {
            bringForward(activity)
            click("検索")
            show("入力した言葉をWikipediaに送ります")
            show("検索語は端末に保存しません")
            show("検索語を消去")
            for ((label, wiki) in listOf("日本語" to "jawiki", "英語" to "enwiki")) {
                click(label)
                await("The selected edition must be visible") {
                    text("${label}版を検索") != null && f.settings.language == wiki
                }
            }
            click("戻る")
            await("Search did not close") { text("メニュー") != null }
        } finally {
            f.settings.language = language
        }
    }

    @Test fun approvalSignsInWithoutASecondTapAndCancelForgetsTheCode() = fixture(appOwned = true) { f, activity ->
        bringForward(activity)
        val approved = AtomicBoolean()
        val webEnabled = AtomicBoolean()
        val opened = AtomicReference<String>()
        val monitor = object : Instrumentation.ActivityMonitor() {
            override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult? {
                if (intent.action != Intent.ACTION_VIEW) return null
                opened.set(intent.dataString)
                return Instrumentation.ActivityResult(Activity.RESULT_CANCELED, Intent())
            }
        }
        MockWebServer().use { server ->
            server.start()
            val base = server.url("/").toString().trimEnd('/')
            val id = UUID.randomUUID().toString()
            val target = "$base/link-device/$id"
            val code = "0F60684D"
            val secret = UUID.randomUUID().toString()
            val grant = JSONObject().put("link_id", id).put("verification_url", target).put("user_code", code)
                .put("device_secret", secret).put("expires_at", Instant.now().plusSeconds(120))
            val deviceId = UUID.randomUUID().toString()
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val result = when (request.path?.removePrefix("/api/v1")) {
                        "/config" -> JSONObject().put("dashboard_url", base)
                        "/device-links" -> grant
                        "/device-links/$id/exchange" -> {
                            if (JSONObject(request.body.readUtf8()).getString("device_secret") != secret)
                                return MockResponse().setResponseCode(403).setBody("{}")
                            if (!approved.get()) return MockResponse().setResponseCode(409)
                                .setBody("""{"error":{"code":"authorization_pending"}}""")
                            JSONObject().put("device_id", deviceId).put("user_id", f.device.userId)
                                .put("token", "test-only").put("display_name", "試用読者").put("recording_epoch", 1)
                        }
                        "/me/recording-control" -> JSONObject().put("device_id", deviceId).put("user_id", f.device.userId)
                            .put("collection_enabled", webEnabled.get()).put("recording_epoch", 1)
                        else -> return MockResponse().setResponseCode(404).setBody("{}")
                    }
                    return MockResponse().setBody(result.toString())
                }
            }
            f.settings.apiUrl = "$base/api/v1"
            instrumentation.addMonitor(monitor)
            try {
                click("アカウント")
                await("Login must be available") { text("ログインを始める") != null }
                assertNull(text("API URL"))
                click("ログインを始める")
                await("Grant missing") { text(code) != null && text("日本時間") != null }
                assertNull(text("連携を確認"))
                assertEquals(id, f.settings.pendingLogin?.getString("link_id"))
                val prefs = activity.getSharedPreferences("encrypted_credentials", 0)
                assertFalse(prefs.getString("login", "")!!.contains(secret))
                click("キャンセル")
                await("Cancelled grant was retained") { f.settings.pendingLogin == null && text(code) == null }
                click("ログインを始める")
                await("Second grant missing") { text(code) != null }
                click("コードをコピーしてWebを開く")
                await("Approval URL missing") { opened.get() == target }
                instrumentation.runOnMainSync {
                    val clip = activity.getSystemService(ClipboardManager::class.java).primaryClip
                    assertEquals(code, clip?.getItemAt(0)?.text.toString())
                }
                click("読む")
                approved.set(true)
                await("Approval must apply even on a different tab") { f.settings.device()?.deviceId == deviceId }
                assertNull(f.settings.pendingLogin)
                assertTrue(f.settings.cloudConsent)
                assertFalse(f.settings.serverEnabled)
                assertEquals(8, f.store.pending(f.device))
                click("アカウント")
                await("Account should display the user") { text("試用読者") != null }
                await("Web opt-in should be the only next step") { text("Webで記録の設定を開く") != null }
                assertNull(text("Web の許可を再確認して同期"))
                assertNull(text("クラウド読書記録に同意"))
                fun returnFromWeb(enabled: Boolean) {
                    instrumentation.runOnMainSync { instrumentation.callActivityOnPause(activity) }
                    instrumentation.waitForIdleSync()
                    webEnabled.set(enabled)
                    instrumentation.runOnMainSync { instrumentation.callActivityOnResume(activity) }
                    await("Web recording change must take effect on return") {
                        f.settings.controlKnown && f.settings.serverEnabled == enabled
                    }
                }
                click("Webで記録の設定を開く")
                await("Privacy settings not opened") { opened.get() == "$base/app/settings/privacy#recording" }
                returnFromWeb(true)
                await("Local pause after web opt-in") { text("この端末で記録と同期を一時停止") != null }
                returnFromWeb(false)
                await("Web opt-out after a previously enabled session") { text("Webで記録の設定を開く") != null }
            } finally {
                instrumentation.removeMonitor(monitor)
                instrumentation.runOnMainSync { activity.login.cancel() }
            }
        }
    }

    @Test fun deviceNumberAndLocalHistorySwitchFollowAccount() = fixture(appOwned = true) { f, activity ->
        val id = "30000000-0000-4000-8000-111111abcdef"
        assertEquals("111111-abcdef", f.device.copy(deviceId = id).number)
        assertEquals("111111-abcdef", f.device.copy(deviceId = id.uppercase()).number)
        assertEquals("不明", f.device.copy(deviceId = "111111abcdef").number)
        bringForward(activity)
        click("アカウント")
        val number = "端末番号 ${f.device.number}"
        await("Linked device number missing from Account") { text(number)?.isVisibleToUser == true }
        assertTrue(f.device.number.matches(Regex("[a-f0-9]{6}-[a-f0-9]{6}")))
        val label = "端末内の記事履歴を保存"
        await("History setting must be visible after stats load") { text("自動で記録した記事") != null && text(label) != null }
        assertNamedSwitch(label, true)
        click(label)
        assertNamedSwitch(label, false)
        assertFalse(f.settings.localConsent)
        click("ログアウト", accessibility = true)
        // Scrolling while the dialog opens can move its first lines out of view.
        await("The unlink dialog must show the same device number") {
            text("この端末からログアウトしますか？")?.isVisibleToUser == true && text(number)?.isVisibleToUser == true
        }
        click("端末に残してログアウト")
        await("Expected guest after removing the binding") { f.settings.device() == null }
        click("読む")
        click("アカウント")
        show("ログインを始める")
        show(label)
        assertNamedSwitch(label, false)
        assertEquals(8, f.store.pending(f.device))
    }

    @Test fun unlinkCancellationAndFinalConfirmationProtectPreviousLink() = fixture(appOwned = true) { f, activity ->
        val previous = f.device.copy(deviceId = UUID.randomUUID().toString())
        f.add(previous)
        val original = f.rows()
        bringForward(activity)
        click("アカウント")
        await("Account statistics must load before scrolling") { text("自動で記録した記事") != null }
        assertEquals(PendingCounts(8, 1), f.store.pendingCounts(f.device))
        instrumentation.uiAutomation.waitForIdle(400, 5000)
        show("前回までの未送信 1件（再送できません）")
        click("ログアウト", accessibility = true)
        await("The logout dialog must distinguish records from previous logins") {
            text("この端末からログアウトしますか？") != null && text("前回までの未送信 1件") != null
        }
        show("同期するには「キャンセル」")
        assertNull(text("同期してログアウト"))
        click("未送信の記録を削除してログアウト…")
        show("ログイン後にまだ送っていない記録8件を削除")
        show("前回までの未送信の記録は残ります")
        show("端末の記事履歴やエラー情報、同期済みの記録も残ります")
        click("キャンセル")
        assertEquals(f.device, f.settings.device())
        assertEquals(original, f.rows())
        click("ログアウト", accessibility = true)
        click("未送信の記録を削除してログアウト…")
        click("削除してログアウト")
        await("Unlink did not complete") { f.settings.device() == null }
        assertEquals(0, f.store.pending(f.device))
        assertEquals(1, f.store.pending(previous))
        assertEquals(1, f.store.quarantined(f.device.userId))
        assertEquals(3, f.store.pending(f.other))
    }

    @Test fun unlinkWithPreviousLinkOnlyDoesNotRequireDiscard() = fixture { f, _ ->
        val replacement = f.device.copy(deviceId = UUID.randomUUID().toString())
        val original = f.rows()
        f.settings.saveDevice(replacement)
        assertFalse(unlinkIfUnchanged(f.settings, f.store, f.device, keepUnsent = true))
        assertTrue(unlinkIfUnchanged(f.settings, f.store, replacement))
        assertEquals(original, f.rows())
        f.settings.saveDevice(f.device)
        val snapshot = f.store.pendingDiscardSnapshot(f.device.userId, f.device.deviceId)
        f.add()
        assertFalse(unlinkIfUnchanged(f.settings, f.store, f.device, snapshot))
        assertTrue(unlinkIfUnchanged(f.settings, f.store, f.device, keepUnsent = true))
        assertEquals(9, f.store.pending(f.device))
    }

    private fun assertNamedSwitch(label: String, checked: Boolean) {
        instrumentation.uiAutomation.waitForIdle(200, 5000)
        val root = requireNotNull(instrumentation.uiAutomation.rootInActiveWindow)
        assertEquals(instrumentation.targetContext.packageName, root.packageName.toString())
        val nodes = mutableListOf<AccessibilityNodeInfo>()
        fun collect(node: AccessibilityNodeInfo) {
            if (node.isVisibleToUser) nodes.add(node)
            for (i in 0 until node.childCount) node.getChild(i)?.let(::collect)
        }
        collect(root)
        // Compose may expose the visible text on a child of the actionable row.
        val title = nodes.single { it.text?.toString() == label }
        assertFalse("The label must not be announced twice", nodes.any { it.contentDescription?.toString() == label })
        val row = generateSequence(title) { it.parent }.first { it.isClickable }
        // Preferences are written before Compose publishes the next accessibility frame.
        val control = AccessibilityNodeInfoCompat.wrap(row)
        val state = if (checked) "オン" else "オフ"
        await("Switch and announcement must both change to $state for $label") {
            row.refresh() && control.isChecked == checked && control.stateDescription?.toString() == state
        }
        assertTrue("Expected one enabled, checkable switch for $label", row.isEnabled && row.isCheckable)
        val area = Rect().also(row::getBoundsInScreen)
        val controls = nodes.filter { node ->
            (node.isClickable || node.isCheckable) && area.contains(Rect().also(node::getBoundsInScreen))
        }
        assertEquals("No additional touch or accessibility target inside $label", listOf(row), controls)
    }

    @Test fun singlePauseSwitchPreservesOldOptOutAndRespectsWebSetting() = fixture { f, activity ->
        f.settings.serverEnabled = false
        account(f, activity)
        val label = "この端末で記録と同期を一時停止"
        val context = instrumentation.targetContext.createDeviceProtectedStorageContext()
        show(label)
        assertNull(text("クラウド読書記録に同意"))
        assertNamedSwitch(label, true)
        assertFalse(Settings(context).cloudConsent)
        for (stopped in listOf(false, true, false)) {
            click(label)
            await("One tap must persist the pause") { Settings(context).cloudConsent == !stopped }
            assertNamedSwitch(label, stopped)
            assertTrue(f.settings.localConsent)
            assertEquals(stopped, f.settings.paused)
            assertFalse(f.settings.serverEnabled)
        }
        show("Webで記録の設定を開く")
        assertNull(text("同期を再試行"))
        f.settings.serverEnabled = true
        f.settings.status = "前回の同期完了"
        await("A later Web opt-in must restore retry") { text("同期を再試行") != null }
        assertNull(text("Webで記録の設定を開く"))
        assertEquals(8, f.store.pending(f.device))
    }

    @Test fun legacyPauseAllowsStoppingUploadsWithoutResumingRecording() = fixture { f, activity ->
        f.settings.cloudConsent = true
        f.settings.paused = true
        account(f, activity)
        val label = "この端末で記録と同期を一時停止"
        show(label)
        assertNamedSwitch(label, false)
        show("新しい記録を再開")
        click(label)
        assertNamedSwitch(label, true)
        assertFalse(f.settings.cloudConsent)
        assertTrue(f.settings.paused)
        show("未送信の記録とエラー情報を削除")
        assertEquals(8, f.store.pending(f.device))
    }

    @Test fun previousOnlyHasDiscardGuidanceButNoRetry() = fixture(quarantine = false) { f, activity ->
        val old = f.device.copy(deviceId = UUID.randomUUID().toString())
        f.add(old)
        f.rows().keys.forEach(f.store::ack)
        f.settings.cloudConsent = true
        f.settings.status = "前回の同期完了"
        account(f, activity)
        show("前回までの未送信 1件（再送できません）")
        show("未送信の記録を削除するには")
        assertNull(text("今回ログインしてからの記録も削除の対象"))
        assertNull(text("同期を再試行"))
        assertNull(instrumentation.uiAutomation.rootInActiveWindow?.let { root ->
            find(root) { it.text?.toString() == "未送信の記録とエラー情報を削除" }
        })
        assertEquals(1, f.store.pending(old))
    }

    @Test fun actualAccountShowsCurrentUnsentBeforePreviousSuccessAndUpdatesAfterAck()=fixture(quarantine=false) { f,activity ->
        f.settings.cloudConsent=true;f.settings.status="前回の同期完了"
        account(f,activity)
        show("次の同期を待っています")
        assertNotNull(text("未送信 8件・エラー情報 0件"));show("前回の同期後に追加された記録です")
        f.rows().keys.forEach(f.store::ack)
        await("ACK must restore the empty-queue success display") { text("前回の同期完了")!=null }
        assertNull(text("未送信 8件"));assertNull(text("前回の同期後に追加された記録です"))
    }
    @Test fun actualAppDestructionWithQueuedSyncNotificationsKeepsItsOwnedDatabaseLifecycleSafe() {
        repeat(3) { fixture(quarantine=false,appOwned=true) { f,activity ->
            bringForward(activity)
            await("Actual app must be foreground") { instrumentation.uiAutomation.rootInActiveWindow?.packageName?.toString()==instrumentation.targetContext.packageName }
            click("アカウント")
            show("未送信 8件・エラー情報 0件")
            val original=f.rows()
            repeat(5) { SyncUiUpdates.changed() }
            instrumentation.runOnMainSync { activity.finish() }
            repeat(5) { SyncUiUpdates.changed() }
            await("Actual app destruction timed out") { var destroyed=false;instrumentation.runOnMainSync { destroyed=activity.isDestroyed };destroyed }
            instrumentation.waitForIdleSync();SyncUiUpdates.changed();Thread.sleep(150)
            assertEquals(original,f.rows())
            assertFalse("Synthetic cloud consent remains OFF",f.settings.cloudConsent)
        } }
    }
}
