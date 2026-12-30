package io.github.dezfix.onefeed

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

/** Что прочитала страница сети: адрес запроса, адрес страницы, код и сам ответ (пустой, если постов в нём нет). */
class Caught(val url: String, val page: String, val status: Int, val body: String)

/** Настоящая страница сети в скрытом окне. Лежит под экранами приложения. */
@SuppressLint("SetJavaScriptEnabled")
class NetPage(context: Context, val net: Net, captureJs: String, onCaught: (NetPage, Caught) -> Unit, onDied: (NetPage) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private var job = 0
    val web = WebView(context)
    var feed = ""
    var post = ""
    /** Номер обновления ленты: всё, что страница пришлёт до следующего, относится к нему. */
    var round = 0L
    /** Прочитано ли что-нибудь для текущей страницы. */
    var got = false

    init {
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = true
            blockNetworkImage = true // страницу никто не видит, картинки только замедляют её
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !net.owns(request.url.toString())
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                if (HEAVY.any { request.url.path.orEmpty().endsWith(it) }) WebResourceResponse("text/plain", "utf-8", 404, "Skipped", emptyMap(), "".byteInputStream()) else null
            override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
                destroy()
                onDied(this@NetPage)
                return true
            }
        }
        if (supported()) {
            WebViewCompat.addWebMessageListener(web, "feedBridge", net.origins) { _, message, _, isMainFrame, _ ->
                val data = message.data
                if (isMainFrame && data != null) JSONObject(data).let { onCaught(this, Caught(it.getString("url"), it.getString("page"), it.getInt("status"), it.getString("body"))) }
            }
            val script = captureJs.replace("__CAPTURE__", JSONObject.quote(net.capture)).replace("__MARKER__", net.marker.toString())
                .replace("__EXACT__", net.exact.toString())
            WebViewCompat.addDocumentStartJavaScript(web, script, net.origins)
        }
    }

    /** Отменяет ожидание прошлой задачи и запускает новую. */
    fun start(url: String?): Int {
        job++
        if (url != null) {
            // Пока новая страница грузится, команды попадают ещё на старую: помечаем её, чтобы она не отвечала за новую
            web.evaluateJavascript("window.__old = true", null)
            web.loadUrl(url)
        }
        return job
    }

    fun cancel() { job++ }

    fun destroy() {
        cancel()
        (web.parent as? ViewGroup)?.removeView(web)
        web.destroy()
    }

    /** Повторяет функцию на странице, пока она не вернёт done или не выйдет время. */
    fun poll(id: Int, call: String, tries: Int, done: (Boolean) -> Unit) {
        if (id != job) return
        if (tries == 0) return done(false)
        web.evaluateJavascript("(() => { try { return window.__old ? 'wait' : $call } catch { return 'wait' } })()") { answer ->
            if (id != job) return@evaluateJavascript
            if (answer == "\"done\"") done(true) else main.postDelayed({ poll(id, call, tries - 1, done) }, 500)
        }
    }

    fun after(id: Int, ms: Long, action: () -> Unit) { main.postDelayed({ if (id == job) action() }, ms) }

    companion object {
        private val HEAVY = listOf(".mp4", ".m3u8", ".m4s", ".ts", ".woff", ".woff2")
        fun supported() = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
    }
}
