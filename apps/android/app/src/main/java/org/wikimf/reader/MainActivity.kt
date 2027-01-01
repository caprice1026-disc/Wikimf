package org.wikimf.reader

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.webkit.*
import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.*
import org.json.JSONObject
import org.json.JSONTokener
import java.util.UUID

// Reader chrome stays light. Wikipedia controls the document's own colors.
internal val ReaderColors = lightColorScheme(
    primary = Color(0xFF156A4D), onPrimary = Color.White,
    primaryContainer = Color(0xFFD9F2E5), onPrimaryContainer = Color(0xFF103F30),
    secondary = Color(0xFF376652), onSecondary = Color.White,
    secondaryContainer = Color(0xFFD9F2E5), onSecondaryContainer = Color(0xFF103F30),
    background = Color(0xFFFAFCF9), onBackground = Color(0xFF182720),
    surface = Color(0xFFFAFCF9), onSurface = Color(0xFF182720),
    surfaceTint = Color(0xFF156A4D), surfaceVariant = Color(0xFFEBF4ED),
    onSurfaceVariant = Color(0xFF3C5046), outline = Color(0xFF65776D),
    surfaceContainer = Color(0xFFF0F6F1), surfaceContainerHigh = Color(0xFFF0F6F1),
    surfaceContainerHighest = Color(0xFFE7F0E9), error = Color(0xFFA32625)
)

@Composable
private fun HistoryArrow(back: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val name = if (back) "戻る" else "進む"
    IconButton(onClick, Modifier.size(48.dp).semantics { contentDescription = name }, enabled = enabled) {
        val ink = LocalContentColor.current
        androidx.compose.foundation.Canvas(Modifier.size(24.dp)) {
            val step = size.width * (if (back) 0.15f else -0.15f)
            val tip = center.copy(x = center.x - step)
            for (dy in listOf(-1f, 1f)) {
                drawLine(ink, tip, center.copy(x = center.x + step, y = center.y + size.height * 0.3f * dy), 2.dp.toPx())
            }
        }
    }
}

