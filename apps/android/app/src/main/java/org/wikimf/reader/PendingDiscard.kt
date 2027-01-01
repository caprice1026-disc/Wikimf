package org.wikimf.reader

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** IDs only: a confirmation never copies private reading payloads into UI state. */
internal data class PendingDiscardSnapshot(
    val owner: String, val events: Set<String>, val diagnostics: Set<String>, val onlyDevice: String? = null
)

internal class PendingDiscardConfirmation(
    val deviceId: String, val snapshot: PendingDiscardSnapshot, val previous: Int = 0
) {
    private var decided = false
    @Synchronized fun claim(): Boolean {
        if (decided) return false
        decided = true
        return true
    }
}

/** Recheck both the binding and recording permission before a destructive local operation. */
internal fun confirmPendingDiscard(settings: Settings, store: LocalStore, confirmation: PendingDiscardConfirmation): Boolean {
    if (!confirmation.claim()) return false
    return settings.recordingLocked {
        val device = settings.device()
        if (device == null || device.deviceId != confirmation.deviceId || device.userId != confirmation.snapshot.owner ||
            (settings.cloudConsent && (!settings.controlKnown || settings.serverEnabled || settings.status == CHECK_LINK))) false
        else store.discardConfirmed(confirmation.snapshot)
    }
}

@Composable internal fun PendingDiscardDialog(
    confirmation: PendingDiscardConfirmation, deviceName: String, onConfirm: () -> Unit, onCancel: () -> Unit
) {
    fun cancel() { if (confirmation.claim()) onCancel() }
    val snapshot = confirmation.snapshot
    AlertDialog(
        onDismissRequest = ::cancel,
        title = { Text("未送信の記録とエラー情報を削除しますか？") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("この端末にある「$deviceName」の次のデータをすべて削除します。")
                Text("未送信 ${snapshot.events.size}件・エラー情報 ${snapshot.diagnostics.size}件")
                if (confirmation.previous > 0) {
                    Text("前回までの未送信 ${confirmation.previous}件も含みます。")
                }
                Text("削除した記録はクラウドに送れません。この操作は元に戻せません。")
                Text("端末の記事履歴と同期済みの記録は残ります。")
            }
        },
        confirmButton = {
            TextButton(onClick = onConfirm) { Text("まとめて削除する", color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = ::cancel) { Text("キャンセル") } }
    )
}
