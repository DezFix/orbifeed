package io.github.dezfix.onefeed

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Message
import android.view.Gravity
import android.view.View
import android.webkit.CookieManager
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.PopupMenu
import android.widget.TextView
import android.widget.Toast
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream

/**
 * Окно поверх ленты. Для соцсети ([net] задан) это вход и настоящие страницы сети,
 * для остальных ссылок это браузер с блокировкой рекламы и отдельными куками.
 */
@SuppressLint("SetJavaScriptEnabled", "SetTextI18n")
class Panel(private val activity: Activity, private val net: Net?, private val blocker: Blocker, private val prefs: () -> Prefs, dark: Boolean,
            private val onPage: (Panel) -> Unit, private val onClosed: () -> Unit) {
    private val blocked = java.util.Collections.synchronizedMap(LinkedHashMap<String, Int>())
    private val ownProfile = net == null && WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
    @Volatile private var page: String? = null
    @Volatile private var allowedSite: String? = null
    private var files: ValueCallback<Array<Uri>>? = null

    /** Вход на сервере Mastodon: сюда приходит адрес, которым сервер возвращает человека в приложение. */
    var onAuth: ((String) -> Unit)? = null

    val web = WebView(activity)
    private val holder = FrameLayout(activity)
    private var popup: WebView? = null
    private val title = TextView(activity).apply { setTextColor(Color.WHITE); textSize = 16f; maxLines = 1; setPadding(8, 0, 8, 0) }
    private val shield = barButton("0", "Защита на этом сайте") { showBlocked() }
    val view = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(if (dark) activity.getColor(R.color.night) else Color.WHITE)
        isClickable = true
        addView(LinearLayout(activity).apply {
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(activity.getColor(R.color.ink))
            addView(barButton("✕", "Закрыть") { close() })
            addView(title, LinearLayout.LayoutParams(0, -2, 1f))
            if (net == null) addView(shield)
            addView(barButton("⋮", "Меню страницы") { showMenu(it) })
        }, LinearLayout.LayoutParams(-1, -2))
        addView(holder, LinearLayout.LayoutParams(-1, 0, 1f))
    }

    init {
        if (dark) web.setBackgroundColor(activity.getColor(R.color.night)) // пока страница не загрузилась
        holder.addView(web, FrameLayout.LayoutParams(-1, -1))
        if (ownProfile) WebViewCompat.setProfile(web, PROFILE)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            // Вход через Google и Apple идёт в отдельном окне, которое возвращает результат странице сети
            if (net != null) { setSupportMultipleWindows(true); javaScriptCanOpenWindowsAutomatically = true }
            if (net == null) { builtInZoomControls = true; displayZoomControls = false; useWideViewPort = true; loadWithOverviewMode = true }
        }
        // Странице входа могут понадобиться куки её проверки на бота, обычным сайтам сторонние куки не даём
        jar().setAcceptThirdPartyCookies(web, net != null)
        web.webViewClient = Client()
        web.webChromeClient = object : WebChromeClient() {
            override fun onCreateWindow(v: WebView, isDialog: Boolean, isUserGesture: Boolean, result: Message): Boolean {
                if (net == null) return false
                (result.obj as WebView.WebViewTransport).webView = openPopup()
                result.sendToTarget()
                return true
            }

            override fun onShowFileChooser(v: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                files?.onReceiveValue(null)
                files = callback
                return try { activity.startActivityForResult(params.createIntent(), PICK_FILE); true } catch (_: Exception) { files = null; false }
            }
        }
    }

    private fun jar(): CookieManager = if (ownProfile) ProfileStore.getInstance().getOrCreateProfile(PROFILE).cookieManager else CookieManager.getInstance()

    fun open(url: String) { web.loadUrl(secure(url)) }

    fun filePicked(result: Int, data: Intent?) {
        files?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data))
        files = null
    }

    private fun openPopup(): WebView {
        closePopup()
        val child = WebView(activity)
        child.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; allowFileAccess = false }
        jar().setAcceptThirdPartyCookies(child, true)
        child.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = request.url.scheme != "https"
            // Адрес на виду: пользователь должен понимать, куда вводит пароль
            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) { Uri.parse(url).host?.let { title.text = it } }
            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) = handler.cancel()
            override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean { closePopup(); return true }
        }
        child.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(window: WebView) = closePopup()
        }
        holder.addView(child, FrameLayout.LayoutParams(-1, -1))
        popup = child
        child.requestFocus()
        return child
    }

    private fun closePopup() {
        val child = popup ?: return
        popup = null
        holder.removeView(child)
        child.post { child.destroy() }
        title.text = net?.name
        onPage(this)
    }

    fun back() { val p = popup; if (p != null) { if (p.canGoBack()) p.goBack() else closePopup() } else if (web.canGoBack()) web.goBack() else close() }

    fun close() {
        files?.onReceiveValue(null)
        files = null
        popup?.let { holder.removeView(it); it.destroy() }
        popup = null
        web.stopLoading()
        if (ownProfile && prefs().forget) {
            val profile = ProfileStore.getInstance().getOrCreateProfile(PROFILE)
            profile.cookieManager.removeAllCookies(null)
            profile.webStorage.deleteAllData()
            web.clearCache(true)
        }
        onClosed()
        web.destroy()
    }

    private fun secure(url: String) = if (prefs().https && url.startsWith("http://")) "https://" + url.removePrefix("http://") else url

    private fun barButton(text: String, label: String, action: (View) -> Unit) = Button(activity, null, android.R.attr.borderlessButtonStyle).apply {
        this.text = text
        contentDescription = label
        setTextColor(Color.WHITE)
        textSize = 17f
        minWidth = 0
        minimumWidth = (52 * resources.displayMetrics.density).toInt()
        setOnClickListener { action(it) }
    }

    /** Ссылку на открытую страницу можно отдать другому приложению. */
    private fun showMenu(anchor: View) {
        val url = web.url?.takeIf { it.startsWith("http") } ?: return
        val items = listOf<Pair<String, () -> Unit>>(
            "Открыть в другом браузере" to {
                // Себя из списка убираем: ссылки сетей приложение открывает само, и вышел бы круг
                start(Intent.createChooser(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE), null)
                    .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(activity.componentName)))
            },
            "Поделиться ссылкой" to { start(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url), null)) },
            "Скопировать ссылку" to {
                (activity.getSystemService(Activity.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("Ссылка", url))
                if (Build.VERSION.SDK_INT < 33) Toast.makeText(activity, "Ссылка скопирована", Toast.LENGTH_SHORT).show() // дальше сообщает сам Android
            },
            "Обновить страницу" to { web.reload() },
        )
        PopupMenu(activity, anchor).apply {
            items.forEachIndexed { i, item -> menu.add(0, i, i, item.first) }
            setOnMenuItemClickListener { items[it.itemId].second(); true }
        }.show()
    }

    private fun start(intent: Intent) {
        try { activity.startActivity(intent) } catch (_: ActivityNotFoundException) { Toast.makeText(activity, "На телефоне нет подходящего приложения", Toast.LENGTH_SHORT).show() }
    }

    private fun showBlocked() {
        val site = page?.let { Uri.parse(it).host }.orEmpty()
        val open = allowedSite == site
        val list = synchronized(blocked) { blocked.entries.joinToString("\n") { "${it.key}: ${it.value}" } }
        AlertDialog.Builder(activity)
            .setTitle("Защита на $site")
            .setMessage(if (!prefs().adblock) "Блокировка выключена в настройках." else if (open) "Для этого сайта защита выключена до закрытия окна." else if (list.isEmpty()) "Пока ничего не заблокировано." else "Заблокированы запросы к адресам:\n\n$list")
            .setPositiveButton("Готово", null)
            .apply {
                if (prefs().adblock) setNeutralButton(if (open) "Включить защиту" else "Выключить для сайта") { _, _ -> allowedSite = if (open) null else site; web.reload() }
            }.show()
    }

    private inner class Client : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            onAuth?.let { if (request.isForMainFrame && url.startsWith(AUTH)) { it(url); return true } }
            if (request.url.scheme != "http" && request.url.scheme != "https") return true // приложения из страниц не запускаем
            val safe = secure(url)
            if (request.isForMainFrame && safe != url) { view.loadUrl(safe); return true }
            return false
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            if (net != null || onAuth != null || !prefs().adblock || request.isForMainFrame) return null
            val current = page
            if (current != null && Uri.parse(current).host == allowedSite) return null
            if (!blocker.blocks(request.url, current)) return null
            synchronized(blocked) { blocked.merge2(request.url.host!!) }
            view.post { shield.text = synchronized(blocked) { blocked.values.sum() }.toString() }
            return WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        }

        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
            page = url
            synchronized(blocked) { blocked.clear() }
            shield.text = "0"
            title.text = net?.name ?: Uri.parse(url).host
            onPage(this@Panel)
        }

        // У страницы без своего фона чёрный текст на тёмном не прочитать
        override fun onPageCommitVisible(view: WebView, url: String) = view.setBackgroundColor(Color.WHITE)
        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) = onPage(this@Panel)
        override fun onPageFinished(view: WebView, url: String) = onPage(this@Panel)
        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) = handler.cancel()
        override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean { onClosed(); return true }
    }

    private fun MutableMap<String, Int>.merge2(key: String) { this[key] = (this[key] ?: 0) + 1 }

    companion object {
        const val PICK_FILE = 7
        const val AUTH = "orbifeed://login"
        private const val PROFILE = "browser"
    }
}

class Prefs(val adblock: Boolean = true, val https: Boolean = true, val forget: Boolean = true, val inApp: Boolean = true, val hide: Boolean = false, val theme: String = "dark", val updates: Boolean = false)
