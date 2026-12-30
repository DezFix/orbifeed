package io.github.dezfix.onefeed

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

/** Что прочитала страница сети: адрес запроса, адрес страницы, сам ответ. */
class Caught(val url: String, val page: String, val body: String)

/** Настоящая страница сети в скрытом окне. Лежит под экранами приложения. */
@SuppressLint("SetJavaScriptEnabled")
class NetPage(context: Context, val net: Net, captureJs: String, onCaught: (NetPage, Caught) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private var job = 0
    val web = WebView(context)
    var feed = ""
    var post = ""

    init {
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = true
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = !net.owns(request.url.toString())
            override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail) = true
        }
        if (supported()) {
            WebViewCompat.addWebMessageListener(web, "feedBridge", net.origins) { _, message, _, isMainFrame, _ ->
                val data = message.data
                if (isMainFrame && data != null) JSONObject(data).let { onCaught(this, Caught(it.getString("url"), it.getString("page"), it.getString("body"))) }
            }
            val script = captureJs.replace("__CAPTURE__", JSONObject.quote(net.capture)).replace("__MARKER__", JSONObject.quote(net.marker))
            WebViewCompat.addDocumentStartJavaScript(web, script, net.origins)
        }
    }

    /** Отменяет ожидание прошлой задачи и запускает новую. */
    fun start(url: String?): Int {
        job++
        if (url != null) web.loadUrl(url)
        return job
    }

    fun cancel() { job++ }

    /** Повторяет функцию на странице, пока она не вернёт done или не выйдет время. */
    fun poll(id: Int, call: String, tries: Int, done: (Boolean) -> Unit) {
        if (id != job) return
        if (tries == 0) return done(false)
        web.evaluateJavascript("(() => { try { return $call } catch { return 'wait' } })()") { answer ->
            if (id != job) return@evaluateJavascript
            if (answer == "\"done\"") done(true) else main.postDelayed({ poll(id, call, tries - 1, done) }, 500)
        }
    }

    fun after(id: Int, ms: Long, action: () -> Unit) { main.postDelayed({ if (id == job) action() }, ms) }

    companion object {
        fun supported() = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
    }
}
