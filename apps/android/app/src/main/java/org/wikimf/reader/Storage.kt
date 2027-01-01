package org.wikimf.reader

import android.content.ContentValues
import android.content.Context
import android.content.SharedPreferences
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import org.json.JSONArray
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class LinkedDevice(val userId: String, val deviceId: String, val token: String, val displayName: String) {
    val number: String get() = deviceId.substringAfterLast('-', missingDelimiterValue = "").lowercase()
        .takeIf { it.matches(Regex("[0-9a-f]{12}")) }?.chunked(6)?.joinToString("-") ?: "不明"
}

class Settings(context: Context) {
    private val prefs = context.getSharedPreferences("preferences", Context.MODE_PRIVATE)
    internal val controlOrder = synchronized(controlOrders) { controlOrders.getOrPut(prefs) { RecordingControlOrder() } }
    internal fun <T> recordingLocked(block: () -> T): T = synchronized(controlOrder.lock, block)
    var apiUrl: String
        get() = prefs.getString("api_url", BuildConfig.DEFAULT_API_URL)!!
        set(value) = recordingLocked {
            val normalized = value.trimEnd('/')
            if (normalized != apiUrl) {
                // Clear credentials before publishing a different API destination.
                unlink()
                prefs.edit().putString("api_url", normalized).remove("dashboard_origin").apply()
            }
        }
    var dashboardOrigin: String?
        get() = DashboardUrls.base(apiUrl, prefs.getString("dashboard_origin", null), BuildConfig.DEBUG, BuildConfig.ALLOW_LAN_HTTP)
        set(value) { prefs.edit().putString("dashboard_origin", value).apply() }
    // The old shared local_consent flag cannot identify who opted in.
    private fun historyOwner(): String? = if (secure.contains("device")) device()?.userId else "guest"
    private fun historyKey(owner: String) = "history_consent:$owner"
    fun savesHistory(owner: String) = prefs.getBoolean(historyKey(owner), false)
    fun needsHistoryChoice(owner: String) =
        prefs.getBoolean("local_consent", false) && !prefs.contains(historyKey(owner))

    fun setHistoryConsent(owner: String, enabled: Boolean) = recordingLocked {
        if (historyOwner() != owner) return@recordingLocked
        prefs.edit().putBoolean(historyKey(owner), enabled).apply()
    }

    var localConsent: Boolean
        get() = historyOwner()?.let(::savesHistory) == true
        set(value) { historyOwner()?.let { setHistoryConsent(it, value) } }

    fun rememberArticle(store: LocalStore, owner: String?, kind: String, entry: HistoryEntry) = recordingLocked {
        if (owner != null && historyOwner() == owner && savesHistory(owner)) {
            store.remember(owner, kind, entry)
        }
    }

