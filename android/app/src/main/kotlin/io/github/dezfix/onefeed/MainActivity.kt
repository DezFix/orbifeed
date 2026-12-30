package io.github.dezfix.onefeed

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.util.Log
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.chaquo.python.PyObject
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom
import java.util.concurrent.Executors

@SuppressLint("SetJavaScriptEnabled")
class MainActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor() // порядок ответов важен, поэтому поток один
    private lateinit var root: FrameLayout
    private lateinit var ui: WebView
    private lateinit var core: PyObject
    private lateinit var blocker: Blocker
    private lateinit var captureJs: String
    private var origin = ""
    @Volatile private var nets: Map<String, Net> = emptyMap()
    @Volatile private var prefs = Prefs()
    private val feedPages = HashMap<String, NetPage>()
    private val postPages = HashMap<String, NetPage>()
    private val likes = HashMap<String, ArrayDeque<Pair<JSONObject, Boolean>>>()
    private var panel: Panel? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        root = FrameLayout(this)
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val i = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(i.left, i.top, i.right, i.bottom)
            WindowInsetsCompat.CONSUMED
        }
        look()
        blocker = Blocker(applicationContext)
        captureJs = assets.open("capture.js").bufferedReader().readText()
        ui = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.allowFileAccess = false
            webViewClient = UiClient()
            addJavascriptInterface(Bridge(), "Native")
        }
        root.addView(ui, FrameLayout.LayoutParams(-1, -1))
        worker.execute {
            try {
                if (!Python.isStarted()) Python.start(AndroidPlatform(applicationContext))
                core = Python.getInstance().getModule("core.server")
                val key = ByteArray(24).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
                val port = core.callAttr("start", filesDir.path, key).toInt()
                val list = JSONArray(core.callAttr("nets_json").toString())
                nets = List(list.length()) { Net(list.getJSONObject(it)) }.associateBy { it.id }
                origin = "http://127.0.0.1:$port"
                runOnUiThread { ui.loadUrl("$origin/open?key=$key") }
            } catch (e: Exception) {
                Log.e(TAG, "start failed", e)
                runOnUiThread { fail("Приложение не запустилось: ${e.message}") }
            }
        }
    }

    private fun fail(text: String) {
        root.addView(TextView(this).apply { this.text = text; textSize = 16f; setTextColor(Color.BLACK); setBackgroundColor(Color.WHITE); setPadding(48, 96, 48, 48) }, FrameLayout.LayoutParams(-1, -1))
    }

    private fun look() {
        val dark = prefs.dark
        root.setBackgroundColor(if (dark) Color.rgb(0x1a, 0x27, 0x31) else Color.WHITE)
        WindowCompat.getInsetsController(window, root).apply { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark }
        if (prefs.hide) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    private fun tell(event: String, data: JSONObject) = runOnUiThread { ui.evaluateJavascript("window.onNative?.(${JSONObject.quote(event)}, $data)", null) }

    private fun logins() = JSONObject().apply { nets.values.forEach { put(it.id, it.loggedIn()) } }

    // ---------- Скрытые страницы ----------
    private fun page(store: HashMap<String, NetPage>, id: String): NetPage = store.getOrPut(id) {
        NetPage(this, nets.getValue(id), captureJs, ::caught).also { root.addView(it.web, 0, FrameLayout.LayoutParams(-1, -1)) }
    }

    private fun caught(from: NetPage, c: Caught) {
        val feed = from.feed
        val post = from.post
        worker.execute {
            val count = try { core.callAttr("ingest", from.net.id, c.url, c.page, feed, post, c.body).toInt() } catch (e: Exception) { Log.w(TAG, "ingest failed: ${e.javaClass.simpleName}"); 0 }
            if (count == 0) return@execute
            if (post.isNotEmpty()) tell("thread", JSONObject().put("post", post))
            else {
                val real = core.callAttr("feed_of", from.net.id, c.url, c.page, feed).toString()
                tell("feed", JSONObject().put("net", from.net.id).put("feed", real).put("count", count))
                if (real == feed) runOnUiThread { from.cancel(); status(from.net.id, feed, "done") }
            }
        }
    }

    private fun status(net: String, feed: String, state: String) = tell("status", JSONObject().put("net", net).put("feed", feed).put("state", state))

    private fun refresh(feed: String, id: String) {
        val net = nets[id] ?: return
        if (!net.loggedIn()) { tell("logins", logins()); status(id, feed, "login"); return }
        if (!NetPage.supported()) return status(id, feed, "timeout")
        val p = page(feedPages, id)
        p.feed = feed
        val job = p.start(net.feedUrl(feed))
        if (net.prepareJs.isNotEmpty()) p.poll(job, "(${net.prepareJs})(${JSONObject.quote(feed)})", 40) {}
        p.after(job, 30_000) { status(id, feed, "timeout") }
    }

    private fun openPost(post: JSONObject) {
        val net = nets[post.getString("net")] ?: return
        val id = post.getString("id")
        val done = { ok: Boolean -> tell("threadDone", JSONObject().put("post", id).put("ok", ok)) }
        if (!net.loggedIn() || !NetPage.supported()) return done(false)
        val p = page(postPages, net.id)
        p.post = id
        val job = p.start(post.getString("url"))
        // Ответы приходят частями: через 4 секунды прокручиваем, через 12 считаем загрузку законченной
        p.after(job, 4_000) { p.web.evaluateJavascript(SCROLL, null) }
        p.after(job, 12_000) { done(true); nextLike(net) }
    }

    /** Лайки нажимаются на странице поста по одному. */
    private fun nextLike(net: Net) {
        val queue = likes[net.id] ?: return
        val (post, on) = queue.firstOrNull() ?: return
        val id = post.getString("id")
        val p = page(postPages, net.id)
        val same = p.post == id
        p.post = id
        val job = p.start(if (same) null else post.getString("url"))
        p.web.evaluateJavascript("window.__clicked = false", null)
        p.poll(job, "(${net.likeJs})(${JSONObject.quote(post.getString("key"))}, $on)", 40) { ok ->
            tell("liked", JSONObject().put("id", id).put("on", on).put("ok", ok))
            p.after(job, 1_500) { queue.removeFirstOrNull(); nextLike(net) }
        }
    }

    private fun post(id: String, action: (JSONObject) -> Unit) = worker.execute {
        val json = core.callAttr("post_info", id).toString()
        if (json.isNotEmpty()) runOnUiThread { action(JSONObject(json)) }
    }

    // ---------- Окно поверх ленты ----------
    private fun show(net: Net?, url: String, login: Boolean = false) {
        panel?.close()
        val p = Panel(this, net, blocker, { prefs }, { if (login && net!!.loggedIn() && panel === it) it.view.postDelayed({ if (panel === it) it.close() }, 1200) }) {
            panel?.let { root.removeView(it.view) }
            panel = null
            CookieManager.getInstance().flush()
            tell("logins", logins())
        }
        panel = p
        root.addView(p.view, FrameLayout.LayoutParams(-1, -1))
        p.open(url)
    }

    private fun openLink(url: String) {
        val uri = Uri.parse(url)
        if (uri.scheme != "https" && uri.scheme != "http") return
        val own = nets.values.firstOrNull { it.owns(url) }
        if (own != null) return show(own, url)
        if (prefs.inApp) return show(null, url)
        try { startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: Exception) { show(null, url) }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        panel?.let { return it.back() }
        ui.evaluateJavascript("window.onBack ? window.onBack() : false") { if (it != "true") moveTaskToBack(true) }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        super.onActivityResult(request, result, data)
        if (request == Panel.PICK_FILE) panel?.filePicked(result, data)
    }

    override fun onPause() { super.onPause(); CookieManager.getInstance().flush(); allPages().forEach { it.web.onPause() } }
    override fun onResume() { super.onResume(); allPages().forEach { it.web.onResume() } }
    override fun onDestroy() { allPages().forEach { it.cancel(); it.web.destroy() }; panel?.web?.destroy(); ui.destroy(); worker.shutdown(); super.onDestroy() }
    private fun allPages() = feedPages.values + postPages.values

    /** Команды от экранов. Доступны только странице ядра: в этом окне другие сайты не открываются. */
    inner class Bridge {
        private fun main(action: () -> Unit) = runOnUiThread(action)
        @JavascriptInterface fun logins(): String = this@MainActivity.logins().toString()
        @JavascriptInterface fun ready() { Log.i(TAG, "ui-ready") }
        @JavascriptInterface fun setPrefs(json: String) = main {
            val p = JSONObject(json)
            prefs = Prefs(p.optBoolean("adblock", true), p.optBoolean("https", true), p.optBoolean("forget", true), p.optString("openIn") != "system", p.optBoolean("hideApp"), p.optString("theme") == "dark")
            look()
        }
        @JavascriptInterface fun refresh(feed: String, ids: String) = main { ids.split(",").forEach { this@MainActivity.refresh(feed, it) } }
        @JavascriptInterface fun more(feed: String, ids: String) = main {
            ids.split(",").mapNotNull { feedPages[it] }.filter { it.feed == feed }.forEach { it.web.evaluateJavascript(SCROLL, null) }
        }
        @JavascriptInterface fun openPost(id: String) = post(id) { this@MainActivity.openPost(it) }
        @JavascriptInterface fun like(id: String, on: Boolean) = post(id) {
            val net = nets.getValue(it.getString("net"))
            val queue = likes.getOrPut(net.id) { ArrayDeque() }
            queue.addLast(it to on)
            if (queue.size == 1) nextLike(net)
        }
        @JavascriptInterface fun login(id: String) = main { nets[id]?.let { show(it, it.login, login = true) } }
        @JavascriptInterface fun logout(id: String) = main {
            listOf(feedPages, postPages).forEach { pages -> pages.remove(id)?.let { it.cancel(); root.removeView(it.web); it.web.destroy() } }
            likes.remove(id)
            nets[id]?.logout()
            root.postDelayed({ tell("logins", this@MainActivity.logins()) }, 400)
        }
        @JavascriptInterface fun open(url: String) = main { openLink(url) }
        @JavascriptInterface fun page(id: String, where: String) = main {
            nets[id]?.let { show(it, when { where == "notices" -> it.notices; where.startsWith("https://") && it.owns(where) -> where; else -> it.home }) }
        }
        @JavascriptInterface fun publish(id: String, text: String) = main { nets[id]?.let { show(it, it.publishUrl(text)) } }
        @JavascriptInterface fun reply(id: String) = post(id) { p -> nets[p.getString("net")]?.let { show(it, it.replyUrl(p.getString("key"), p.getString("url"))) } }
    }

    private inner class UiClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !request.url.toString().startsWith("$origin/")

        /** Картинки и видео Threads нельзя показать на чужой странице, поэтому их скачивает само приложение, без кук. */
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val host = request.url.host.orEmpty()
            if (request.url.scheme != "https" || MEDIA.none { host.endsWith(it) }) return null
            return try {
                val c = URL(request.url.toString()).openConnection() as HttpURLConnection
                c.connectTimeout = 15_000
                c.readTimeout = 30_000
                val type = c.contentType.orEmpty().substringBefore(";")
                if (c.responseCode != 200 || !(type.startsWith("image/") || type.startsWith("video/"))) { c.disconnect(); return empty() }
                WebResourceResponse(type, null, 200, "OK", mapOf("Cache-Control" to "max-age=86400"), c.inputStream)
            } catch (_: Exception) { empty() }
        }

        private fun empty() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), "".byteInputStream())
    }

    private companion object {
        const val TAG = "onefeed"
        const val SCROLL = "window.scrollTo(0, document.documentElement.scrollHeight)"
        val MEDIA = listOf(".cdninstagram.com", ".fbcdn.net")
    }
}
