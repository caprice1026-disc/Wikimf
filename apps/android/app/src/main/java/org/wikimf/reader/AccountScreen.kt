package org.wikimf.reader

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.PersistableBundle
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject

@Composable
private fun Preference(label: String, checked: Boolean, update: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .semantics { stateDescription = if (checked) "オン" else "オフ" }
            .toggleable(value = checked, role = Role.Switch, onValueChange = update),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(label, Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = null)
    }
}

@Composable
private fun AccountStats(value: JSONObject) {
    val library = value.getJSONObject("library")
    val activity = value.getJSONObject("activity")
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
            val completed = library.getJSONObject("state_counts").getLong("completed")
            val minutes = activity.getLong("active_ms") / 60_000
            Text("自動で記録した記事 ${library.getLong("qualified_article_count")}件　読了 ${completed}件",
                style = MaterialTheme.typography.bodyMedium)
            Text("読書時間 ${minutes}分　読んだ文字数 約${activity.getLong("estimated_unique_read_chars")}字",
                style = MaterialTheme.typography.bodySmall)
        }
    }
}

private fun copyCode(context: Context, code: String) {
    val clip = ClipData.newPlainText("確認コード", code)
    if (Build.VERSION.SDK_INT >= 33) {
        clip.description.extras = PersistableBundle().apply {
            putBoolean(android.content.ClipDescription.EXTRA_IS_SENSITIVE, true)
        }
    }
    context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
}

@Composable
private fun LoginPanel(context: Context, settings: Settings, login: DeviceLogin, openBrowser: (String) -> Unit) {
    val code = login.code
    if (code == null) {
        var address by remember { mutableStateOf(settings.apiUrl) }
        if (BuildConfig.ALLOW_LAN_HTTP) {
            OutlinedTextField(address, { address = it }, enabled = !login.starting,
                label = { Text("LAN検証用の接続先（/api/v1）") },
                singleLine = true, modifier = Modifier.fillMaxWidth())
            Text("PCで発行したトークンを使ってWebでログインしてください。")
        } else {
            Text("ログインしなくても記事を検索して読めます。")
        }
        Button(enabled = !login.starting, onClick = { login.start(address) },
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp).heightIn(min = 48.dp)) {
            Text(if (login.starting) "確認コードを発行中…" else "ログインを始める")
        }
        Text("クラウド記録がオンなら、承認後に読んだ記事や読書時間、本文を読んだ割合を同期します。",
            style = MaterialTheme.typography.bodySmall)
    } else {
        var copied by remember(code) { mutableStateOf(false) }
        var expired by remember(code) { mutableStateOf(false) }
        LaunchedEffect(code) {
            delay(code.expiresAt.toEpochMilli() - System.currentTimeMillis())
            expired = true
        }
        if (expired) {
            Text("承認結果を確認しています…")
            return
        }
        LaunchedEffect(copied) { if (copied) { delay(2500); copied = false } }
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("確認コード", style = MaterialTheme.typography.titleMedium)
                SelectionContainer { Text(code.code, style = MaterialTheme.typography.headlineMedium) }
                Text("${code.deadline}まで（日本時間）", style = MaterialTheme.typography.bodyMedium)
                Text("Webでログインし、コードを貼り付けてこの端末を承認してください。")
                Button(onClick = {
                    copyCode(context, code.code)
                    openBrowser(code.url)
                }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                    Text("コードをコピーしてWebを開く")
                }
                Text("承認すると自動でログインします。", style = MaterialTheme.typography.bodyMedium)
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    TextButton(onClick = { copyCode(context, code.code); copied = true }) {
                        Text(if (copied) "コピーしました" else "コードだけコピー")
                    }
                    TextButton(onClick = login::cancel) { Text("キャンセル") }
                }
            }
        }
    }
    login.message?.let { Text(it, color = MaterialTheme.colorScheme.error) }
}

