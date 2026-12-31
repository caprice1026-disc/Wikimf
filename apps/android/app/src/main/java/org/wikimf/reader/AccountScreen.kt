package org.wikimf.reader

import android.content.Context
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
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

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
            Text("自動判定のある記事数 ${library.getLong("qualified_article_count")}　読了記事数 $completed",
                style = MaterialTheme.typography.bodyMedium)
            Text("アクティブ時間 ${minutes}分　推定読書文字数 ${activity.getLong("estimated_unique_read_chars")}",
                style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun ConnectionSettings(apiUrl: String, busy: Boolean, update: (String) -> Unit) {
    val lan = BuildConfig.ALLOW_LAN_HTTP
    var expanded by remember { mutableStateOf(lan || apiUrl != BuildConfig.DEFAULT_API_URL) }
    if (!lan) {
        TextButton(enabled = !busy, onClick = { expanded = !expanded }) {
            Text(if (expanded) "接続先を閉じる" else "詳細設定・接続先")
        }
    }
    if (expanded) {
        OutlinedTextField(
            apiUrl, update, enabled = !busy,
            label = { Text(if (lan) "wikimf API URL (LAN HTTP /api/v1)" else "wikimf API URL (HTTPS /api/v1)") },
            singleLine = true, modifier = Modifier.fillMaxWidth()
        )
    }
}

@Composable
private fun PairingSteps(grant: JSONObject, busy: Boolean, open: () -> Unit, confirm: () -> Unit) {
    val expires = remember(grant) {
        val time = Instant.parse(grant.getString("expires_at")).atZone(ZoneId.systemDefault())
        time.format(DateTimeFormatter.ofPattern("HH:mm"))
    }
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("確認コード　$expires まで")
            SelectionContainer { Text(grant.getString("user_code"), style = MaterialTheme.typography.headlineMedium) }
            Text("Web でこの8文字を入力して承認し、ここに戻って「連携を確認」を押してください。")
            Button(enabled = !busy, onClick = open) { Text("Webでログイン・承認") }
            OutlinedButton(enabled = !busy, onClick = confirm) { Text("連携を確認") }
        }
    }
}