class MainActivity : ComponentActivity() {
    internal val login get() = (application as ReaderApplication).login
    private lateinit var reader: ReaderController
    private var foreground by mutableStateOf(false)
    private var resumeCount by mutableIntStateOf(0)
    private var focused by mutableStateOf(false)
    private var savedWebView: Bundle? = null
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The Reader uses a light Material theme, including under the system bars.
        val lightBar = SystemBarStyle.light(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = lightBar, navigationBarStyle = lightBar)
        savedWebView = savedInstanceState?.getBundle("reader")
        setContent { MaterialTheme(colorScheme = ReaderColors) { App() } }
    }
    override fun onResume() {
        super.onResume()
        resumeCount++
        foreground = true
        if (::reader.isInitialized) { reader.webView?.onResume(); reader.activeChanged() }
    }
    override fun onPause() { foreground = false; if (::reader.isInitialized) { reader.activeChanged(); reader.webView?.onPause() }; super.onPause() }
    override fun onWindowFocusChanged(hasFocus: Boolean) { super.onWindowFocusChanged(hasFocus); focused = hasFocus; if (::reader.isInitialized) reader.activeChanged() }
    override fun onSaveInstanceState(outState: Bundle) { if (::reader.isInitialized) reader.webView?.let { val state = Bundle(); it.saveState(state); outState.putBundle("reader", state) }; super.onSaveInstanceState(outState) }
    override fun onDestroy() { if (::reader.isInitialized) reader.destroy(); super.onDestroy() }

    @Composable private fun App() {
        val settings = remember { Settings(applicationContext) }
        val deviceLogin = login
        val store = remember { LocalStore(applicationContext) }
        val scope = rememberCoroutineScope()
        var tab by rememberSaveable { mutableStateOf("reader") }
        var search by rememberSaveable { mutableStateOf(false) }
        var menu by remember { mutableStateOf(false) }
        var external by remember { mutableStateOf<String?>(null) }
        var unlinkDeviceId by remember { mutableStateOf<String?>(null) }
        var message by remember { mutableStateOf<String?>(null) }
        var tick by remember { mutableIntStateOf(0) }
        var renderGeneration by remember { mutableIntStateOf(0) }
        val device = remember(tick) { settings.device() }
        val owner = device?.userId ?: "guest"
        val dashboard = settings.dashboardOrigin
        // A quick browser round trip may pause and resume between two Compose frames.
        LaunchedEffect(device?.deviceId, foreground, resumeCount) {
            if (foreground && device != null) {
                // Recheck both opt-in and opt-out on return, even if a worker is in backoff.
                var finished = false
                try {
                    finished = SyncEngine(applicationContext).sync()
                } finally {
                    if (!finished) SyncEngine.schedule(applicationContext)
                }
            }
        }
        LaunchedEffect(settings.apiUrl, foreground) { if (foreground) { Api(settings).refreshDashboardOrigin(); tick++ } }
        val controller = remember {
            ReaderController(this, settings, store, scope,
                active = { foreground && focused && tab == "reader" && !search && external == null && unlinkDeviceId == null && message == null && !menu },
                external = { external = it }, message = { message = it }, changed = { tick++ })
        }
        reader = controller
        DisposableEffect(controller) {
            val unsubscribe = settings.observeControl { controller.activeChanged(); tick++ }
            onDispose { unsubscribe() }
        }
        LaunchedEffect(tab, search, external, unlinkDeviceId, menu, message, foreground, focused, tick) { controller.activeChanged() }
        BackHandler(search || tab == "account" || controller.canBack) {
            when { search -> search = false; tab == "account" -> tab = "reader"; controller.canBack -> controller.webView?.goBack() }
        }
        fun openBrowser(url: String) {
            controller.activeChanged(false)
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                .onSuccess {
                    // Settings can change in the browser. Don't record against a stale opt-in.
                    if (device != null && dashboard != null && url.startsWith("$dashboard/")) settings.recheckControl(device)
                }
                .onFailure { message = "ブラウザを開けませんでした。" }
        }
        fun openArticle(hit: HistoryEntry, searched: Boolean) {
            if (searched) settings.rememberArticle(store, owner, "searched", hit)
            search = false; tab = "reader"; controller.webView?.loadUrl(hit.url)
        }
        Scaffold(bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = tab == "reader",
                    onClick = { tab = "reader"; search = false },
                    icon = { Icon(painterResource(R.drawable.ic_reader), contentDescription = null) },
                    label = { Text("読む") }
                )
                NavigationBarItem(
                    selected = tab == "account",
                    onClick = { tab = "account"; search = false },
                    icon = { Icon(painterResource(R.drawable.ic_account), contentDescription = null) },
                    label = { Text("アカウント") }
                )
            }
        }) { padding ->
            Column(Modifier.fillMaxSize().padding(padding)) {
                if (tab == "reader" && !search) Row(
                    Modifier.fillMaxWidth().padding(horizontal = 4.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    HistoryArrow(back = true, enabled = controller.canBack) { controller.webView?.goBack() }
                    HistoryArrow(back = false, enabled = controller.canForward) { controller.webView?.goForward() }
                    FilledTonalButton(
                        onClick = {
                            settings.language = UrlPolicy.wiki(controller.url) ?: settings.language
                            search = true
                        },
                        modifier = Modifier.heightIn(min = 48.dp),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp)
                    ) { Text("検索") }
                    Box {
                        TextButton(onClick = { menu = true }, modifier = Modifier.heightIn(min = 48.dp),
                            contentPadding = PaddingValues(horizontal = 4.dp)) { Text("メニュー") }
                        DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                            DropdownMenuItem(text = { Text("Wikipediaのホームへ") }, enabled = controller.webView != null, onClick = { menu = false; controller.goHome() })
                            DropdownMenuItem(text = { Text("再読み込み") }, onClick = { menu = false; if (controller.crashed) { renderGeneration++; controller.crashed = false } else controller.webView?.reload() })
                            DropdownMenuItem(text = { Text("ブラウザで開く") }, onClick = { menu = false; external = controller.url })
                            DropdownMenuItem(text = { Text("URLを共有") }, onClick = { menu = false; startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, controller.url), "URLを共有")) })
                            DropdownMenuItem(text = { Text("読書記録を確認・削除") }, enabled = dashboard != null, onClick = { menu = false; dashboard?.let { openBrowser(DashboardUrls.article(it, controller.articleId)) } })
                            if (device != null) DropdownMenuItem(
                                text = { Text(if (settings.recordingStopped) "記録と同期を再開" else "記録と同期を一時停止") },
                                onClick = {
                                    menu = false
                                    settings.pauseRecording(device, !settings.recordingStopped)
                                    if (!settings.recordingStopped) SyncEngine.schedule(applicationContext)
                                    tick++
                                })
                        }
                    }
                }
                val readerStatus = if (device == null && settings.status == RELINK_REQUIRED) RELINK_REQUIRED else controller.status
                if (tab == "reader" && !search && readerStatus.isNotBlank()) {
                    Surface(color = MaterialTheme.colorScheme.surfaceVariant, modifier = Modifier.fillMaxWidth()) {
                        Text(
                            readerStatus, Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                            style = MaterialTheme.typography.bodyMedium
                        )
                    }
                }
                if (tab == "reader" && !search && controller.stateLabel.isNotBlank()) Text(controller.stateLabel, Modifier.padding(horizontal = 12.dp, vertical = 4.dp), style = MaterialTheme.typography.bodySmall)
                // A WebView can paint outside its Compose bounds and cover the toolbar.
                Box(Modifier.weight(1f).clipToBounds()) {
                    key(renderGeneration) {
                        AndroidView(
                            factory = { controller.create(savedWebView.also { savedWebView = null }) },
                            update = { it.visibility = if (tab == "reader" && !search) View.VISIBLE else View.INVISIBLE },
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                    if (search) SearchScreen(settings, store, owner, scope, onClose = { search = false }, onChoose = { openArticle(it, true) }, onExternal = { external = it })
                    else if (tab == "account") AccountScreen(applicationContext, settings, store, device, deviceLogin, openBrowser = ::openBrowser, changed = { tick++ }, logout = { unlinkDeviceId = device?.deviceId })
                    else if (controller.crashed) TextButton(onClick = { controller.crashed = false; renderGeneration++ }) { Text("記事を表示できません。もう一度読み込む") }
                }
            }
        }
        external?.let { url ->
            ExternalLinkDialog(url, onOpen = { target -> external = null; openBrowser(target) }, onCancel = { external = null })
        }
        LaunchedEffect(device?.deviceId) {
            if (unlinkDeviceId != device?.deviceId) unlinkDeviceId = null
        }
        if (device != null && unlinkDeviceId == device.deviceId) {
            UnlinkDialog(
                settings, store, device,
                sync = { SyncEngine(applicationContext).sync() },
                onUnlinked = {
                    controller.stop("logout")
                    unlinkDeviceId = null
                    tick++
                },
                onCancel = { unlinkDeviceId = null }
            )
        }
        message?.let { value -> AlertDialog(onDismissRequest = { message = null }, title = { Text("wikimf") }, text = { Text(value) }, confirmButton = { TextButton(onClick = { message = null }) { Text("閉じる") } }) }
        DisposableEffect(Unit) { onDispose { store.close() } }
    }
}