@Composable
private fun SyncSummary(
    saved: String, consent: Boolean, enabled: Boolean, controlKnown: Boolean,
    counts: PendingCounts, quarantined: Int, retry: () -> Unit
) {
    val blocked = syncBlockReason(consent, enabled)
    val status = syncStatusMessage(saved, counts.current, quarantined, consent, enabled)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val checking = consent && !controlKnown
        if (checking) {
            Text(if (saved == "同期中") "Webの記録設定を確認しています…" else "Webの記録設定を確認できませんでした。接続後に再試行します。")
        } else if (enabled || !consent || saved == CHECK_LINK) {
            Text(status)
        }
        if (counts.current > 0 || quarantined > 0)
            Text("未送信 ${counts.current}件・エラー情報 ${quarantined}件")
        if (quarantined > 0) {
            Text("送信できなかった記録はエラー情報だけが残ります。再送はできません。", style = MaterialTheme.typography.bodySmall)
        }
        previousSyncNote(saved, counts.current)?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        if (blocked == null && counts.current > 0) {
            TextButton(onClick = retry) { Text("同期を再試行") }
        }
        counts.previousNote?.let { note ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp)) {
                    Text(note, style = MaterialTheme.typography.titleSmall)
                    if (counts.current > 0) {
                        Text("今回ログインしてからの記録も削除の対象です。必要な記録は先に同期してください。",
                            style = MaterialTheme.typography.bodySmall)
                    }
                    if (blocked == null) Text("未送信の記録を削除するには、この端末で記録と同期を一時停止してください。",
                        style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

@Composable
internal fun AccountScreen(
    context: Context, settings: Settings, store: LocalStore, device: LinkedDevice?, login: DeviceLogin,
    openBrowser: (String) -> Unit, changed: () -> Unit, logout: () -> Unit
) {
    val historyOwner = device?.userId ?: "guest"
    var localConsent by remember(historyOwner) { mutableStateOf(settings.savesHistory(historyOwner)) }
    var stats by remember(device?.deviceId) { mutableStateOf<JSONObject?>(null) }
    var clearHistory by remember(device?.deviceId) { mutableStateOf(false) }
    var pendingDiscard by remember(device?.deviceId) { mutableStateOf<PendingDiscardConfirmation?>(null) }
    var discardChanged by remember(device?.deviceId) { mutableStateOf(false) }
    val revision by SyncUiUpdates.changes.collectAsState()
    val counts = remember(revision, device?.deviceId) { device?.let(store::pendingCounts) ?: PendingCounts(0, 0) }
    val quarantined = remember(revision, device?.userId) { device?.let { store.quarantined(it.userId) } ?: 0 }
    val serverEnabled = settings.serverEnabled
    val cloudConsent = settings.cloudConsent
    val savedStatus = settings.status
    val dashboard = settings.dashboardOrigin
    val webOff = settings.controlKnown && !serverEnabled && savedStatus != CHECK_LINK
    val hasHistory = remember(historyOwner, clearHistory) { store.hasHistory(historyOwner) }
    LaunchedEffect(device?.deviceId) {
        if (device != null) {
            stats = runCatching { Api(settings).request("/me/stats", device = device) }.onFailure {
                if (it is CancellationException) throw it
                if (it is ApiFailure && it.code == 401 && it.errorCode == "invalid_device_token") SyncEngine.schedule(context)
            }.getOrNull()
        }
    }

    Surface(Modifier.fillMaxSize()) {
        LazyColumn(
            state = key(device?.deviceId) { androidx.compose.foundation.lazy.rememberLazyListState() },
            contentPadding = PaddingValues(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item { Text("アカウント", style = MaterialTheme.typography.headlineMedium) }
            if (device == null) {
                item {
                    if (savedStatus == RELINK_REQUIRED) Text(RELINK_REQUIRED, color = MaterialTheme.colorScheme.error)
                    LoginPanel(context, settings, login, openBrowser)
                }
                if (login.code != null || login.starting) return@LazyColumn
            } else {
                item {
                    Text(device.displayName, style = MaterialTheme.typography.titleLarge)
                    Text("ログイン中　端末番号 ${device.number}", style = MaterialTheme.typography.bodySmall)
                }
                stats?.let { value -> item { AccountStats(value) } }
            }
            item { HorizontalDivider() }
            item {
                Preference("端末内の記事履歴を保存", localConsent) {
                    settings.setHistoryConsent(historyOwner, it)
                    localConsent = settings.savesHistory(historyOwner)
                    changed()
                }
                if (settings.needsHistoryChoice(historyOwner)) {
                    Text("履歴の保存は初期設定でオフです。これまでの履歴は残っています。")
                }
                Text(if (device == null) "ゲストで開いた記事の履歴をこの端末だけに保存します。検索語は保存しません。"
                    else "このアカウントで開いた記事の履歴を端末に保存します。検索語は保存しません。",
                    style = MaterialTheme.typography.bodySmall)
                if (hasHistory) TextButton(onClick = { clearHistory = true }) { Text("端末内の記事履歴をすべて消去") }
            }
            if (device != null) {
                item { HorizontalDivider() }
                item {
                    Text("クラウドの読書記録", style = MaterialTheme.typography.titleMedium)
                    if (webOff) {
                        Text("Webでクラウド記録がオフになっています。")
                        if (dashboard != null) Button(onClick = { openBrowser(DashboardUrls.privacy(dashboard)) },
                            modifier = Modifier.padding(top = 8.dp).heightIn(min = 48.dp)) {
                            Text("Webで記録の設定を開く")
                        }
                    }
                }
                if (!webOff || !cloudConsent || counts.current > 0) item {
                    Preference("この端末で記録と同期を一時停止", settings.recordingStopped) { stop ->
                        settings.pauseRecording(device, stop)
                        if (!stop) SyncEngine.schedule(context)
                        changed()
                    }
                    Text(when {
                        settings.paused && cloudConsent -> "新しい記録は停止中です。未送信の記録は引き続き同期します。"
                        !cloudConsent -> "再開すると、Webの設定に従って未送信の記録も同期します。"
                        else -> "一時停止しても、端末の履歴設定は変わりません。"
                    }, style = MaterialTheme.typography.bodySmall)
                    if (settings.paused && cloudConsent) {
                        TextButton(onClick = {
                            settings.pauseRecording(device, false)
                            changed()
                        }) { Text("新しい記録を再開") }
                    }
                }
                if (!webOff || !cloudConsent || counts.current + counts.previous + quarantined > 0) item {
                    SyncSummary(savedStatus, cloudConsent, serverEnabled, settings.controlKnown, counts, quarantined) {
                        SyncEngine.schedule(context)
                        changed()
                    }
                }
                if (discardChanged) item {
                    Text("記録や設定が変わりました。内容を確認してからもう一度お試しください。",
                        color = MaterialTheme.colorScheme.error)
                }
                if ((!cloudConsent || webOff) && counts.current + counts.previous + quarantined > 0) item {
                    TextButton(onClick = {
                        discardChanged = false
                        pendingDiscard = PendingDiscardConfirmation(
                            device.deviceId, store.pendingDiscardSnapshot(device.userId), counts.previous
                        )
                    }) { Text("未送信の記録とエラー情報を削除", color = MaterialTheme.colorScheme.error) }
                }
                if (dashboard != null) item {
                    if (!webOff) TextButton(onClick = { openBrowser(DashboardUrls.privacy(dashboard)) }) {
                        Text("記録と公開範囲の設定を開く")
                    }
                    OutlinedButton(onClick = { openBrowser(DashboardUrls.overview(dashboard)) }) {
                        Text("ダッシュボードを開く")
                    }
                }
                item { TextButton(onClick = logout) { Text("ログアウト") } }
            }
            item {
                HorizontalDivider()
                TextButton(onClick = { openBrowser("https://yurufuwasystem.dev/") }) {
                    Text("ゆるふわシステムの公式サイトを開く")
                }
            }
        }
    }
    if (clearHistory) {
        ClearHistoryDialog(guest = device == null, onCancel = { clearHistory = false }, onConfirm = {
            if (clearHistory) settings.recordingLocked {
                clearHistory = false
                if (settings.device() == device) store.clearHistory(device?.userId ?: "guest")
            }
            changed()
        })
    }
    pendingDiscard?.let { confirmation ->
        PendingDiscardDialog(confirmation, device?.displayName.orEmpty(), onConfirm = {
            if (pendingDiscard === confirmation) {
                pendingDiscard = null
                discardChanged = !confirmPendingDiscard(settings, store, confirmation)
                changed()
            }
        }, onCancel = { pendingDiscard = null })
    }
}
