package io.github.dezfix.onefeed

/**
 * Загружает ленту одной сети и сам повторяет попытки. Состояния: done, failed или отказ сети из Limits.
 * Все вызовы идут из главного потока.
 */
class FeedLoader(private val net: Net, private val firstWait: Long = 45_000, private val tries: Int = 3,
                 private val makePage: () -> NetPage, private val status: (feed: String, state: String) -> Unit) {
    var page: NetPage? = null
        private set
    private var wanted = ""
    private var attempt = 0
    private val rounds = HashMap<String, Long>()
    private var then: (() -> Unit)? = null

    fun refresh(feed: String, round: Long = System.currentTimeMillis()) {
        then?.invoke()
        then = null
        wanted = feed
        rounds[feed] = round
        attempt = 0
        next()
    }

    /** Страницу уже закрыли, а человек листает дальше: открываем её снова. Посты продолжают прежнее обновление. */
    fun reopen(feed: String, then: () -> Unit) {
        refresh(feed, rounds[feed] ?: System.currentTimeMillis())
        if (wanted.isEmpty()) then() else this.then = then
    }

    private fun next() {
        if (net.limits.blocked()) return finish(net.limits.state)
        if (attempt == tries) return finish("failed")
        attempt++
        val p = page ?: makePage().also { page = it; it.expired = { it.destroy(); if (page === it) page = null } }
        p.feed = wanted
        p.round = rounds[wanted] ?: 0L
        Log.add(net.name, "попытка $attempt, лента $wanted")
        val job = p.start(net.feedUrl(wanted))
        if (net.prepareJs.isNotEmpty()) p.poll(job, "(${net.prepareJs})(${quote(wanted)})", 200) { ok -> Log.add(net.name, if (ok) "вкладка выбрана" else "вкладка не найдена") }
        p.after(job, firstWait * (2 + attempt) / 3) { next() } // каждая следующая попытка ждёт дольше
    }

    /** Пришёл ответ для ленты feed. */
    fun got(feed: String) { if (feed == wanted) finish("done") }

    /** Сеть отказала: не повторяем. */
    fun stop() { if (wanted.isNotEmpty()) finish(net.limits.state) }

    private fun finish(state: String) {
        page?.cancel()
        page?.rest()
        val feed = wanted
        wanted = ""
        Log.add(net.name, "итог: $state")
        val after = then
        then = null
        if (after != null) after() else status(feed, state)
    }

    /** Android закрыл страницу, чтобы освободить память. */
    fun died() {
        page = null
        Log.add(net.name, "страница закрыта системой")
        if (wanted.isNotEmpty()) next()
    }

    /** Пока приложение свёрнуто, время ожидания не идёт. */
    fun pause() { page?.let { if (wanted.isNotEmpty()) it.cancel(); it.onScreen(false) } }
    fun resume() {
        page?.onScreen(true)
        if (wanted.isNotEmpty()) { attempt = 0; next() }
    }

    fun close() {
        wanted = ""
        page?.destroy()
        page = null
    }
}

/** Короткий журнал загрузки для экрана диагностики. Без имён, текстов и адресов. Живёт только в памяти. */
object Log {
    private val lines = ArrayDeque<String>()

    @Synchronized fun add(who: String, what: String) {
        lines.addLast("${java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.ROOT).format(java.util.Date())} $who: $what")
        if (lines.size > 80) lines.removeFirst()
    }

    @Synchronized fun text(): String = lines.joinToString("\n")
}

fun quote(text: String): String = org.json.JSONObject.quote(text)