@Composable
private fun SearchControls(
    input: TextFieldValue,
    language: String,
    onInput: (TextFieldValue) -> Unit,
    onSearch: () -> Unit,
    onLanguage: (String) -> Unit,
    onClose: () -> Unit
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        HistoryArrow(back = true, enabled = true, onClick = onClose)
        OutlinedTextField(
            value = input,
            onValueChange = onInput,
            label = { Text("検索語") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onSearch() }),
            modifier = Modifier.weight(1f),
            trailingIcon = {
                IconButton(onClick = { onInput(TextFieldValue("")) }, modifier = Modifier.size(48.dp)) {
                    Text("×", Modifier.clearAndSetSemantics { contentDescription = "検索語を消去" })
                }
            }
        )
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf("jawiki" to "日本語", "enwiki" to "英語").forEach { (wiki, name) ->
            val selected = language == wiki
            FilterChip(
                selected = selected,
                onClick = { onLanguage(wiki) },
                label = { Text(name) },
                leadingIcon = if (selected) ({ Text("✓", Modifier.clearAndSetSemantics {}) }) else null
            )
        }
    }
    val edition = if (language == "jawiki") "日本語版" else "英語版"
    Text("${edition}を検索", style = MaterialTheme.typography.titleSmall)
    if (input.text.isBlank()) {
        Text("検索候補を表示するため、入力した言葉をWikipediaに送ります。検索語は端末に保存しません。",
            style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun SearchScreen(
    settings: Settings, store: LocalStore, owner: String, scope: CoroutineScope,
    onClose: () -> Unit, onChoose: (HistoryEntry) -> Unit, onExternal: (String) -> Unit
) {
    var input by remember { mutableStateOf(TextFieldValue("")) }
    var language by remember { mutableStateOf(settings.language) }
    var full by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var hits by remember { mutableStateOf(emptyList<HistoryEntry>()) }
    var historyGeneration by remember { mutableIntStateOf(0) }
    val gate = remember { SearchGate() }
    var requestJob by remember { mutableStateOf<Job?>(null) }
    fun request(immediate: Boolean = false) {
        requestJob?.cancel()
        val request = gate.next(language, input.text, full)
        if (input.composition != null || request.query.isEmpty()) {
            gate.cancel()
            loading = false
            error = null
            hits = emptyList()
            return
        }
        requestJob = scope.launch {
            if (!immediate) delay(300)
            if (!gate.current(request)) return@launch
            loading = true; error = null
            try {
                val result = Api(settings).search(request.language, request.query, request.full)
                if (gate.current(request)) { hits = result; loading = false }
            } catch (failure: Exception) {
                if (failure is CancellationException) throw failure
                if (gate.current(request)) {
                    error = when {
                        failure !is ApiFailure -> "接続できません。通信環境を確認してください。"
                        failure.code == 429 -> "検索回数が上限に達しました。少し待ってからもう一度お試しください。"
                        else -> "Wikipediaで検索できませんでした（${failure.code}）。"
                    }
                    loading = false
                    hits = emptyList()
                }
            }
        }
    }
    LaunchedEffect(input, language) { request() }
    DisposableEffect(Unit) { onDispose { requestJob?.cancel(); gate.cancel() } }
    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.padding(12.dp)) {
            SearchControls(
                input, language,
                onInput = {
                    input = it
                    full = false
                    if (it.text.isEmpty()) {
                        gate.cancel()
                        requestJob?.cancel()
                    }
                },
                onSearch = { full = true; request(true) },
                onLanguage = { language = it; settings.language = it },
                onClose = onClose
            )
            if (input.text.isBlank()) {
                val viewed = remember(owner, language, historyGeneration) { store.history(owner, "viewed", language) }
                val searched = remember(owner, language, historyGeneration) { store.history(owner, "searched", language) }
                LazyColumn {
                    if (!settings.savesHistory(owner)) item {
                        Text("履歴を残すには「アカウント」で「端末内の記事履歴を保存」をオンにしてください。",
                            Modifier.padding(vertical = 12.dp), style = MaterialTheme.typography.bodyMedium)
                    } else if (viewed.isEmpty() && searched.isEmpty()) item {
                        Text("記事を開くと、この言語の履歴がここに表示されます。", Modifier.padding(vertical = 12.dp))
                    }
                    listOf("最近見た記事" to viewed, "検索結果から開いた記事" to searched).forEach { (label, entries) ->
                        if (entries.isEmpty()) return@forEach
                        item { Text(label, Modifier.padding(vertical = 12.dp), style = MaterialTheme.typography.titleMedium) }
                        items(entries) { hit ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                TextButton(onClick = { onChoose(hit) }, modifier = Modifier.weight(1f)) { Text(hit.title) }
                                TextButton(onClick = {
                                    store.removeHistory(owner, hit.url)
                                    historyGeneration++
                                }) { Text("削除") }
                            }
                        }
                    }
                }
            } else {
                Text(if (full) "本文を含む検索結果" else "タイトル候補", Modifier.padding(vertical = 8.dp), style = MaterialTheme.typography.titleMedium)
                if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
                if (error != null) {
                    Text(error.orEmpty())
                    TextButton(onClick = { request(true) }) { Text("再試行") }
                    TextButton(onClick = {
                        val wiki = if (language == "jawiki") "ja" else "en"
                        val query = java.net.URLEncoder.encode(input.text.trim(), "UTF-8")
                        onExternal("https://${wiki}.wikipedia.org/w/index.php?search=$query")
                    }) { Text("ブラウザでWikipediaを検索") }
                } else if (!loading && hits.isEmpty() && input.composition == null) {
                    Text("結果はありません")
                }
                LazyColumn(Modifier.weight(1f)) {
                    items(hits) { hit ->
                        TextButton(onClick = { onChoose(hit) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                            Column(Modifier.fillMaxWidth()) {
                                Text(hit.title)
                                hit.description?.let { Text(it, maxLines = 2, style = MaterialTheme.typography.bodySmall) }
                            }
                        }
                    }
                    if (!full) item {
                        TextButton(onClick = { full = true; request(true) }, modifier = Modifier.fillMaxWidth()) {
                            Text("「${input.text.trim()}」で本文も検索する")
                        }
                    }
                }
            }
        }
    }
}