    fun historyOwnerAtNavigation() = recordingLocked { historyOwner()?.takeIf(::savesHistory) }
    var cloudConsent: Boolean
        get() = prefs.getBoolean("cloud_consent", false)
        set(value) = recordingLocked { if (value != cloudConsent) controlOrder.invalidate(); prefs.edit().putBoolean("cloud_consent", value).apply() }
    var paused: Boolean
        get() = prefs.getBoolean("paused", false)
        set(value) { prefs.edit().putBoolean("paused", value).apply() }
    // A full queue or a legacy pause stops new readings only. Uploads may still run.
    val recordingStopped: Boolean get() = !cloudConsent
    fun pauseRecording(device: LinkedDevice, stop: Boolean) = recordingLocked {
        if (device != device()) return@recordingLocked
        controlOrder.invalidate()
        prefs.edit().putBoolean("paused", stop).putBoolean("cloud_consent", !stop).apply()
        SyncUiUpdates.changed()
    }
    var status: String
        get() = prefs.getString("sync_status", "未連携")!!
        set(value) { prefs.edit().putString("sync_status", value).apply(); SyncUiUpdates.changed() }
    var epoch: Int
        get() = prefs.getInt("epoch", 1)
        set(value) = recordingLocked { if (value != epoch) controlOrder.invalidate(); prefs.edit().putInt("epoch", value).apply() }
    val controlKnown: Boolean get() = prefs.contains("server_enabled")
    fun recheckControl(device: LinkedDevice) = recordingLocked {
        if (device != device()) return@recordingLocked
        controlOrder.begin() // Supersede the last request as well as its cached decision.
        controlOrder.invalidate()
        prefs.edit().remove("server_enabled").apply()
        status = "同期中"
    }
    var serverEnabled: Boolean
        get() = prefs.getBoolean("server_enabled", false)
        set(value) = recordingLocked { if (value != serverEnabled) controlOrder.invalidate(); prefs.edit().putBoolean("server_enabled", value).apply() }
    fun deletionCutoff(articleId: String?): Long? = HistoryDeletion.cutoff(JSONArray(prefs.getString("deletion_markers", "[]")), articleId)
    internal fun deletionMarkers(): JSONArray = JSONArray(prefs.getString("deletion_markers", "[]"))
    internal fun saveControl(epoch: Int, enabled: Boolean, markers: JSONArray) = recordingLocked {
        if (epoch != this.epoch || enabled != serverEnabled || markers.toString() != deletionMarkers().toString()) controlOrder.invalidate()
        prefs.edit().putInt("epoch", epoch).putBoolean("server_enabled", enabled).putString("deletion_markers", markers.toString()).apply()
    }
    fun observeControl(changed: () -> Unit): () -> Unit {
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            if (key in setOf("epoch", "server_enabled", "deletion_markers", "cloud_consent", "paused", "api_url") ||
                (key == "sync_status" && status == RELINK_REQUIRED)) changed()
        }
        val binding = SharedPreferences.OnSharedPreferenceChangeListener { _, key -> if (key == "device") changed() }
        prefs.registerOnSharedPreferenceChangeListener(listener)
        secure.registerOnSharedPreferenceChangeListener(binding)
        return {
            prefs.unregisterOnSharedPreferenceChangeListener(listener)
            secure.unregisterOnSharedPreferenceChangeListener(binding)
        }
    }
    var language: String
        get() = prefs.getString("language", if (java.util.Locale.getDefault().language == "ja") "jawiki" else "enwiki")!!
        set(value) { prefs.edit().putString("language", value).apply() }
    // Secrets never share a database/blob with observations or enter Wikipedia JS.
    private val secure = context.getSharedPreferences("encrypted_credentials", Context.MODE_PRIVATE)
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        return (store.getKey("wikimf-token", null) as? SecretKey) ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder("wikimf-token", KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
            generateKey()
        }
    }
    private fun readSecret(name: String): JSONObject? {
        val packed = secure.getString(name, null) ?: return null
        val bytes = Base64.decode(packed, Base64.NO_WRAP)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes.copyOfRange(0, 12))) }
        return JSONObject(String(cipher.doFinal(bytes.copyOfRange(12, bytes.size)), Charsets.UTF_8))
    }
    private fun encrypt(json: JSONObject): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val packed = cipher.iv + cipher.doFinal(json.toString().toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(packed, Base64.NO_WRAP)
    }
    internal var pendingLogin: JSONObject?
        get() = runCatching { readSecret("login") }.getOrNull()
        set(value) { secure.edit().putString("login", value?.let(::encrypt)).apply() }
    fun device(): LinkedDevice? = runCatching {
        val json = readSecret("device") ?: return null
        LinkedDevice(json.getString("user_id"), json.getString("device_id"), json.getString("token"), json.getString("display_name"))
    }.getOrNull()
    fun saveDevice(device: LinkedDevice, epoch: Int = 1, approved: Boolean = false) = recordingLocked {
        val json = JSONObject().put("user_id", device.userId).put("device_id", device.deviceId).put("token", device.token).put("display_name", device.displayName)
        val encrypted = encrypt(json)
        controlOrder.invalidate(bindingChanged = true)
        // Never inherit an earlier user's server setting. Wait for fresh recording control.
        prefs.edit().remove("deletion_markers").putInt("epoch", epoch).remove("server_enabled")
            .putBoolean("cloud_consent", approved && !paused).apply()
        secure.edit().remove("login").putString("device", encrypted).commit()
        status = if (approved) "同期中" else "クラウド記録停止中"
    }
    fun unlink(message: String = "未連携") = recordingLocked {
        controlOrder.invalidate(bindingChanged = true)
        secure.edit().clear().commit(); cloudConsent = false
        prefs.edit().remove("deletion_markers").putInt("epoch", 1).putBoolean("server_enabled", false).apply(); status = message
    }
    companion object {
        private val controlOrders = java.util.WeakHashMap<SharedPreferences, RecordingControlOrder>()
    }
}

