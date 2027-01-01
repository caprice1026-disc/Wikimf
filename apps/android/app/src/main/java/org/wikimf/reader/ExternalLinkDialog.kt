package org.wikimf.reader

import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp
import java.net.URI

/** The existing destination policy also gates the confirmation action. */
@Composable internal fun ExternalLinkDialog(url: String, onOpen: (String) -> Unit, onCancel: () -> Unit) {
    val destination = UrlPolicy.classify(url)
    val valid = destination != UrlPolicy.Destination.REJECT
    val host = if (valid) runCatching { URI(url).host }.getOrNull() else null
    AlertDialog(
        onDismissRequest = onCancel,
        title = { Text("ブラウザでリンクを開きますか？") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("リンク先: ${host ?: "確認できないリンク"}")
                SelectionContainer { Text(url) }
                Text(when (destination) {
                    UrlPolicy.Destination.READER -> "このページをブラウザで開きます。"
                    UrlPolicy.Destination.EXTERNAL -> "このリンクはアプリ内で開けないため、ブラウザで開きます。"
                    UrlPolicy.Destination.REJECT -> "安全なリンク先を確認できないため、このリンクは開けません。"
                })
                if (valid) {
                    Text("ブラウザを使っている間は読書の記録を一時停止します。")
                    Text("「戻る」かアプリ切り替えでwikimfに戻れます。")
                }
            }
        },
        confirmButton = { TextButton(enabled = valid, onClick = { if (UrlPolicy.classify(url) != UrlPolicy.Destination.REJECT) onOpen(url) }) { Text("ブラウザで開く") } },
        dismissButton = { TextButton(onClick = onCancel) { Text("キャンセル") } }
    )
}