@Composable
private fun SyncSummary(
    saved: String, consent: Boolean, enabled: Boolean,
    counts: PendingCounts, quarantined: Int, retry: () -> Unit
) {
    val blocked = syncBlockReason(consent, enabled)
    val status = syncStatusMessage(saved, counts.current, quarantined, consent, enabled)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("同期状態: $status")
        Text("現在の連携の未送信 ${counts.current}件・隔離 ${quarantined}件")
        if (quarantined > 0) {
            Text("隔離は送信できなかった記録の診断です。再送はしません。", style = MaterialTheme.typography.bodySmall)
        }
        previousSyncNote(saved, counts.current)?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        blocked?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        // A cached server stop must never prevent checking for a later Web opt-in.
        if (consent && !enabled) {
            TextButton(onClick = retry) { Text("Web の許可を再確認して同期") }
        } else if (blocked == null && counts.current > 0) {
            TextButton(onClick = retry) { Text("同期を再試行") }
        }
        counts.previousNote?.let { note ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(12.dp)) {
                    Text(note, style = MaterialTheme.typography.titleSmall)
                    if (counts.current > 0) {
                        Text("現在の未送信も破棄の対象です。必要な分は先に同期し、残り0件を確認してください。",
                            style = MaterialTheme.typography.bodySmall)
                    }
                    Text("「クラウド読書記録に同意」をオフにすると、下に「全連携分の未送信記録を破棄」が表示されます。",
                        style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

private suspend fun exchange(settings: Settings, grant: JSONObject) {
    val result = Api(settings).request(
        "/device-links/${grant.getString("link_id")}/exchange",
        JSONObject().put("device_secret", grant.getString("device_secret")), null
    )
    settings.saveDevice(
        LinkedDevice(
            result.getString("user_id"), result.getString("device_id"),
            result.getString("token"), result.getString("display_name")
        )
    )
    settings.epoch = result.getInt("recording_epoch")
}

@Composable
internal fun AccountScreen(
    context: Context, settings: Settings, store: LocalStore, device: LinkedDevice?, scope: CoroutineScope,
    openBrowser: (String) -> Unit, changed: () -> Unit, logout: () -> Unit
) {
    val historyOwner = device?.userId ?: "guest"
    var localConsent by remember(historyOwner) { mutableStateOf(settings.savesHistory(historyOwner)) }
    var cloudConsent by remember(device?.deviceId) { mutableStateOf(settings.cloudConsent) }
    var paused by remember { mutableStateOf(settings.paused) }
    var apiUrl by remember { mutableStateOf(settings.apiUrl) }
    var pairing by remember { mutableStateOf<JSONObject?>(null) }
    var pairingStatus by remember { mutableStateOf<String?>(null) }
    var stats by remember(device?.deviceId) { mutableStateOf<JSONObject?>(null) }
    var busy by remember { mutableStateOf(false) }
    var clearHistory by remember(device?.deviceId) { mutableStateOf(false) }
    var pendingDiscard by remember(device?.deviceId) { mutableStateOf<PendingDiscardConfirmation?>(null) }
    var discardChanged by remember(device?.deviceId) { mutableStateOf(false) }
    val revision by SyncUiUpdates.changes.collectAsState()
    val counts = remember(revision, device?.deviceId) { device?.let(store::pendingCounts) ?: PendingCounts(0, 0) }
    val quarantined = remember(revision, device?.userId) { device?.let { store.quarantined(it.userId) } ?: 0 }
    val serverEnabled = settings.serverEnabled
    val savedStatus = settings.status
    LaunchedEffect(device?.deviceId) {
        if (device != null) {
            stats = runCatching { Api(settings).request("/me/stats") }.onFailure {
                if (it is CancellationException) throw it
                if (it is ApiFailure && it.code == 401 && it.errorCode == "invalid_device_token") SyncEngine.schedule(context)
            }.getOrNull()
        } else pairingStatus = null
    }

    fun perform(block: suspend () -> Unit) {
        if (busy) return
        busy = true
        pairingStatus = null
        scope.launch {
            try {
                block()
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                pairingStatus = when ((failure as? ApiFailure)?.errorCode) {
                    "authorization_pending" -> "Web で承認してから、もう一度確認してください。"
                    "slow_down" -> "数秒待ってから、もう一度「連携を確認」を押してください。"
                    "device_link_expired" -> {
                        pairing = null
                        "確認コードの期限が切れました。もう一度、端末連携を始めてください。"
                    }
                    else -> "通信または認証に失敗しました。接続先を確認してください。"
                }
            } finally {
                busy = false
                changed()
            }
        }
    }
    fun startPairing() {
        if (!Api.validBase(apiUrl)) {
            pairingStatus = if (BuildConfig.ALLOW_LAN_HTTP) "プライベートIPv4のLAN API URLを指定してください" else "HTTPSのAPI URLを指定してください"
            return
        }
        perform {
            settings.apiUrl = apiUrl
            val api = Api(settings)
            api.refreshDashboardOrigin()
            val body = JSONObject().put("source", "android_reader").put("display_name", "Android Reader")
            pairing = api.request("/device-links", body, null)
        }
    }
    fun openApproval(grant: JSONObject) {
        val target = settings.dashboardOrigin?.let {
            DashboardUrls.pairing(
                settings.apiUrl, it, grant.getString("verification_url"), grant.getString("link_id"),
                BuildConfig.DEBUG, BuildConfig.ALLOW_LAN_HTTP
            )
        }
        if (target != null) openBrowser(target) else pairingStatus = "安全な管理画面の連携URLを確認できません"
    }

    Surface(Modifier.fillMaxSize()) {
        LazyColumn(
            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item { Text("Account", style = MaterialTheme.typography.headlineMedium) }
            item {
                val identity = device?.displayName ?: if (savedStatus == RELINK_REQUIRED) RELINK_REQUIRED else "未連携・ゲスト"
                Text(identity, style = MaterialTheme.typography.titleMedium)
                if (device != null) Text("端末番号 ${device.number}", style = MaterialTheme.typography.bodySmall)
            }
            if (device == null) {
                item {
                    val guide = if (BuildConfig.ALLOW_LAN_HTTP)
                        "PC で発行したトークンで LAN の Web にログインし、この端末の確認コードを承認してください。"
                    else "ゲストのまま記事を読み、検索や端末内の履歴保存ができます。連携しただけではクラウドへの記録は始まりません。"
                    Text(guide)
                }
                item {
                    val grant = pairing
                    if (grant == null) {
                        ConnectionSettings(apiUrl, busy) { apiUrl = it }
                        Button(enabled = !busy, onClick = ::startPairing, modifier = Modifier.fillMaxWidth()) {
                            Text(if (BuildConfig.ALLOW_LAN_HTTP) "LAN 検証ユーザーで端末連携" else "Google / GitHubで端末連携")
                        }
                    } else {
                        PairingSteps(grant, busy, open = { openApproval(grant) }, confirm = {
                            perform {
                                exchange(settings, grant)
                                SyncEngine.schedule(context)
                                pairing = null
                                pairingStatus = "連携しました。$WEB_RECORDING_STEPS 次に、この端末でも「クラウド読書記録に同意」をオンにしてください。"
                            }
                        })
                        TextButton(enabled = !busy, onClick = ::startPairing) { Text("新しいコードを発行") }
                    }
                }
            }
            if (busy) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
            pairingStatus?.let { message -> item { Text(message) } }
            stats?.let { value -> item { AccountStats(value) } }
            item { HorizontalDivider() }
            item {
                Text(if (device == null) "この端末の履歴（ゲストのみ）" else "この端末の履歴（現在の利用者のみ）",
                    style = MaterialTheme.typography.titleMedium)
            }
            item {
                Preference("端末内の記事履歴を保存", localConsent) {
                    settings.setHistoryConsent(historyOwner, it)
                    localConsent = settings.savesHistory(historyOwner)
                    changed()
                }
            }
            item {
                if (settings.needsHistoryChoice(historyOwner)) {
                    Text("履歴の保存は利用者ごとに初期設定がオフになりました。以前の履歴は残ります。")
                }
                Text("オンにすると、記録の一時停止中も次に開く記事をこの端末に保存します。入力語は保存せず、検索時に Wikipedia へ送ります。",
                    style = MaterialTheme.typography.bodySmall)
            }
            item {
                TextButton(onClick = { clearHistory = true }) { Text("端末内の記事履歴をすべて消去") }
            }
            if (device != null) {
                item { HorizontalDivider() }
                item { Text("クラウドと同期", style = MaterialTheme.typography.titleMedium) }
                item {
                    Preference("クラウド読書記録に同意", cloudConsent) {
                        cloudConsent = it
                        settings.cloudConsent = it
                        SyncEngine.schedule(context)
                        changed()
                    }
                }
                item {
                    Text("記事・読書時間・本文カバー率を非公開で同期します。$WEB_RECORDING_STEPS 同意がオフの間は未送信を保持し、再許可後に同期します。本文・入力語・Cookie・認証情報は計測イベントに含めません。",
                        style = MaterialTheme.typography.bodySmall)
                    settings.dashboardOrigin?.let { base ->
                        TextButton(onClick = { openBrowser(DashboardUrls.privacy(base)) }) {
                            Text("Web で記録の設定を確認")
                        }
                    }
                }
                item {
                    Preference("この端末で記録を一時停止", paused) {
                        paused = it
                        settings.paused = it
                        changed()
                    }
                }
                item {
                    Text("止まるのはクラウド用の新しい記録だけです。設定に応じて端末履歴の保存と未送信の同期は続きます。",
                        style = MaterialTheme.typography.bodySmall)
                }
                item {
                    SyncSummary(savedStatus, cloudConsent, serverEnabled, counts, quarantined) {
                        SyncEngine.schedule(context)
                        changed()
                    }
                }
                if (discardChanged) item {
                    Text("未送信や連携・同意の状態が変わりました。件数と設定を確認して、もう一度操作してください。",
                        color = MaterialTheme.colorScheme.error)
                }
                if (!cloudConsent || !serverEnabled) item {
                    if (counts.current + counts.previous + quarantined == 0) {
                        Text("破棄する未送信記録・隔離診断はありません", style = MaterialTheme.typography.bodySmall)
                    } else {
                        Text("この端末にある現在の利用者の全連携分と隔離診断が対象です。",
                            style = MaterialTheme.typography.bodySmall)
                        TextButton(onClick = {
                            discardChanged = false
                            pendingDiscard = PendingDiscardConfirmation(
                                device.deviceId, store.pendingDiscardSnapshot(device.userId), counts.previous
                            )
                        }) { Text("全連携分の未送信記録を破棄", color = MaterialTheme.colorScheme.error) }
                    }
                }
                item { TextButton(onClick = logout) { Text("ログアウト / 端末連携解除") } }
            }
            item { HorizontalDivider() }
            item {
                Text("共通ユーザーID（@ID）は作成後に変更できません。プロフィールで本人が変更できるのは表示名だけです。",
                    style = MaterialTheme.typography.bodySmall)
            }
            item {
                Button(enabled = settings.dashboardOrigin != null, onClick = {
                    settings.dashboardOrigin?.let { openBrowser(DashboardUrls.overview(it)) }
                }) { Text("Dashboardを開く") }
            }
            item {
                TextButton(enabled = settings.dashboardOrigin != null, onClick = {
                    settings.dashboardOrigin?.let { openBrowser(DashboardUrls.privacy(it)) }
                }) { Text("全端末の記録・削除・書き出し・公開設定") }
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
