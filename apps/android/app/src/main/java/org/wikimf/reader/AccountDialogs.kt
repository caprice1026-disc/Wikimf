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
    val owner = if (guest) "ゲスト" else "現在の利用者"
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text("端末内の記事履歴を消去しますか？") },
        text = {
            Text("この端末の${owner}の履歴だけをすべて消去します。元に戻せません。ほかの利用者の履歴、未送信の記録、クラウドの記録は残ります。")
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
                    failure = "同期できませんでした。通信と収集の設定を確認してください。"
                } else if (unlinkIfUnchanged(settings, store, device, discard, keep)) {
                    onUnlinked()
                } else {
                    failure = "連携が変わったか、未送信の記録が残っています。件数と設定を確認してください。"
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
        title = { Text(if (snapshot == null) "端末連携を解除" else "未送信を破棄して解除しますか？") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(device.displayName, style = MaterialTheme.typography.titleMedium)
                Text("端末番号 ${device.number}", style = MaterialTheme.typography.bodySmall)
                if (snapshot != null) {
                    Text("現在の連携の未送信 ${snapshot.events.size}件を破棄します。元に戻せません。")
                    Text("以前の連携分、端末内の記事履歴、隔離診断、同期済みの記録は残ります。")
                } else {
                    Text("現在の連携の未送信 ${counts.current}件")
                    counts.previousNote?.let { Text(it) }
                    Text("ここでは端末側の連携を外します。サーバー側も解除するには、先に番号を控え、Web の「Account & devices」で同じ番号の「端末を解除」を選びます。")
                    if (counts.current > 0) {
                        Text("必要な記録は解除前に同期してください。")
                        if (blocked != null) Text("同期するには一度キャンセルしてください。$blocked")
                    }
                    failure?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                    if (busy) LinearProgressIndicator()
                    if (counts.current > 0) {
                        Text("残した記録は再連携後も送れません。", style = MaterialTheme.typography.bodyMedium)
                        TextButton(enabled = !busy, onClick = { finish(keep = true) }) {
                            Text("未送信を端末に残して解除")
                        }
                        TextButton(enabled = !busy, onClick = {
                            discard = store.pendingDiscardSnapshot(device.userId, device.deviceId)
                        }) { Text("現在の未送信を破棄して解除…", color = MaterialTheme.colorScheme.error) }
                    }
                }
            }
        },
        confirmButton = {
            when {
                snapshot != null -> TextButton(enabled = !busy, onClick = { finish() }) {
                    Text("破棄して解除する", color = MaterialTheme.colorScheme.error)
                }
                counts.current == 0 -> TextButton(enabled = !busy, onClick = { finish() }) { Text("解除する") }
                blocked == null -> TextButton(enabled = !busy, onClick = { finish(send = true) }) { Text("同期して解除") }
                else -> Unit
            }
        },
        dismissButton = { TextButton(enabled = !busy, onClick = ::cancel) { Text("キャンセル") } }
    )
}
