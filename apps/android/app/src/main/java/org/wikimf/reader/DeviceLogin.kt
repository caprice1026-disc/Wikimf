package org.wikimf.reader

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.*
import org.json.JSONObject
import java.io.IOException
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

internal class LoginCode(val id: String, val code: String, val url: String, val expiresAt: Instant) {
    val deadline: String = DateTimeFormatter.ofPattern("M月d日 HH:mm", Locale.JAPAN)
        .withZone(ZoneId.of("Asia/Tokyo")).format(expiresAt)
}

internal suspend fun awaitApproval(
    expiresAt: Instant, intervalSeconds: Int,
    now: () -> Long = System::currentTimeMillis, wait: suspend (Long) -> Unit = { delay(it) },
    connectionLost: (Boolean) -> Unit, restored: Boolean = false, exchange: suspend () -> JSONObject
): JSONObject {
    val interval = maxOf(5, intervalSeconds) * 1000L
    var next = if (restored) 0L else interval
    while (true) {
        val remaining = expiresAt.toEpochMilli() - now()
        if (remaining <= 0) throw ApiFailure(410, "device_link_expired")
        wait(minOf(next, remaining))
        if (now() >= expiresAt.toEpochMilli()) throw ApiFailure(410, "device_link_expired")
        try {
            return exchange()
        } catch (failure: IOException) {
            val api = failure as? ApiFailure
            val pending = api?.errorCode == "authorization_pending"
            if (api != null && !pending && api.code != 429 && api.code !in 500..599) throw api
            connectionLost(!pending && api?.code != 429)
            next = maxOf(interval, api?.retryAfterMs ?: 0)
        }
    }
}

/** A grant can only be exchanged once. All activities share the same pending login. */
class ReaderApplication : Application() {
    internal val login by lazy { DeviceLogin(this) }
}

internal class DeviceLogin(app: Application) {
    private val settings = Settings(app)
    private var job: Job? = null
    var code by mutableStateOf<LoginCode?>(null)
        private set
    var starting by mutableStateOf(false)
        private set
    var message by mutableStateOf<String?>(null)
        private set

    init {
        settings.pendingLogin?.let { resume(it) }
    }

    fun start(address: String) {
        if (starting || code != null || settings.device() != null) return
        if (BuildConfig.ALLOW_LAN_HTTP) {
            if (!Api.validBase(address)) {
                message = "LANの接続先を確認してください。"
                return
            }
            settings.apiUrl = address
        } else if (!BuildConfig.DEBUG) {
            // Never carry an old custom destination into a new customer login.
            settings.apiUrl = BuildConfig.DEFAULT_API_URL
        }
        resume(null)
    }

    fun cancel() {
        job?.cancel()
        code?.let { clearGrant(it.id) }
        code = null
        starting = false
        message = null
    }

    private fun clearGrant(id: String) = settings.recordingLocked {
        if (settings.pendingLogin?.optString("link_id") == id) settings.pendingLogin = null
    }

    private fun resume(saved: JSONObject?) {
        val binding = settings.controlOrder.permit()
        val api = Api(settings)
        val address = settings.apiUrl
        fun checkBinding() {
            check(settings.controlOrder.current(binding, recording = false) && settings.apiUrl == address)
        }
        starting = true
        message = null
        job = CoroutineScope(Dispatchers.Main.immediate).launch {
            var ownedId = saved?.optString("link_id")
            try {
                val grant = saved ?: run {
                    api.refreshDashboardOrigin()
                    checkBinding()
                    val body = JSONObject().put("source", "android_reader").put("display_name", "Android Reader")
                    api.request("/device-links", body, null)
                }
                checkBinding()
                val id = grant.getString("link_id")
                val target = settings.dashboardOrigin?.let {
                    DashboardUrls.pairing(address, it, grant.getString("verification_url"), id,
                        BuildConfig.DEBUG, BuildConfig.ALLOW_LAN_HTTP)
                } ?: error("Invalid approval URL")
                val value = grant.getString("user_code")
                require(value.matches(Regex("[A-F0-9]{8}")))
                val login = LoginCode(id, value, target, Instant.parse(grant.getString("expires_at")))
                val exchangeUntil = if (grant.has("exchange_expires_at"))
                    Instant.parse(grant.getString("exchange_expires_at")) else login.expiresAt
                val body = JSONObject().put("device_secret", grant.getString("device_secret"))
                settings.recordingLocked {
                    checkBinding()
                    if (saved == null) {
                        check(settings.pendingLogin == null)
                        settings.pendingLogin = grant
                    }
                    ownedId = id
                }
                fun checkGrant() {
                    checkBinding()
                    check(settings.pendingLogin?.optString("link_id") == id)
                }
                code = login
                starting = false
                val result = awaitApproval(exchangeUntil, grant.optInt("poll_interval_seconds", 5),
                    connectionLost = { message = if (it) "通信できません。自動で再試行します。" else null },
                    restored = saved != null) {
                    checkGrant()
                    api.request("/device-links/$id/exchange", body, null)
                }
                ensureActive()
                settings.recordingLocked {
                    checkGrant()
                    check(settings.device() == null)
                    settings.saveDevice(LinkedDevice(result.getString("user_id"), result.getString("device_id"),
                        result.getString("token"), result.getString("display_name")),
                        epoch = result.getInt("recording_epoch"), approved = true)
                }
                message = null
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                ownedId?.let(::clearGrant)
                message = when ((failure as? ApiFailure)?.code) {
                    410 -> "確認コードの期限が切れました。新しいコードを発行してください。"
                    429 -> "しばらく待ってから、もう一度お試しください。"
                    else -> "ログインできませんでした。通信環境を確認して、もう一度お試しください。"
                }
            }
            starting = false
            code = null
        }
    }
}
