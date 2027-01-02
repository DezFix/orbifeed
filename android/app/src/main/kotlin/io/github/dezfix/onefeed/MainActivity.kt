package io.github.dezfix.onefeed

import android.annotation.SuppressLint
import android.app.Activity
import android.app.DownloadManager
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.content.pm.PackageInfoCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.chaquo.python.PyObject
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import android.net.http.HttpResponseCache
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom
import java.util.concurrent.Executors

@SuppressLint("SetJavaScriptEnabled")
class MainActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor() // порядок ответов важен, поэтому поток один
    private lateinit var root: FrameLayout
    internal lateinit var ui: WebView
        private set
    private lateinit var core: PyObject
    private lateinit var blocker: Blocker
    private lateinit var captureJs: String
    private var origin = ""
    @Volatile private var nets: Map<String, Net> = emptyMap()
    @Volatile private var prefs = Prefs()
    private val loaders = HashMap<String, FeedLoader>()
    private val postPages = HashMap<String, NetPage>()
    private val actors = HashMap<String, Actor>()
    private var panel: Panel? = null
    private var waiting: Pair<String, String>? = null
    private lateinit var updater: Updater
    private lateinit var lock: Lock

    override fun onCreate(state: Bundle?) {
        // Тему нужно знать до запуска ядра, иначе первый экран вспыхнет белым
        prefs = Prefs(theme = getSharedPreferences("look", MODE_PRIVATE).getString("theme", null) ?: "dark")
        if (!dark()) setTheme(R.style.AppLight)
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
        lock = Lock(this, root)
        blocker = Blocker(applicationContext)
        updater = Updater(applicationContext, PackageInfoCompat.getLongVersionCode(packageManager.getPackageInfo(packageName, 0)),
            confirm = { startActivity(it) }) { s, version, percent -> tell("update", JSONObject().put("state", s).put("version", version).put("percent", percent).put("notes", JSONArray(updater.notes))) }
        captureJs = assets.open("capture.js").bufferedReader().readText()
        ui = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.allowFileAccess = false
            settings.mediaPlaybackRequiresUserGesture = false // следующий рилс играет сразу, без нажатия
            webViewClient = UiClient()
            addJavascriptInterface(Bridge(), "Native")
            setBackgroundColor(back()) // иначе WebView белый, пока грузится страница
        }
        root.addView(ui, FrameLayout.LayoutParams(-1, -1))
        if (state == null) take(intent)
        worker.execute {
            try {
                // Картинки Threads приложение скачивает само. Без этого оно качало бы их заново при каждом показе
                try { HttpResponseCache.install(File(cacheDir, "pictures"), 150L shl 20) } catch (_: java.io.IOException) { }
                if (!Python.isStarted()) Python.start(AndroidPlatform(applicationContext))
                core = Python.getInstance().getModule("core.server")
                val key = ByteArray(24).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
                val port = core.callAttr("start", filesDir.path, key).toInt()
                val list = JSONArray(core.callAttr("nets_json").toString())
                nets = List(list.length()) { Net(list.getJSONObject(it)) }.associateBy { it.id }
                val kept = getSharedPreferences("limits", MODE_PRIVATE)
                for (net in nets.values) {
                    net.limits.restore(kept.getString(net.id, "").orEmpty())
                    net.limits.changed = {
                        kept.edit().putString(net.id, net.limits.save()).apply()
                        Log.add(net.name, net.limits.state.ifEmpty { "ограничение снято" })
                        tellPause(net)
                    }
                }
                origin = "http://127.0.0.1:$port"
                runOnUiThread { ui.loadUrl("$origin/open?key=$key") }
            } catch (e: Exception) {
                android.util.Log.e(TAG, "start failed", e)
                runOnUiThread { fail("Приложение не запустилось: ${e.message}") }
            }
        }
    }

    private fun fail(text: String) {
        root.addView(TextView(this).apply { this.text = text; textSize = 16f; setTextColor(if (dark()) Color.WHITE else Color.BLACK); setBackgroundColor(back()); setPadding(48, 96, 48, 48) }, FrameLayout.LayoutParams(-1, -1))
    }

    private fun systemDark() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    private fun dark() = prefs.theme == "dark" || (prefs.theme == "auto" && systemDark())

    /** Телефон сменил тему, пока приложение открыто. */
    override fun onConfigurationChanged(config: Configuration) {
        super.onConfigurationChanged(config)
        look()
        tell("look", JSONObject().put("dark", systemDark()))
    }

    private fun back() = if (dark()) getColor(R.color.night) else Color.WHITE

    private fun look() {
        val dark = dark()
        root.setBackgroundColor(back())
        if (::ui.isInitialized) ui.setBackgroundColor(back())
        WindowCompat.getInsetsController(window, root).apply { isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark }
        if (prefs.hide) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }

    private fun tell(event: String, data: JSONObject) = runOnUiThread { ui.evaluateJavascript("window.onNative?.(${JSONObject.quote(event)}, $data)", null) }

    private fun logins() = JSONObject().apply { nets.values.forEach { put(it.id, it.loggedIn()) } }

    private fun tellPause(net: Net) = tell("paused", JSONObject().put("net", net.id).put("state", net.limits.state).put("until", net.limits.until))

    /** Сеть просила не обращаться к ней: напоминаем об этом на экране. */
    private fun paused(net: Net) = net.limits.blocked().also { if (it) tellPause(net) }

    /** Сеть отказала: останавливаем всё, что с ней начато. */
    private fun refused(net: Net, c: Caught) = net.limits.check(c).also { if (it) listOf(net.id, place(net, REELS)).forEach { loaders[it]?.stop() } }

    // ---------- Скрытые страницы ----------
    private fun makePage(net: Net, died: (NetPage) -> Unit) =
        NetPage(this, net, captureJs, ::caught, died).also { root.addView(it.web, 0, FrameLayout.LayoutParams(-1, -1)) }

    private fun actor(net: Net) = actors.getOrPut(net.id) {
        Actor(net, { died -> NetPage(this, net, captureJs, { _, c -> refused(net, c) }, died).also { root.addView(it.web, 0, FrameLayout.LayoutParams(-1, -1)) } }) { result -> tell("acted", result) }
    }

    /** Рилсы открыты в своём окне, чтобы не сбивать загрузку ленты. */
    private fun place(net: Net, feed: String) = if (feed == REELS) "${net.id}:$REELS" else net.id

    private fun loader(net: Net, feed: String) = place(net, feed).let { key -> loaders.getOrPut(key) { makeLoader(net, key) } }

    private fun makeLoader(net: Net, key: String) =
        FeedLoader(net, makePage = { makePage(net) { loaders[key]?.died() } }) { feed, state ->
            tell("status", JSONObject().put("net", net.id).put("feed", feed).put("state", state))
            if (state == "done" && net.meJs.isNotEmpty()) for (ms in longArrayOf(300, 1_500, 2_700)) root.postDelayed({ whoAmI(net) }, ms) // пока страница ещё не заснула
        }

    /** Имя вошедшего человека берём с уже открытой страницы: лишних обращений к сети нет. */
    private fun whoAmI(net: Net) {
        val web = loaders[net.id]?.page?.web ?: return
        web.evaluateJavascript("(() => { try { return (${net.meJs})() || '' } catch { return '' } })()") { answer ->
            val user = answer.orEmpty().trim('"')
            if (user.matches(Regex("[\\w.]{1,30}")) && net.loggedIn()) tell("me", JSONObject().put("net", net.id).put("user", user))
        }
    }

    /** Спрашивает у сети имя по номеру аккаунта: страница с номером сама переходит на профиль. Пустое имя — не узнали. */
    private fun findMe(net: Net) {
        val answer = { user: String -> Log.add(net.name, if (user.isEmpty()) "имя не найдено" else "имя найдено"); tell("found", JSONObject().put("net", net.id).put("user", user)) }
        val url = net.meUrl()
        if (url == null || !net.loggedIn() || !NetPage.supported() || paused(net)) return answer("")
        val p = postPage(net, "@")
        p.post = "${net.id}:@"
        p.got = false
        val name = "((location.pathname.match(new RegExp(${quote(net.personLink)})) || [])[1] || '')"
        p.poll(p.start(url), "($name ? 'done' : 'wait')", 40) { ok ->
            if (!ok) { p.rest(); return@poll answer("") }
            p.web.evaluateJavascript(name) { p.rest(); answer(it.orEmpty().trim('"')) }
        }
    }

    // ---------- Ссылки из других приложений ----------
    private var ready = false
    private var arrived: String? = null

    private fun take(intent: Intent?) {
        if (intent == null || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        arrived = when (intent.action) {
            Intent.ACTION_VIEW -> intent.dataString
            Intent.ACTION_SEND -> Regex("https?://\\S+").find(intent.getStringExtra(Intent.EXTRA_TEXT).orEmpty())?.value ?: return tell("link", JSONObject().put("url", ""))
            else -> return
        }
        deliver()
    }

    /** Экраны ещё могут загружаться: тогда ссылка ждёт их. */
    private fun deliver() {
        if (!ready) return
        val url = arrived ?: return
        arrived = null
        panel?.close()
        tell("link", JSONObject().put("url", url))
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); take(intent) }

    /** Посты открываются в одном скрытом окне, списки (люди, поиск) в другом: вернувшись к списку, его можно листать дальше. */
    private fun postPage(net: Net, what: String): NetPage = (net.id + if (what.substringAfter(":").firstOrNull()?.isDigit() == true) ":post" else ":list").let { key ->
        postPages.getOrPut(key) { makePage(net) { postPages.remove(key) }.also { p -> p.expired = { postPages.remove(key)?.destroy() } } }
    }

    private fun caught(from: NetPage, c: Caught) {
        val feed = from.feed
        val post = from.post
        val net = from.net
        val round = from.round
        // Страница сама спросила у сети, кто вошёл: это самый надёжный источник имени. К ленте такой ответ не относится
        if (net.tellsMe(c.url) && c.stop.isEmpty()) {
            val what = c.url.substringBefore('?').substringAfterLast('/')
            if (c.body.isEmpty()) return Log.add(net.name, "$what, код ${c.status}, имени нет")
            worker.execute {
                val user = try { core.callAttr("who", net.id, c.body).toString() } catch (e: Exception) { Log.add(net.name, "ошибка разбора ${e.javaClass.simpleName}"); "" }
                Log.add(net.name, "$what, код ${c.status}, ${if (user.isEmpty()) "имени нет" else "имя найдено"}")
                if (user.isNotEmpty() && net.loggedIn()) tell("me", JSONObject().put("net", net.id).put("user", user))
            }
            return
        }
        if (post.endsWith(":@")) { refused(net, c); return } // страница открыта только ради имени
        if (refused(net, c)) return Log.add(net.name, "отказ, код ${c.status} ${c.stop}")
        worker.execute {
            var count = 0
            if (c.body.isNotEmpty()) count = try { core.callAttr("ingest", net.id, c.url, c.page, feed, post, c.body, round).toInt() } catch (e: Exception) { Log.add(net.name, "ошибка разбора ${e.javaClass.simpleName}"); 0 }
            val what = if (net.exact) c.url.substringBefore('?').substringAfterLast('/') else "ответ"
            Log.add(net.name, "$what, код ${c.status}, постов $count")
            if (post.isNotEmpty()) { if (count > 0) { runOnUiThread { from.news++; if (from.post == post) from.got = true }; tell("thread", JSONObject().put("post", post)) }; return@execute }
            val real = core.callAttr("feed_of", net.id, c.url, c.page, feed).toString()
            if (count > 0) tell("feed", JSONObject().put("net", net.id).put("feed", real).put("count", count))
            runOnUiThread {
                if (count > 0) from.news++
                // Пустой, но успешный ответ значит, что новых постов нет, это не ошибка
                if (count > 0 || (net.exact && c.status == 200)) loaders.values.firstOrNull { it.page === from }?.got(real)
            }
        }
    }

    private fun refresh(feed: String, id: String, round: Long) {
        val net = nets[id] ?: return
        val state = if (!net.loggedIn()) "login" else if (!NetPage.supported()) "old" else if (paused(net)) net.limits.state else null
        if (state == null) return loader(net, feed).refresh(feed, round)
        if (state == "login") tell("logins", logins())
        tell("status", JSONObject().put("net", id).put("feed", feed).put("state", state))
    }

    /** Открывает в скрытом окне пост («x:123»), человека («x:@имя», вкладка «x:@имя/media»), уведомления («x:!») или поиск («x:?p:слово»). */
    private fun visit(what: String, url: String) {
        val net = nets[what.substringBefore(":")] ?: return
        val done = { ok: Boolean -> tell("threadDone", JSONObject().put("post", what).put("ok", ok)) }
        if (!net.loggedIn() || !NetPage.supported() || paused(net)) return done(false)
        if (!net.apart || !what.substringAfter(":").first().isDigit()) return load(net, what, url, 0, done = done)
        known(what) { own ->
            if (own != null) load(net, what, net.threadUrl(own), 0, own, done)
            // Пост открыт по ссылке: сначала читаем его самого, потом комментарии
            else load(net, what, url, 0) { ok -> known(what) { if (ok && it != null) load(net, what, net.threadUrl(it), 0, it, done) else done(ok) } }
        }
    }

    /** Адрес поста, если он уже есть в хранилище. */
    private fun known(id: String, action: (String?) -> Unit) = worker.execute {
        val json = core.callAttr("post_info", id).toString()
        runOnUiThread { action(if (json.isEmpty()) null else JSONObject(json).getString("url")) }
    }

    /** spare — что открыть со второй попытки: вдруг отдельной страницы комментариев у поста нет. */
    private fun load(net: Net, what: String, url: String, attempt: Int, spare: String = url, done: (Boolean) -> Unit) {
        val p = postPage(net, what)
        p.post = what
        p.got = false
        p.loading = true
        val job = p.start(url)
        // Ответы приходят частями: через 4 секунды прокручиваем, через 12 считаем загрузку законченной
        // Если X уже прислал посты, сами не листаем: остальное догрузится, когда до него дочитают. Уведомления дальше не догружаются
        p.after(job, 4_000) { if (!net.exact || !p.got || what.endsWith(":!")) turn(p) }
        // Всё пришло и новых ответов нет: не держим страницу включённой до конца срока
        for (second in (if (net.exact) 4 else 8)..11) p.after(job, second * 1_000L) { if (p.quiet(2_500)) { p.cancel(); p.loading = false; p.rest(); done(true) } }
        p.after(job, 12_000L + attempt * 8_000) { if (p.got || attempt == 1 || net.limits.blocked()) { p.loading = false; p.rest(); done(p.got) } else load(net, what, spare, 1, spare, done) }
    }

    /** Сеть догружает посты, только когда страницу листают. У самого конца сдвигаемся вверх и обратно, иначе она не заметит. */
    private fun turn(p: NetPage) {
        if (p.net.limits.blocked()) return
        p.net.limits.used(opened = false)
        p.web.evaluateJavascript(SCROLL, null)
    }

    /** Листает, пока не придёт новое, но не больше left раз. */
    private fun scroll(p: NetPage, left: Int, visit: Int = p.visit, news: Int = p.news, done: () -> Unit) {
        if (left == 0 || p.news != news || p.visit != visit || p.net.limits.blocked()) {
            p.rest(visit)
            root.postDelayed(done, 600) // экран успевает взять новые посты из хранилища
            return
        }
        p.wake()
        turn(p)
        root.postDelayed({ scroll(p, left - 1, visit, news, done) }, 2_500)
    }

    /**
     * Ответы на комментарий сеть загружает по кнопке на своей странице. Если комментария на ней уже нет, открываем его по ссылке.
     * quiet — человек ещё не просил, это загрузка заранее: новых страниц ради неё не открываем.
     */
    private fun replies(id: String, comment: String, quiet: Boolean) {
        val net = nets[id.substringBefore(":")] ?: return
        val done = { ok: Boolean -> tell("repliesDone", JSONObject().put("comment", comment).put("ok", ok)) }
        if (!net.loggedIn() || !NetPage.supported() || paused(net)) return done(false)
        val key = comment.substringAfter(":c")
        val call = "(${net.actJs("replies")})(${quote(key)})"
        fun finish(p: NetPage, ok: Boolean) { if (!p.loading) p.rest(); done(ok) }
        fun push(p: NetPage, tries: Int, missing: () -> Unit) {
            p.wake()
            p.press(call, tries) { ok ->
                if (!ok) return@press missing()
                val news = p.news
                net.limits.used(opened = false)
                arrived(p, news, 20) { finish(p, it) }
            }
        }
        val open = {
            post(id) {
                val p = postPage(net, id)
                if (p.loading) tell("threadDone", JSONObject().put("post", p.post).put("ok", p.got)) // прошлая загрузка на этом кончилась
                p.post = id
                p.got = false
                p.loading = false
                val news = p.news
                p.start(net.threadUrl(it.getString("url")) + "c/$key/")
                // Не ждём всю страницу: нажимаем, как только появится кнопка
                push(p, 35) { finish(p, p.news != news) }
            }
        }
        val p = postPages.values.firstOrNull { it.post == id }
        when {
            p != null -> push(p, if (p.loading && !quiet) 30 else 5) { if (quiet) finish(p, false) else open() }
            quiet -> done(false)
            else -> open()
        }
    }

    private fun arrived(p: NetPage, news: Int, tries: Int, done: (Boolean) -> Unit) {
        if (p.news != news || tries == 0) done(p.news != news)
        else root.postDelayed({ arrived(p, news, tries - 1, done) }, 400)
    }

    private fun address(net: Net, rest: String) = when {
        rest == "!" -> net.notices
        rest.startsWith("@") -> net.profileUrl(rest.drop(1))
        rest.startsWith("?") -> net.searchUrl(rest.substring(1, 2), rest.drop(3))
        else -> null
    }

    private fun post(id: String, action: (JSONObject) -> Unit) = worker.execute {
        val json = core.callAttr("post_info", id).toString()
        if (json.isNotEmpty()) runOnUiThread { action(JSONObject(json)) }
    }

    // ---------- Окно поверх ленты ----------
    private fun show(net: Net?, url: String, login: Boolean = false) {
        panel?.close()
        val before = net?.limits?.state
        val p = Panel(this, net, blocker, { prefs }, dark(), { if (login && net!!.loggedIn() && panel === it) it.view.postDelayed({ if (panel === it) it.close() }, 1200) }) {
            panel?.let { root.removeView(it.view) }
            panel = null
            tell("covered", JSONObject().put("on", false))
            CookieManager.getInstance().flush()
            // Человек видел страницу сети и мог пройти проверку: пробуем снова. Просьбу подождать это не отменяет
            if (net != null && before == net.limits.state && before != "limited") net.limits.clear()
            tell("logins", logins())
        }
        panel = p
        tell("covered", JSONObject().put("on", true))
        root.addView(p.view, FrameLayout.LayoutParams(-1, -1))
        p.open(url)
    }

    private fun openLink(url: String) {
        val uri = Uri.parse(url)
        if (uri.scheme != "https" && uri.scheme != "http") return
        val own = nets.values.firstOrNull { it.lives(url) } ?: nets.values.firstOrNull { it.owns(url) }
        if (own != null) return show(own, url)
        if (prefs.inApp) return show(null, url)
        try { startActivity(Intent(Intent.ACTION_VIEW, uri)) } catch (_: Exception) { show(null, url) }
    }

    /** Фото и видео сохраняет загрузчик Android в «Загрузки», ход видно в уведомлениях. */
    private fun saveFile(url: String, name: String) {
        val uri = Uri.parse(url)
        if (uri.scheme != "https") return
        if (android.os.Build.VERSION.SDK_INT < 29 && checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            waiting = url to name
            return requestPermissions(arrayOf(android.Manifest.permission.WRITE_EXTERNAL_STORAGE), SAVE)
        }
        val ok = try {
            getSystemService(DownloadManager::class.java).enqueue(DownloadManager.Request(uri).setTitle(name)
                .addRequestHeader("User-Agent", "Mozilla/5.0")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name.replace(Regex("[^\\w.-]"), "_")))
            true
        } catch (_: Exception) { false }
        tell("savedFile", JSONObject().put("ok", ok))
    }

    override fun onRequestPermissionsResult(code: Int, names: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(code, names, results)
        val file = waiting ?: return
        waiting = null
        if (code == SAVE && results.firstOrNull() == PackageManager.PERMISSION_GRANTED) saveFile(file.first, file.second)
        else tell("savedFile", JSONObject().put("ok", false))
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (lock.closed) { moveTaskToBack(true); return }
        panel?.let { return it.back() }
        ui.evaluateJavascript("window.onBack ? window.onBack() : false") { if (it != "true") moveTaskToBack(true) }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        super.onActivityResult(request, result, data)
        if (request == Lock.ASK) lock.answer(result == RESULT_OK)
        if (request == Panel.PICK_FILE) panel?.filePicked(result, data)
    }

    // Свёрнутое приложение не должно ничего считать. Останавливаем скрипты всех окон, но не сразу: начатый пост или лайк успевает уйти
    private val freeze = Runnable { ui.pauseTimers() }
    override fun onStart() { super.onStart(); root.removeCallbacks(freeze); ui.resumeTimers(); ui.onResume(); lock.shown() }
    override fun onStop() { super.onStop(); ui.onPause(); lock.hidden(); root.postDelayed(freeze, 30_000) }
    override fun onPause() { super.onPause(); CookieManager.getInstance().flush(); loaders.values.forEach { it.pause() }; postPages.values.forEach { it.onScreen(false) } }
    override fun onResume() { super.onResume(); postPages.values.forEach { it.onScreen(true) }; loaders.values.forEach { it.resume() }; if (prefs.updates) updater.checkIfOld() }
    override fun onDestroy() { root.removeCallbacks(freeze); ui.resumeTimers(); updater.close(); loaders.values.forEach { it.close() }; postPages.values.forEach { it.destroy() }; actors.values.forEach { it.close() }; panel?.web?.destroy(); ui.destroy(); worker.shutdown(); super.onDestroy() }

    /** Команды от экранов. Доступны только странице ядра: в этом окне другие сайты не открываются. */
    inner class Bridge {
        private fun main(action: () -> Unit) = runOnUiThread(action)
        @JavascriptInterface fun logins(): String = this@MainActivity.logins().toString()
        @JavascriptInterface fun dark(): Boolean = systemDark()
        @JavascriptInterface fun ready() { android.util.Log.i(TAG, "ui-ready"); main { ready = true; deliver(); if (prefs.updates) updater.check() } }
        @JavascriptInterface fun setPrefs(json: String) = main {
            val p = JSONObject(json)
            prefs = Prefs(p.optBoolean("adblock", true), p.optBoolean("https", true), p.optBoolean("forget", true), p.optString("openIn") != "system", p.optBoolean("hideApp"), p.optString("theme", "dark"), p.optBoolean("updates", true))
            getSharedPreferences("look", MODE_PRIVATE).edit().putString("theme", prefs.theme).apply()
            lock.enabled = p.optBoolean("lock")
            look()
        }
        /** round — номер обновления, общий с сетями, которые загружает ядро: по нему «Для меня» чередует сети. */
        @JavascriptInterface fun refresh(feed: String, ids: String, round: String) = main { ids.split(",").forEach { this@MainActivity.refresh(feed, it, round.toLong()) } }
        @JavascriptInterface fun more(feed: String, ids: String) = main {
            ids.split(",").forEach { id ->
                val done = { tell("moreDone", JSONObject().put("what", feed).put("net", id)) }
                val net = nets[id]
                val page = if (":" in feed) postPages.values.firstOrNull { it.post == feed } else net?.let { loaders[place(it, feed)] }?.page?.takeIf { it.feed == feed }
                val url = if (net != null && ":" in feed) address(net, feed.substringAfter(":")) else null
                if (net != null && paused(net)) done()
                else if (page != null) scroll(page, SCROLLS, done = done)
                else if (net != null && url != null) load(net, feed, url, 1, done = { done() }) // страницу уже занял другой человек
                else if (net != null && ":" !in feed && net.loggedIn() && NetPage.supported()) loader(net, feed).let { l -> l.reopen(feed) { l.page?.takeIf { !paused(net) }?.let { scroll(it, SCROLLS, done = done) } ?: done() } }
                else done()
            }
        }
        @JavascriptInterface fun findMe(id: String) = main { nets[id]?.let { this@MainActivity.findMe(it) } }
        /** Разрешил ли человек открывать у нас ссылки сетей. До Android 12 система спрашивает сама при нажатии. */
        @JavascriptInterface fun linksOn(): Boolean {
            if (android.os.Build.VERSION.SDK_INT < 31) return true
            val now = getSystemService(android.content.pm.verify.domain.DomainVerificationManager::class.java).getDomainVerificationUserState(packageName) ?: return false
            return now.isLinkHandlingAllowed && now.hostToStateMap.values.any { it != android.content.pm.verify.domain.DomainVerificationUserState.DOMAIN_STATE_NONE }
        }
        @JavascriptInterface fun linkSettings() = main {
            val us = Uri.parse("package:$packageName")
            try { startActivity(Intent(if (android.os.Build.VERSION.SDK_INT >= 31) android.provider.Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS else android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, us)) }
            catch (_: Exception) { startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, us)) }
        }
        /** Телефон в режиме экономии заряда. */
        @JavascriptInterface fun saver(): Boolean = getSystemService(android.os.PowerManager::class.java).isPowerSaveMode
        /** url нужен только посту, которого ещё нет в хранилище: он открыт по ссылке. */
        @JavascriptInterface fun visit(what: String, url: String) = main {
            val net = nets[what.substringBefore(":")] ?: return@main
            val known = address(net, what.substringAfter(":"))
            if (known != null) this@MainActivity.visit(what, known)
            else if (url.startsWith("https://") && net.owns(url)) this@MainActivity.visit(what, url)
            else post(what) { this@MainActivity.visit(what, it.getString("url")) }
        }
        /** Загрузить ответы на комментарий, у которого нет своей страницы. */
        @JavascriptInterface fun replies(post: String, comment: String, quiet: Boolean) = main { this@MainActivity.replies(post, comment, quiet) }
        /** Нажать на странице сети: like, repost (id поста) или follow (id человека). */
        @JavascriptInterface fun act(kind: String, id: String, on: Boolean) {
            val net = nets[id.substringBefore(":")] ?: return
            if (kind == "follow") {
                val user = id.substringAfter("@")
                return main { actor(net).add(Act(kind, id, on, net.profileUrl(user), "(${net.actJs(kind)})(${quote(user)}, $on)")) }
            }
            post(id) { actor(net).add(Act(kind, id, on, it.getString("url"), "(${net.actJs(kind)})(${quote(it.getString("key"))}, $on)")) }
        }
        /** Опубликовать пост или ответ. Нажимается один раз и сам никогда не повторяется. */
        @JavascriptInterface fun send(id: String, text: String, replyTo: String) {
            val net = nets[id] ?: return
            val call = "(${net.actJs("send")})(${quote(text)}, ${replyTo.isNotEmpty()})"
            if (replyTo.isEmpty()) return main { actor(net).add(Act("send", id, true, net.publishUrl(text), call)) }
            post(replyTo) { actor(net).add(Act("send", id, true, net.replyUrl(it.getString("key"), it.getString("url"), text), call)) }
        }
        @JavascriptInterface fun share(url: String) = main {
            startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url), null))
        }
        @JavascriptInterface fun save(url: String, name: String) = main { saveFile(url, name) }
        @JavascriptInterface fun landscape(on: Boolean) = main {
            requestedOrientation = if (on) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
        /** Просмотр на боку: прячем строку состояния и кнопки. Смахнуть от края, чтобы ненадолго их вернуть. */
        @JavascriptInterface fun cinema(on: Boolean) = main {
            root.setBackgroundColor(if (on) Color.BLACK else back())
            WindowCompat.getInsetsController(window, root).apply {
                systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                if (on) hide(WindowInsetsCompat.Type.systemBars()) else show(WindowInsetsCompat.Type.systemBars())
            }
        }
        /** Язык текста определяет сам Android, без сети. Пусто — не понял. */
        @JavascriptInterface fun language(text: String): String {
            if (android.os.Build.VERSION.SDK_INT < 29) return ""
            return try {
                val found = getSystemService(android.view.textclassifier.TextClassificationManager::class.java).textClassifier
                    .detectLanguage(android.view.textclassifier.TextLanguage.Request.Builder(text).build())
                if (found.localeHypothesisCount == 0) "" else found.getLocale(0).language
            } catch (_: Exception) { "" }
        }
        @JavascriptInterface fun login(id: String) = main { nets[id]?.let { show(it, it.login, login = true) } }
        /** Страница входа сервера Mastodon. Пароль вводят на ней, приложение получает только одноразовый код. */
        @JavascriptInterface fun auth(url: String) = main {
            if (!url.startsWith("https://")) return@main
            show(null, url)
            panel?.let { p -> p.onAuth = { answer -> p.view.post { if (panel === p) p.close(); tell("auth", JSONObject().put("url", answer)) } } }
        }
        @JavascriptInterface fun logout(id: String) = main {
            for (key in listOf(id, "$id:$REELS")) loaders.remove(key)?.close()
            postPages.keys.filter { it.startsWith("$id:") }.forEach { postPages.remove(it)?.destroy() }
            actors.remove(id)?.close()
            nets[id]?.let { net -> net.logout(nets.values.filter { it !== net && it.loggedIn() }) }
            nets[id]?.limits?.clear()
            root.postDelayed({ tell("logins", this@MainActivity.logins()) }, 400)
        }
        /** Человек очистил загруженные посты: картинки к ним тоже не нужны. */
        @JavascriptInterface fun clearPictures() = worker.execute {
            try {
                HttpResponseCache.getInstalled()?.delete()
                HttpResponseCache.install(File(cacheDir, "pictures"), 150L shl 20)
            } catch (_: java.io.IOException) { }
        }
        @JavascriptInterface fun canLock(): Boolean = lock.possible()
        @JavascriptInterface fun version(): String = packageManager.getPackageInfo(packageName, 0).versionName.orEmpty()
        @JavascriptInterface fun checkUpdate() = main { updater.check() }
        @JavascriptInterface fun installUpdate() = main { updater.install() }
        @JavascriptInterface fun report(): String = "Версия ${packageManager.getPackageInfo(packageName, 0).versionName}, Android ${android.os.Build.VERSION.RELEASE}, " +
            "WebView ${androidx.webkit.WebViewCompat.getCurrentWebViewPackage(this@MainActivity)?.versionName}\n${nets.values.joinToString("\n") { "${it.name}: обращений за час ${it.limits.lastHour()}" }}\n${Log.text()}"
        @JavascriptInterface fun copy(text: String) = main {
            (getSystemService(CLIPBOARD_SERVICE) as android.content.ClipboardManager).setPrimaryClip(android.content.ClipData.newPlainText("Диагностика", text))
        }
        @JavascriptInterface fun open(url: String) = main { openLink(url) }
        @JavascriptInterface fun page(id: String, where: String) = main {
            nets[id]?.let { show(it, when { where == "notices" -> it.notices; where.startsWith("https://") && it.owns(where) -> where; else -> it.home }) }
        }
        @JavascriptInterface fun publish(id: String, text: String) = main { nets[id]?.let { show(it, it.publishUrl(text)) } }
        @JavascriptInterface fun reply(id: String) = post(id) { p -> nets[p.getString("net")]?.let { show(it, it.replyUrl(p.getString("key"), p.getString("url"), "")) } }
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
        const val SAVE = 8
        const val REELS = "reels"
        /** Threads листает не саму страницу, а блок внутри неё, поэтому сначала находим, что прокручивается. */
        const val SCROLL = """(() => {
            const page = document.scrollingElement;
            const el = page.scrollHeight > innerHeight + 50 ? page : [...document.querySelectorAll('div, main')].filter((b) => b.clientHeight > innerHeight / 2 &&
              b.scrollHeight > b.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(b).overflowY)).sort((a, b) => b.scrollHeight - a.scrollHeight)[0] || page;
            el.scrollBy(0, -900);
            setTimeout(() => el.scrollTo(0, el.scrollHeight), 150);
          })()"""
        const val SCROLLS = 3
        val MEDIA = listOf(".cdninstagram.com", ".fbcdn.net")
    }
}
