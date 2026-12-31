package org.wikimf.reader

import android.content.Intent
import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo
import androidx.activity.compose.setContent
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.rememberCoroutineScope
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.test.platform.app.InstrumentationRegistry
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger

/** Opt-in real Account UI with isolated DP data and a loopback stats response only. */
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
        instrumentation.uiAutomation.takeScreenshot()?.let { bitmap ->
            java.io.File(instrumentation.targetContext.cacheDir,"pending-record-failure.png").outputStream().use {
                bitmap.compress(android.graphics.Bitmap.CompressFormat.PNG,100,it)
            }
            bitmap.recycle()
        }
        error("$message; last fixture click: $lastClick")
    }
    private fun show(label:String):AccessibilityNodeInfo {
        repeat(15) {
            text(label)?.let { return it }
            instrumentation.uiAutomation.rootInActiveWindow?.let { root ->
                find(root) { it.isScrollable }?.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
            }
            Thread.sleep(150)
        }
        error("Account text did not appear: $label")
    }
    private fun click(label:String):AccessibilityNodeInfo {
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
            assertTrue(store.enqueue(device,JSONObject().put("event_id",id).put("synthetic_progress",123),null))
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
            repeat(10) { server.enqueue(MockResponse().setHeader("Content-Type","application/json").setBody(body)) }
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
    private fun account(f:Fixture,activity:MainActivity) {
        instrumentation.runOnMainSync { activity.setContent { MaterialTheme(colorScheme = ReaderColors) {
            AccountScreen(instrumentation.targetContext.createDeviceProtectedStorageContext(),f.settings,f.store,f.device,rememberCoroutineScope(),openBrowser={},changed={},logout={})
        } } }
        bringForward(activity)
        await("Dedicated Account Activity must be foreground") {
            instrumentation.uiAutomation.rootInActiveWindow?.packageName?.toString()==instrumentation.targetContext.packageName
        }
        // The loopback stats response inserts content above the actions.
        // Wait for it before reading coordinates, rather than tapping an old layout.
        await("The fixture stats response must be visible") { text("自動判定のある記事数")!=null }
        instrumentation.uiAutomation.waitForIdle(200,5000)
        instrumentation.waitForIdleSync()
    }
    @Test fun emptyPendingRecordsShowNoTargetAndReactToNewRowsAndAck()=fixture(quarantine=false) { f,activity ->
        f.rows().keys.forEach(f.store::ack)
        account(f,activity)
        show("破棄する未送信記録・隔離診断はありません")
        assertNull(text("全連携分の未送信記録を破棄"))
        val id=f.add()
        show("全連携分の未送信記録を破棄")
        assertNull(text("破棄する未送信記録・隔離診断はありません"))
        click("全連携分の未送信記録を破棄")
        await("New row must open its confirmation") { text("未送信記録を破棄しますか？")!=null && text("未送信 1件・隔離 0件")!=null }
        click("キャンセル");assertEquals(setOf(id),f.rows().keys)
        f.store.ack(id)
        show("破棄する未送信記録・隔離診断はありません")
        assertNull(text("全連携分の未送信記録を破棄"))
        // Diagnostic-only data is still a valid discard target.
        val diagnostic=f.add();f.store.quarantine(diagnostic,"schema_invalid")
        show("全連携分の未送信記録を破棄");click("全連携分の未送信記録を破棄")
        await("Diagnostic-only confirmation must be explicit") { text("未送信記録を破棄しますか？")!=null && text("未送信 0件・隔離 1件")!=null }
        click("キャンセル");assertEquals(1,f.store.quarantined(f.device.userId))
    }
    @Test fun actualAccountRequiresConfirmationCancelPreservesPayloadAndDoubleConfirmKeepsOtherData()=fixture { f,activity ->
        account(f,activity);val original=f.rows();val otherRows=f.store.rows(f.other).associate { it.id to it.payload }
        click("全連携分の未送信記録を破棄")
        await("Confirmation dialog missing") { text("未送信記録を破棄しますか？")!=null }
        assertNotNull(text("Confirmation fixture"));assertNotNull(text("未送信 8件・隔離 1件"));assertNotNull(text("元に戻せません"))
        assertEquals(original,f.rows());click("キャンセル")
        await("Cancel must close the dialog") { text("未送信記録を破棄しますか？")==null }
        assertEquals(original,f.rows());assertEquals(1,f.store.quarantined(f.device.userId))
        click("全連携分の未送信記録を破棄")
        val confirm=click("全連携分を破棄する");confirm.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        await("Confirmed records did not drain") { f.store.count(f.device.userId)==0 }
        assertEquals(0,f.store.quarantined(f.device.userId))
        assertEquals(otherRows,f.store.rows(f.other).associate { it.id to it.payload });assertEquals(1,f.store.quarantined(f.other.userId))
        assertTrue(f.store.history(f.device.userId,"recent","enwiki").any { it.title=="Retained fixture history" })
    }
    @Test fun sameCountWithDifferentEventIdsRequiresANewConfirmation()=fixture { f,activity ->
        account(f,activity);click("全連携分の未送信記録を破棄")
        await("Initial confirmation snapshot must be visible") { text("未送信記録を破棄しますか？")!=null && text("未送信 8件・隔離 1件")!=null }
        f.store.ack(f.rows().keys.first());f.add();val replacement=f.rows()
        assertEquals(8,replacement.size);click("全連携分を破棄する")
        assertEquals(replacement,f.rows());assertEquals(1,f.store.quarantined(f.device.userId))
        show("状態が変わりました")
    }
    @Test fun newlyQueuedEventRequiresANewConfirmation()=fixture { f,activity ->
        account(f,activity);click("全連携分の未送信記録を破棄")
        await("Initial confirmation snapshot must be visible") { text("未送信記録を破棄しますか？")!=null && text("未送信 8件・隔離 1件")!=null }
        f.add();val changed=f.rows();click("全連携分を破棄する")
        assertEquals(9,changed.size);assertEquals(changed,f.rows())
        show("状態が変わりました")
    }
    @Test fun permissionOrBindingChangesAndDelayedConfirmCannotEraseNewRows()=fixture { f,_ ->
        val original=f.rows()
        var confirmation=PendingDiscardConfirmation(f.device.deviceId,f.store.pendingDiscardSnapshot(f.device.userId))
        f.settings.cloudConsent=true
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
            show("現在の利用者")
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
            show("入力中の語を Wikipedia に送ります")
            show("入力語を端末に保存しません")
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

    @Test fun deviceNumberAndLocalHistorySwitchFollowAccount() = fixture(appOwned = true) { f, activity ->
        val id = "30000000-0000-4000-8000-111111abcdef"
        assertEquals("111111-abcdef", f.device.copy(deviceId = id).number)
        assertEquals("111111-abcdef", f.device.copy(deviceId = id.uppercase()).number)
        assertEquals("不明", f.device.copy(deviceId = "111111abcdef").number)
        bringForward(activity)
        click("Account")
        val number = "端末番号 ${f.device.number}"
        await("Linked device number missing from Account") { text(number)?.isVisibleToUser == true }
        assertTrue(f.device.number.matches(Regex("[a-f0-9]{6}-[a-f0-9]{6}")))
        val label = "端末内の記事履歴を保存"
        assertNamedSwitch(label, true)
        click(label)
        assertNamedSwitch(label, false)
        assertFalse(f.settings.localConsent)
        click("ログアウト / 端末連携解除")
        // Scrolling while the dialog opens can move its first lines out of view.
        await("The unlink dialog must show the same device number") {
            text("端末連携を解除")?.isVisibleToUser == true && text(number)?.isVisibleToUser == true
        }
        click("未送信を端末に残して解除")
        await("Expected guest after removing the binding") { f.settings.device() == null }
        click("Reader")
        click("Account")
        show("未連携・ゲスト")
        assertNamedSwitch(label, false)
        assertEquals(8, f.store.pending(f.device))
    }

    @Test fun unlinkCancellationAndFinalConfirmationProtectPreviousLink() = fixture(appOwned = true) { f, activity ->
        val previous = f.device.copy(deviceId = UUID.randomUUID().toString())
        f.add(previous)
        val original = f.rows()
        bringForward(activity)
        click("Account")
        show("以前の連携の未送信 1件")
        click("ログアウト / 端末連携解除")
        show("同期するには一度キャンセル")
        assertNull(text("同期して解除"))
        click("現在の未送信を破棄して解除…")
        show("現在の連携の未送信 8件を破棄")
        show("以前の連携分、端末内の記事履歴、隔離診断、同期済みの記録は残ります")
        click("キャンセル")
        assertEquals(f.device, f.settings.device())
        assertEquals(original, f.rows())
        click("ログアウト / 端末連携解除")
        click("現在の未送信を破棄して解除…")
        click("破棄して解除する")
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

    @Test fun switchesExposeOneNamedControlAndRespectServerAndLocalPermission() = fixture { f, activity ->
        f.settings.serverEnabled = false
        account(f, activity)
        val consent = "クラウド読書記録に同意"
        val context = instrumentation.targetContext.createDeviceProtectedStorageContext()
        val changes = AtomicInteger()
        val unsubscribe = f.settings.observeControl { changes.incrementAndGet() }
        try {
            show(consent)
            assertNamedSwitch(consent, false)
            assertFalse(Settings(context).cloudConsent)
            for ((index, expected) in listOf(true, false, true).withIndex()) {
                click(consent)
                await("One tap must persist the new consent") { Settings(context).cloudConsent == expected }
                assertNamedSwitch(consent, expected)
                assertEquals("Only one setting change per tap", index + 1, changes.get())
                assertTrue(f.settings.localConsent)
                assertFalse(f.settings.paused)
                assertFalse(f.settings.serverEnabled)
            }
        } finally {
            unsubscribe()
        }
        show("Web の許可を再確認して同期")
        assertNull(text("同期を再試行"))
        f.settings.serverEnabled = true
        f.settings.status = "前回の同期完了"
        await("A later Web opt-in must restore retry") { text("同期を再試行") != null }
        assertNull(text("Web の許可を再確認して同期"))
        assertEquals(8, f.store.pending(f.device))
    }

    @Test fun previousOnlyHasDiscardGuidanceButNoRetry() = fixture(quarantine = false) { f, activity ->
        val old = f.device.copy(deviceId = UUID.randomUUID().toString())
        f.add(old)
        f.rows().keys.forEach(f.store::ack)
        f.settings.cloudConsent = true
        f.settings.status = "前回の同期完了"
        account(f, activity)
        show("以前の連携の未送信 1件（送信不可）")
        show("下に「全連携分の未送信記録を破棄」が表示されます")
        assertNull(text("現在の未送信も破棄の対象"))
        assertNull(text("同期を再試行"))
        assertNull(instrumentation.uiAutomation.rootInActiveWindow?.let { root ->
            find(root) { it.text?.toString() == "全連携分の未送信記録を破棄" }
        })
        assertEquals(1, f.store.pending(old))
    }

    @Test fun actualAccountShowsCurrentUnsentBeforePreviousSuccessAndUpdatesAfterAck()=fixture(quarantine=false) { f,activity ->
        f.settings.cloudConsent=true;f.settings.status="前回の同期完了"
        account(f,activity)
        show("同期状態: 未送信の記録があります（同期待ち）")
        assertNotNull(text("未送信 8件・隔離 0件"));show("現在の未送信記録はまだ同期されていません")
        f.rows().keys.forEach(f.store::ack)
        await("ACK must restore the empty-queue success display") { text("同期状態: 前回の同期完了")!=null }
        assertNotNull(text("未送信 0件・隔離 0件"));assertNull(text("現在の未送信記録はまだ同期されていません"))
    }
    @Test fun actualAppDestructionWithQueuedSyncNotificationsKeepsItsOwnedDatabaseLifecycleSafe() {
        repeat(3) { fixture(quarantine=false,appOwned=true) { f,activity ->
            bringForward(activity)
            await("Actual app must be foreground") { instrumentation.uiAutomation.rootInActiveWindow?.packageName?.toString()==instrumentation.targetContext.packageName }
            click("Account")
            show("未送信 8件・隔離 0件")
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