object HistoryDeletion {
    // Cutoffs are privacy tombstones: never lose one because a later snapshot omits it.
    fun merge(previous: JSONArray, received: JSONArray): JSONArray {
        val latest = sortedMapOf<String, java.time.Instant>()
        for (markers in listOf(previous, received)) for (i in 0 until markers.length()) {
            val marker = markers.getJSONObject(i)
            val id = marker.getString("article_id")
            val cutoff = java.time.Instant.parse(marker.getString("deleted_before"))
            if (latest[id] == null || cutoff > latest.getValue(id)) latest[id] = cutoff
        }
        return JSONArray(latest.map { (id, cutoff) -> JSONObject().put("article_id", id).put("deleted_before", cutoff.toString()) })
    }
    fun cutoff(markers: JSONArray, articleId: String?): Long? {
        if (articleId == null) return null
        return (0 until markers.length()).map { markers.getJSONObject(it) }
            .filter { it.optString("article_id") == articleId }
            .map { java.time.Instant.parse(it.getString("deleted_before")).toEpochMilli() }.maxOrNull()
    }
}

data class HistoryEntry(val wiki: String, val key: String, val title: String, val pageId: Long?, val url: String, val description: String? = null)
data class QueueRow(val id: String, val owner: String, val device: String, val payload: String, val pendingUrl: String?, val attempt: Int)

