package io.github.dezfix.onefeed

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

/** Что прочитала страница сети: адрес запроса, адрес страницы, код и сам ответ (пустой, если постов в нём нет). stop — чем сеть отказала аккаунту. */
class Caught(val url: String, val page: String, val status: Int, val body: String, val stop: String = "")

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
    /** Страница ещё загружается, и усыплять её рано. */
    var loading = false
    /** Сколько ответов с постами пришло. */
    var news = 0
        set(value) { field = value; newsAt = android.os.SystemClock.elapsedRealtime() }
    private var newsAt = 0L

    /** Посты пришли, и новых ответов уже ms миллисекунд нет. */
    fun quiet(ms: Long) = got && android.os.SystemClock.elapsedRealtime() - newsAt > ms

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
            override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                val why = net.wall(url)
                if (why.isNotEmpty()) onCaught(this@NetPage, Caught(url, url, 0, "", why))
            }
            override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
                destroy()
                onDied(this@NetPage)
                return true
            }
        }
        if (supported()) {
            WebViewCompat.addWebMessageListener(web, "feedBridge", net.origins) { _, message, _, isMainFrame, _ ->
                val data = message.data
                if (isMainFrame && data != null) {
                    // Сам ответ идёт после первой строки как есть: разбор мегабайтов в главном потоке дёргал бы прокрутку
                    val end = data.indexOf('\n')
                    val head = JSONObject(data.substring(0, end))
                    onCaught(this, Caught(head.getString("url"), head.getString("page"), head.getInt("status"), data.substring(end + 1), head.optString("stop")))
                }
            }
            val script = captureJs.replace("__CAPTURE__", JSONObject.quote(net.capture)).replace("__MARKER__", net.marker.toString())
                .replace("__EXACT__", net.exact.toString()).replace("__STOPS__", net.stops.toString())
            WebViewCompat.addDocumentStartJavaScript(web, script, net.origins)
        }
    }

    // Страница работает, только пока от неё что-то нужно и приложение на экране. Иначе её анимации
    // рисуются под лентой без остановки и быстро сажают батарею.
    private var needed = true
    private var onScreen = true
    var awake = true
        private set
    /** Который адрес открыт по счёту. */
    var visit = 0
        private set
    /** Страница давно никому не нужна. */
    var expired: () -> Unit = {}
    private val old = Runnable { expired() }
    private val sleep = Runnable { needed = false; settle() }

    fun wake() { main.removeCallbacks(sleep); needed = true; settle() }

    /** Работа закончена. Засыпаем не сразу: последние ответы могут быть ещё в пути. Если открыт уже другой адрес, не мешаем ему. */
    fun rest(id: Int = visit) {
        if (id != visit) return
        main.removeCallbacks(sleep)
        main.postDelayed(sleep, 3_000)
    }

    fun onScreen(on: Boolean) { onScreen = on; settle() }

    private fun settle() {
        val run = needed && onScreen
        if (run == awake) return
        awake = run
        // Невидимую страницу Android не рисует, а видимая лежит под лентой и рисуется в каждом кадре прокрутки
        web.visibility = if (run) View.VISIBLE else View.INVISIBLE
        if (run) web.onResume() else web.onPause()
        main.removeCallbacks(old)
        if (!run) main.postDelayed(old, KEEP)
    }

    /** Отменяет ожидание прошлой задачи и запускает новую. */
    fun start(url: String?): Int {
        job++
        if (url != null) {
            visit++
            wake()
            // Пока новая страница грузится, команды попадают ещё на старую: помечаем её, чтобы она не отвечала за новую
            web.evaluateJavascript("window.__old = true", null)
            open(job, url)
        }
        return job
    }

    /** Между открытиями страниц одной сети проходит не меньше двух секунд. Если за это время попросили другую, эта не открывается вовсе. */
    private fun open(id: Int, url: String) {
        if (id != job || net.limits.blocked()) return
        val wait = net.limits.left()
        if (wait > 0) { main.postDelayed({ open(id, url) }, wait); return }
        net.limits.used(opened = true)
        web.loadUrl(url)
    }

    fun cancel() { job++ }

    fun destroy() {
        cancel()
        main.removeCallbacks(sleep)
        main.removeCallbacks(old)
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

    /** Нажимает кнопку на открытой странице. Загрузку страницы это не обрывает, а с её концом не отменяется. */
    fun press(call: String, tries: Int, at: Int = visit, done: (Boolean) -> Unit) {
        if (at != visit || tries == 0) return done(false)
        web.evaluateJavascript("(() => { try { return window.__old ? 'wait' : $call } catch { return 'wait' } })()") { answer ->
            if (answer == "\"done\"") done(true) else main.postDelayed({ press(call, tries - 1, at, done) }, 400)
        }
    }

    fun after(id: Int, ms: Long, action: () -> Unit) { main.postDelayed({ if (id == job) action() }, ms) }

    companion object {
        /** Сколько держим уснувшую страницу. onPause не останавливает её скрипты, поэтому сайт соцсети и во сне тратит батарею. */
        private const val KEEP = 90_000L
        private val HEAVY = listOf(".mp4", ".m3u8", ".m4s", ".ts", ".woff", ".woff2")
        fun supported() = WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
    }
}
