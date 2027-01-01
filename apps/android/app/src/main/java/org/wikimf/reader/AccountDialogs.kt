package org.wikimf.reader

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@Composable
internal fun ClearHistoryDialog(guest: Boolean, onConfirm: () -> Unit, onCancel: () -> Unit) {
    val owner = if (guest) "ゲスト" else "このアカウント"
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text("端末内の記事履歴を消去しますか？") },
        text = {
            Text("${owner}で開いた記事の履歴をこの端末から消去します。元に戻せません。ほかの人の履歴や、未送信の記録、クラウドの記録は残ります。")
        },
        confirmButton = {
            TextButton(onClick = onConfirm) { Text("履歴を消去する", color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = onCancel) { Text("キャンセル") } }
    )
}

// Called on the same recording lock as saving a new binding. Never move records to a new device.
internal fun unlinkIfUnchanged(
    settings: Settings, store: LocalStore, device: LinkedDevice,
    discard: PendingDiscardSnapshot? = null, keepUnsent: Boolean = false
): Boolean = settings.recordingLocked {
    if (settings.device() != device) return@recordingLocked false
    if (discard != null) {
        if (discard.owner != device.userId || discard.onlyDevice != device.deviceId ||
            !store.discardConfirmed(discard)) return@recordingLocked false
    } else if (!keepUnsent && store.pending(device) > 0) return@recordingLocked false
    settings.unlink()
    true
}

@Composable
internal fun UnlinkDialog(
    settings: Settings, store: LocalStore, device: LinkedDevice,
    sync: suspend () -> Boolean, onUnlinked: () -> Unit, onCancel: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val revision by SyncUiUpdates.changes.collectAsState()
    val counts = remember(revision, device.deviceId) { store.pendingCounts(device) }
    val blocked = if (settings.cloudConsent && !settings.controlKnown) "Webの記録設定を確認中です。"
        else syncBlockReason(settings.cloudConsent, settings.serverEnabled)
    var busy by remember { mutableStateOf(false) }
    var discard by remember { mutableStateOf<PendingDiscardSnapshot?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }

    fun finish(keep: Boolean = false, send: Boolean = false) {
        if (busy) return
        if (send && syncBlockReason(settings.cloudConsent, settings.serverEnabled) != null) return
        busy = true
        failure = null
        scope.launch {
            try {
                if (send && !sync()) {
                    failure = "同期できませんでした。通信環境と記録の設定を確認してください。"
                } else if (unlinkIfUnchanged(settings, store, device, discard, keep)) {
                    onUnlinked()
                } else {
                    failure = "アカウントが変わったか、未送信の記録が増えました。もう一度確認してください。"
                }
                discard = null
            } finally {
                busy = false
            }
        }
    }
    val snapshot = discard
    fun cancel() { if (!busy) onCancel() }
    AlertDialog(
        onDismissRequest = ::cancel,
        title = { Text(if (snapshot == null) "この端末からログアウトしますか？" else "未送信の記録を削除してログアウトしますか？") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(device.displayName, style = MaterialTheme.typography.titleMedium)
                Text("端末番号 ${device.number}", style = MaterialTheme.typography.bodySmall)
                if (snapshot != null) {
                    Text("ログイン後にまだ送っていない記録${snapshot.events.size}件を削除します。元に戻せません。")
                    Text("前回までの未送信の記録は残ります。端末の記事履歴やエラー情報、同期済みの記録も残ります。")
                } else {
                    if (counts.current > 0) Text("今回のログイン中にまだ送っていない記録　${counts.current}件")
                    counts.previousNote?.let { Text(it) }
                    Text("Webには端末の登録が残ります。登録も解除する場合は、Webの「アカウントと端末」で同じ端末番号の「端末を解除」を選んでください。")
                    if (counts.current > 0) {
                        Text("ログアウト後はこの端末に残した記録を送信できません。")
                        if (blocked != null) Text("同期するには「キャンセル」を押し、設定を確認してください。$blocked")
                    }
                    failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                    if (busy) LinearProgressIndicator()
                    if (counts.current > 0) {
                        TextButton(enabled = !busy, onClick = { finish(keep = true) }) {
                            Text("端末に残してログアウト")
                        }
                        TextButton(enabled = !busy, onClick = {
                            discard = store.pendingDiscardSnapshot(device.userId, device.deviceId)
                        }) { Text("未送信の記録を削除してログアウト…", color = MaterialTheme.colorScheme.error) }
                    }
                }
            }
        },
        confirmButton = {
            when {
                snapshot != null -> TextButton(enabled = !busy, onClick = { finish() }) {
                    Text("削除してログアウト", color = MaterialTheme.colorScheme.error)
                }
                counts.current == 0 -> TextButton(enabled = !busy, onClick = { finish() }) { Text("ログアウトする") }
                blocked == null -> TextButton(enabled = !busy, onClick = { finish(send = true) }) { Text("同期してログアウト") }
                else -> Unit
            }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = ::cancel) { Text("キャンセル") } }
    )
}