class LocalStore(context: Context) : SQLiteOpenHelper(context, "wikimf.sqlite", null, 2) {
    override fun onConfigure(db: SQLiteDatabase) { db.rawQuery("PRAGMA secure_delete=ON", null).use { check(it.moveToFirst() && it.getInt(0) == 1) } }
    private fun createOutbox(db: SQLiteDatabase, name: String = "outbox") {
        db.execSQL("CREATE TABLE $name(id TEXT PRIMARY KEY,owner TEXT NOT NULL,device TEXT NOT NULL,payload TEXT NOT NULL,pending_url TEXT,created INTEGER NOT NULL,attempt INTEGER NOT NULL DEFAULT 0,next_try INTEGER NOT NULL DEFAULT 0)")
    }
    private fun createDiagnostics(db: SQLiteDatabase) { db.execSQL("CREATE TABLE diagnostics(id TEXT PRIMARY KEY,owner TEXT NOT NULL,code TEXT NOT NULL,at INTEGER NOT NULL)") }
    private fun diagnostic(db: SQLiteDatabase, id: String, owner: String, reason: String) {
        val code = reason.takeIf { it.matches(Regex("[a-z0-9_]{1,64}")) } ?: "rejected"
        db.insertWithOnConflict("diagnostics", null, ContentValues().apply { put("id", id); put("owner", owner); put("code", code); put("at", System.currentTimeMillis()) }, SQLiteDatabase.CONFLICT_REPLACE)
    }
    private fun trimDiagnostics(db: SQLiteDatabase) { db.execSQL("DELETE FROM diagnostics WHERE id NOT IN (SELECT id FROM diagnostics ORDER BY at DESC,rowid DESC LIMIT 100)") }
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE history(owner TEXT NOT NULL,kind TEXT NOT NULL,identity TEXT NOT NULL,wiki TEXT NOT NULL,title TEXT NOT NULL,url TEXT NOT NULL,page_id INTEGER,touched INTEGER NOT NULL,PRIMARY KEY(owner,kind,identity))")
        createOutbox(db)
        createDiagnostics(db)
        db.execSQL("CREATE INDEX outbox_owner ON outbox(owner,device,next_try)")
    }
    override fun onUpgrade(db: SQLiteDatabase, old: Int, new: Int) {
        if (old < 2) {
            createDiagnostics(db)
            db.rawQuery("SELECT id,owner,error FROM outbox WHERE quarantined=1 ORDER BY created,rowid", null).use { cursor ->
                while (cursor.moveToNext()) diagnostic(db, cursor.getString(0), cursor.getString(1), if (cursor.isNull(2)) "rejected" else cursor.getString(2))
            }
            trimDiagnostics(db)
            createOutbox(db, "outbox_active")
            db.execSQL("INSERT INTO outbox_active SELECT id,owner,device,payload,pending_url,created,attempt,next_try FROM outbox WHERE quarantined=0")
            db.execSQL("DROP TABLE outbox")
            db.execSQL("ALTER TABLE outbox_active RENAME TO outbox")
            db.execSQL("CREATE INDEX outbox_owner ON outbox(owner,device,next_try)")
        }
    }
    fun remember(owner: String, kind: String, hit: HistoryEntry) {
        val identity = hit.pageId?.let { "${hit.wiki}:$it" } ?: hit.url.substringBefore('#')
        writableDatabase.beginTransaction()
        try {
            val values = ContentValues().apply { put("owner", owner); put("kind", kind); put("identity", identity); put("wiki", hit.wiki); put("title", hit.title); put("url", hit.url); put("page_id", hit.pageId); put("touched", System.currentTimeMillis()) }
            writableDatabase.insertWithOnConflict("history", null, values, SQLiteDatabase.CONFLICT_REPLACE)
            writableDatabase.execSQL("DELETE FROM history WHERE owner=? AND kind=? AND identity NOT IN (SELECT identity FROM history WHERE owner=? AND kind=? ORDER BY touched DESC LIMIT 20)", arrayOf(owner, kind, owner, kind))
            writableDatabase.setTransactionSuccessful()
        } finally { writableDatabase.endTransaction() }
    }
    fun history(owner: String, kind: String, wiki: String): List<HistoryEntry> = readableDatabase.rawQuery("SELECT wiki,title,url,page_id FROM history WHERE owner=? AND kind=? ORDER BY (wiki=?) DESC,touched DESC", arrayOf(owner, kind, wiki)).use { cursor ->
        buildList { while (cursor.moveToNext()) add(HistoryEntry(cursor.getString(0), "", cursor.getString(1), if (cursor.isNull(3)) null else cursor.getLong(3), cursor.getString(2))) }
    }
    fun hasHistory(owner: String): Boolean =
        readableDatabase.rawQuery("SELECT 1 FROM history WHERE owner=? LIMIT 1", arrayOf(owner)).use { it.moveToFirst() }
    fun clearHistory(owner: String) { writableDatabase.delete("history", "owner=?", arrayOf(owner)) }
    fun removeHistory(owner: String, url: String) { writableDatabase.delete("history", "owner=? AND url=?", arrayOf(owner, url)) }
    fun enqueue(device: LinkedDevice, event: JSONObject, pendingUrl: String?): Boolean {
        val json = event.toString()
        if (json.toByteArray().size > 65_536 || queueBytes() + json.toByteArray().size > 10 * 1024 * 1024) return false
        val values = ContentValues().apply { put("id", event.getString("event_id")); put("owner", device.userId); put("device", device.deviceId); put("payload", json); put("pending_url", pendingUrl); put("created", System.currentTimeMillis()) }
        val inserted = writableDatabase.insertWithOnConflict("outbox", null, values, SQLiteDatabase.CONFLICT_IGNORE) != -1L
        if (inserted) SyncUiUpdates.changed()
        return inserted
    }
    fun queueBytes(): Long = readableDatabase.rawQuery("SELECT COALESCE(SUM(length(CAST(payload AS BLOB))),0) FROM outbox", null).use { it.moveToFirst(); it.getLong(0) }
    fun count(owner: String): Int = readableDatabase.rawQuery("SELECT COUNT(*) FROM outbox WHERE owner=?", arrayOf(owner)).use { it.moveToFirst(); it.getInt(0) }
    fun pending(device: LinkedDevice): Int = readableDatabase.rawQuery("SELECT COUNT(*) FROM outbox WHERE owner=? AND device=?", arrayOf(device.userId, device.deviceId)).use { it.moveToFirst(); it.getInt(0) }
    internal fun pendingCounts(device: LinkedDevice): PendingCounts = readableDatabase.rawQuery(
        "SELECT COUNT(CASE WHEN device=? THEN 1 END), COUNT(*) FROM outbox WHERE owner=?",
        arrayOf(device.deviceId, device.userId)
    ).use {
        it.moveToFirst()
        val current = it.getInt(0)
        PendingCounts(current, it.getInt(1) - current)
    }
    fun quarantined(owner: String): Int = readableDatabase.rawQuery("SELECT COUNT(*) FROM diagnostics WHERE owner=?", arrayOf(owner)).use { it.moveToFirst(); it.getInt(0) }
    fun rows(device: LinkedDevice): List<QueueRow> = readableDatabase.rawQuery("SELECT id,owner,device,payload,pending_url,attempt FROM outbox WHERE owner=? AND device=? AND next_try<=? ORDER BY created, rowid LIMIT 50", arrayOf(device.userId, device.deviceId, System.currentTimeMillis().toString())).use { cursor ->
        buildList { while (cursor.moveToNext()) add(QueueRow(cursor.getString(0), cursor.getString(1), cursor.getString(2), cursor.getString(3), if (cursor.isNull(4)) null else cursor.getString(4), cursor.getInt(5))) }
    }
    fun finalizePending(id: String, event: JSONObject) { if (writableDatabase.update("outbox", ContentValues().apply { put("payload", event.toString()); putNull("pending_url") }, "id=? AND pending_url IS NOT NULL", arrayOf(id)) > 0) SyncUiUpdates.changed() }
    fun ack(id: String) { if (writableDatabase.delete("outbox", "id=?", arrayOf(id)) > 0) SyncUiUpdates.changed() }
    private fun quarantineWhere(where: String, args: Array<String>, reason: String) {
        val db = writableDatabase
        var changed = false
        db.beginTransaction()
        try {
            db.rawQuery("SELECT id,owner FROM outbox WHERE $where", args).use { cursor -> while (cursor.moveToNext()) { changed = true; diagnostic(db, cursor.getString(0), cursor.getString(1), reason) } }
            db.delete("outbox", where, args)
            trimDiagnostics(db)
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        if (changed) SyncUiUpdates.changed()
    }
    fun quarantine(id: String, reason: String) { quarantineWhere("id=?", arrayOf(id), reason) }
    fun retry(row: QueueRow, retryAfterMs: Long = 0) { if (writableDatabase.update("outbox", ContentValues().apply { put("attempt", row.attempt + 1); put("next_try", System.currentTimeMillis() + maxOf(retryAfterMs, SecurityPolicy.nextBackoff(row.attempt)) + kotlin.random.Random.nextLong(500)) }, "id=?", arrayOf(row.id)) > 0) SyncUiUpdates.changed() }
    fun discard(owner: String) { val deleted = writableDatabase.delete("outbox", "owner=?", arrayOf(owner)) + writableDatabase.delete("diagnostics", "owner=?", arrayOf(owner)); if (deleted > 0) SyncUiUpdates.changed() }
    internal fun pendingDiscardSnapshot(owner: String, onlyDevice: String? = null): PendingDiscardSnapshot {
        val selection = if (onlyDevice == null) "owner=?" else "owner=? AND device=?"
        val args = if (onlyDevice == null) arrayOf(owner) else arrayOf(owner, onlyDevice)
        fun ids(table: String) = readableDatabase.rawQuery("SELECT id FROM $table WHERE $selection", args).use { cursor ->
            buildSet { while (cursor.moveToNext()) add(cursor.getString(0)) }
        }
        // Diagnostics belong to an account, not a device. Unlinking never clears them.
        val diagnostics = if (onlyDevice == null) ids("diagnostics") else emptySet()
        return PendingDiscardSnapshot(owner, ids("outbox"), diagnostics, onlyDevice)
    }
    internal fun discardConfirmed(snapshot: PendingDiscardSnapshot): Boolean {
        val db = writableDatabase
        db.beginTransaction()
        try {
            // A changed count or replaced row requires a new confirmation, including same-count changes.
            if (pendingDiscardSnapshot(snapshot.owner, snapshot.onlyDevice) != snapshot) return false
            if (snapshot.onlyDevice != null) {
                db.delete("outbox", "owner=? AND device=?", arrayOf(snapshot.owner, snapshot.onlyDevice))
            } else {
                db.delete("outbox", "owner=?", arrayOf(snapshot.owner))
                db.delete("diagnostics", "owner=?", arrayOf(snapshot.owner))
            }
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        SyncUiUpdates.changed()
        return true
    }
    fun discardEpoch(owner: String, epoch: Int) {
        readableDatabase.rawQuery("SELECT id,payload FROM outbox WHERE owner=?", arrayOf(owner)).use { cursor ->
            val ids = buildList { while (cursor.moveToNext()) if ((runCatching { JSONObject(cursor.getString(1)).optInt("recording_epoch") }.getOrNull() ?: 0) < epoch) add(cursor.getString(0)) }
            ids.forEach { quarantine(it, "recording_epoch_changed") }
        }
    }
    fun discardDeleted(owner: String, markers: org.json.JSONArray) {
        readableDatabase.rawQuery("SELECT id,payload FROM outbox WHERE owner=?", arrayOf(owner)).use { cursor ->
            val ids = buildList { while (cursor.moveToNext()) if (deleted(JSONObject(cursor.getString(1)), markers)) add(cursor.getString(0)) }
            ids.forEach { quarantine(it, "article_deleted") }
        }
    }
    fun deleted(event: JSONObject, markers: org.json.JSONArray): Boolean {
        for (i in 0 until markers.length()) {
            val marker = markers.getJSONObject(i)
            if (event.optString("article_id") == marker.getString("article_id") && java.time.Instant.parse(event.getString("session_started_at")) <= java.time.Instant.parse(marker.getString("deleted_before"))) return true
        }
        return false
    }
    fun expire() { quarantineWhere("created<?", arrayOf((System.currentTimeMillis() - 7L * 86_400_000L).toString()), "expired_7_days") }
}