internal class ReaderController(
    private val activity: MainActivity, private val settings: Settings, private val store: LocalStore,
    private val scope: CoroutineScope, private val active: () -> Boolean,
    private val external: (String) -> Unit, private val message: (String) -> Unit, private val changed: () -> Unit
) {
    var webView: WebView? = null
    var canBack by mutableStateOf(false)
    var canForward by mutableStateOf(false)
    private var issue by mutableStateOf("")
    private var recordingNotice by mutableStateOf("")
    val status: String get() = issue.ifBlank { recordingNotice }
    private var historyOwner: String? = null
    private var queueFull = false
    var stateLabel by mutableStateOf("")
    var crashed by mutableStateOf(false)
    var url: String = ""
    var articleId: String? = null
    private var article: JSONObject? = null
    private var articleDevice: LinkedDevice? = null
    private val guard = BridgeGuard()
    private var bridgeEnabled = false
    private var contextStarted = false
    private var hostActive = false
    private var sessionDevice: LinkedDevice? = null
    private var sessionEpoch = 0
    private var sessionStartedAt = 0L
    private var deletionResumeJob: Job? = null
    private var pageReady = false
    private var domEligible = false
    private var domPageId = 0L
    private var pageGeneration = 0
    private var resolveJob: Job? = null
    private fun route(url: String, gesture: Boolean): Boolean = when (UrlPolicy.classify(url)) {
        UrlPolicy.Destination.READER -> false
        UrlPolicy.Destination.EXTERNAL -> { if (gesture) external(url); true }
        UrlPolicy.Destination.REJECT -> { if (gesture) message("この種類のリンクは開けません"); true }
    }
    @SuppressLint("SetJavaScriptEnabled")
    fun create(state: Bundle?): WebView {
        return WebView(activity).apply {
            webView = this
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.setSupportMultipleWindows(true)
            settings.javaScriptCanOpenWindowsAutomatically = false
            isFocusable = true
            isFocusableInTouchMode = true
            WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
            bridgeEnabled = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) WebViewCompat.addWebMessageListener(this, "WikimfObservation", UrlPolicy.origins) { view, msg, origin, mainFrame, _ ->
                if (view !== webView) return@addWebMessageListener
                val payload = msg.data ?: return@addWebMessageListener
                if (!SecurityPolicy.acceptsBridge(origin.toString(), mainFrame, payload.toByteArray().size, view.url ?: "")) return@addWebMessageListener
                val event = runCatching { JSONObject(payload) }.getOrNull() ?: return@addWebMessageListener
                if (event.optString("kind") == "document_changed") {
                    stop("document_changed")
                    if (active()) start()
                    return@addWebMessageListener
                }
                val device = sessionDevice ?: return@addWebMessageListener
                val accepted = this@ReaderController.settings.recordingLocked {
                    if (!contextStarted || this@ReaderController.settings.device() != device || this@ReaderController.settings.epoch != sessionEpoch || !this@ReaderController.settings.cloudConsent || !this@ReaderController.settings.serverEnabled || !guard.accepts(event, System.currentTimeMillis())) return@recordingLocked null
                    event.put("source", "android_reader").put("device_id", device.deviceId).put("recording_epoch", sessionEpoch)
                    val currentArticle = article
                    val cutoff = this@ReaderController.settings.deletionCutoff(currentArticle?.optString("article_id"))
                    if (cutoff != null && java.time.Instant.parse(event.getString("session_started_at")).toEpochMilli() <= cutoff) return@recordingLocked null
                    if (currentArticle != null) event.put("article_id", currentArticle.getString("article_id")).put("wiki", currentArticle.getString("wiki")).put("page_id", currentArticle.getLong("page_id"))
                    store.enqueue(device, event, if (currentArticle == null) this@ReaderController.url.substringBefore('#') else null)
                } ?: return@addWebMessageListener
                if (!accepted) {
                    queueFull = true
                    this@ReaderController.settings.paused = true
                    activeChanged(false)
                }
                else SyncEngine.schedule(activity.applicationContext)
                if (event.getString("type") != "session.opened" && article != null) refreshState()
                changed()
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = if (request.isForMainFrame) route(request.url.toString(), request.hasGesture()) else false
                override fun onPageStarted(view: WebView, nextUrl: String?, favicon: Bitmap?) {
                    if (view !== webView) return
                    stop("navigate")
                    historyOwner = this@ReaderController.settings.historyOwnerAtNavigation()
                    pageReady = false
                    domEligible = false
                    domPageId = 0
                    resolveJob?.cancel()
                    pageGeneration++
                    article = null
                    articleDevice = null
                    articleId = null
                    stateLabel = ""
                    issue = ""
                    this@ReaderController.url = nextUrl ?: ""
                    history(view)
                }
                override fun onPageFinished(view: WebView, nextUrl: String?) {
                    if (view !== webView) return
                    this@ReaderController.url = nextUrl ?: ""; history(view)
                    if (UrlPolicy.classify(this@ReaderController.url) != UrlPolicy.Destination.READER) { stop("navigate"); view.stopLoading(); return }
                    pageReady = true
                    val generation = pageGeneration
                    view.evaluateJavascript("JSON.stringify({id:window.mw?.config?.get('wgArticleId')||0,ns:window.mw?.config?.get('wgNamespaceNumber'),title:window.mw?.config?.get('wgTitle')||document.title,disambiguation:!!document.querySelector('.disambig, #disambigbox')})") { raw ->
                        val metadata = runCatching { JSONObject(JSONTokener(raw).nextValue() as String) }.getOrNull() ?: return@evaluateJavascript
                        if (view !== webView || generation != pageGeneration || metadata.optInt("ns", -1) != 0 || metadata.optBoolean("disambiguation") || !UrlPolicy.measurable(this@ReaderController.url)) return@evaluateJavascript
                        domEligible = true; domPageId = metadata.optLong("id")
                        val address = this@ReaderController.url
                        val entry = HistoryEntry(UrlPolicy.wiki(address)!!, "", metadata.getString("title"),
                            metadata.optLong("id").takeIf { it > 0 }, address)
                        this@ReaderController.settings.rememberArticle(store, historyOwner, "viewed", entry)
                        resolveJob = scope.launch {
                            if (!active() || this@ReaderController.settings.paused || !this@ReaderController.settings.cloudConsent || !this@ReaderController.settings.serverEnabled || this@ReaderController.settings.device() == null) return@launch
                            val device = this@ReaderController.settings.device() ?: return@launch
                            val frameUrl = this@ReaderController.url
                            val resolved = try { Api(this@ReaderController.settings).resolveArticle(store, frameUrl, device) }
                            catch (cancelled: CancellationException) { throw cancelled }
                            catch (_: Exception) { null }
                            if (generation != pageGeneration || this@ReaderController.settings.device() != device || !active() || this@ReaderController.settings.paused) return@launch
                            article = resolved; articleDevice = device
                            articleId = article?.optString("article_id")
                            refreshState()
                            if (article?.optBoolean("trackable") == false) { issue = "このページは読書記録に含まれません。"; return@launch }
                            if (article == null) articleId = null
                            start(metadata.optLong("id"))
                        }
                    }
                    if (!bridgeEnabled) issue = "この端末では読書を記録できません。記事は引き続き読めます。"
                }
                override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) { history(view) }
                override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: android.net.http.SslError) { handler.cancel(); issue = "安全な接続を確認できませんでした" }
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { stop("pause"); resolveJob?.cancel(); deletionResumeJob?.cancel(); pageGeneration++; pageReady = false; domEligible = false; crashed = true; view.destroy(); webView = null; changed(); return true }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, result: android.os.Message): Boolean {
                    if (!isUserGesture) return false
                    val child = WebView(activity)
                    child.webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(temp: WebView, request: WebResourceRequest): Boolean { val target = request.url.toString(); if (UrlPolicy.classify(target) == UrlPolicy.Destination.READER) view.loadUrl(target) else route(target, true); temp.destroy(); return true }
                    }
                    (result.obj as WebView.WebViewTransport).webView = child; result.sendToTarget(); return true
                }
            }
            if (state == null || restoreState(state) == null) loadUrl(UrlPolicy.initialUrl(this@ReaderController.url, this@ReaderController.settings.language))
        }
    }
    private fun history(view: WebView) { canBack = view.canGoBack(); canForward = view.canGoForward(); changed() }
    private fun refreshState() {
        val id = articleId ?: return
        val device = settings.device() ?: return
        val generation = pageGeneration
        scope.launch {
            val record = try { Api(settings).request("/me/articles/$id", device = device) }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { return@launch }
            if (generation != pageGeneration || settings.device() != device || articleId != id) return@launch
            val state = when (record.getString("effective_state")) { "completed" -> "読了"; "partial" -> "途中まで読んだ"; else -> "閲覧" }
            val evidence = if (record.optString("evidence") == "self_reported") "自分で設定" else "推定"
            stateLabel = "$state（$evidence）"
        }
    }
    fun activeChanged(force: Boolean? = null) {
        if (!(force ?: active()) || settings.paused || !settings.cloudConsent || !settings.serverEnabled || settings.device() == null) resolveJob?.cancel()
        if (articleDevice != null && articleDevice != settings.device()) { resolveJob?.cancel(); article = null; articleId = null; articleDevice = null; stateLabel = "" }
        if (contextStarted && (settings.device() != sessionDevice || settings.epoch != sessionEpoch)) { stop("logout"); stateLabel = "" }
        val cutoff = settings.deletionCutoff(articleId)
        if (contextStarted && cutoff != null && sessionStartedAt <= cutoff) { stop("pause"); stateLabel = "" }
        if (cutoff != null && System.currentTimeMillis() <= cutoff) {
            deletionResumeJob?.cancel()
            deletionResumeJob = scope.launch { delay(cutoff - System.currentTimeMillis() + 1); activeChanged() }
            recordingNotice = "削除した履歴を再送しないよう、一時的に記録を止めています。"
            return
        }
        val enabled = (force ?: active()) && settings.cloudConsent && settings.serverEnabled && !settings.paused && settings.device() != null
        if (enabled && contextStarted && articleId == null && pageReady && domEligible && resolveJob?.isActive != true) {
            // Recover an offline fallback before continuing an unidentified session.
            val device = settings.device() ?: return
            val generation = pageGeneration
            val frameUrl = url
            resolveJob = scope.launch {
                val resolved = try { Api(settings).resolveArticle(store, frameUrl, device) }
                catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { return@launch }
                if (generation != pageGeneration || settings.device() != device || !active() || settings.paused) return@launch
                stop("document_changed")
                article = resolved; articleDevice = device; articleId = resolved.optString("article_id")
                refreshState()
                if (resolved.optBoolean("trackable")) start(domPageId)
                else issue = "このページは読書記録に含まれません。"
            }
        }
        if (!enabled && hostActive) { hostActive = false; webView?.evaluateJavascript("window.WKMF_NATIVE?.setActive(false)", null) }
        else if (enabled && contextStarted && !hostActive) { hostActive = true; webView?.requestFocus(); webView?.evaluateJavascript("window.WKMF_NATIVE?.setActive(true)", null) }
        else if (enabled && pageReady && domEligible && resolveJob?.isActive != true && article?.optBoolean("trackable") != false) start(domPageId)
        if (!settings.paused) queueFull = false
        if (bridgeEnabled) recordingNotice = when {
            queueFull -> "未送信の記録が上限に達したため、新しい記録を停止しました。"
            enabled -> ""
            settings.cloudConsent && !settings.controlKnown -> "Webの記録設定を確認しています…"
            else -> recordingStatusMessage(settings.device() != null, settings.cloudConsent, settings.serverEnabled, settings.paused)
        }
    }
    private fun start(fallbackPageId: Long = domPageId) {
        if (contextStarted || !pageReady || !bridgeEnabled || !active() || !settings.cloudConsent || !settings.serverEnabled || settings.paused || !UrlPolicy.measurable(url)) return
        val device = settings.device() ?: return
        val cutoff = settings.deletionCutoff(articleId)
        if (cutoff != null && System.currentTimeMillis() <= cutoff) { activeChanged(); return }
        sessionDevice = device
        sessionEpoch = settings.epoch
        sessionStartedAt = System.currentTimeMillis()
        val session = guard.reset()
        val descriptor = article ?: JSONObject().put("article_id", JSONObject.NULL).put("wiki", UrlPolicy.wiki(url)).put("page_id", fallbackPageId)
        val context = JSONObject().put("article", descriptor).put("deviceId", device.deviceId).put("source", "android_reader").put("epoch", settings.epoch).put("sessionId", session).put("active", true)
        val bundle = runCatching { activity.assets.open("android-tracker.js").bufferedReader().use { it.readText() } }.getOrElse { issue = "読書を記録できません。記事は引き続き読めます。"; return }
        contextStarted = true
        hostActive = true
        webView?.requestFocus()
        webView?.evaluateJavascript("window.WKMF_CONTEXT=$context;\n$bundle", null)
        recordingNotice = ""
    }
    fun goHome() {
        val view = webView ?: return
        val generation = pageGeneration
        val home = UrlPolicy.initialUrl("", UrlPolicy.wiki(url) ?: settings.language)
        // Flush sampled activity while the old document/binding is still current.
        // loadUrl then uses the usual navigation lifecycle and keeps back history.
        view.evaluateJavascript("window.WKMF_NATIVE?.setActive(false)") {
            if (view === webView && generation == pageGeneration) view.loadUrl(home)
        }
    }
    fun stop(reason: String) { webView?.evaluateJavascript("window.WKMF_NATIVE?.stop(${JSONObject.quote(reason)})", null); contextStarted = false; hostActive = false }
    fun destroy() { stop("pause"); pageGeneration++; pageReady = false; domEligible = false; resolveJob?.cancel(); deletionResumeJob?.cancel(); webView?.destroy(); webView = null }
}
