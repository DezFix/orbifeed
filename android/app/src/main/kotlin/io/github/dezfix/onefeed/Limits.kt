package io.github.dezfix.onefeed

import org.json.JSONObject

/**
 * Бережёт аккаунт в одной сети: страницы открываются не подряд, а после отказа сети приложение к ней не обращается.
 * limited — сеть просит подождать, locked — просит подтвердить, что это вы, suspended — аккаунт заблокирован.
 * Проверки сети приложение не обходит: их проходит сам человек на её странице. Все вызовы идут из главного потока.
 */
class Limits(private val now: () -> Long = System::currentTimeMillis) {
    var state = ""
        private set
    var until = 0L
        private set
    private var step = 0L
    private var last = -GAP
    private val visits = ArrayDeque<Long>()
    var changed: () -> Unit = {}

    fun blocked() = now() < until

    /** Сколько ждать до следующего открытия страницы. */
    fun left(): Long = (last + GAP - now()).coerceIn(0, GAP)

    /** Страница открыта или прокручена. */
    @Synchronized fun used(opened: Boolean) {
        if (opened) last = now()
        visits.addLast(now())
        while (visits.first() < now() - HOUR) visits.removeFirst()
    }

    /** Для экрана диагностики, он спрашивает из другого потока. */
    @Synchronized fun lastHour() = visits.count { it > now() - HOUR }

    /** Смотрит, не отказала ли сеть. true — отказала, обращаться к ней пока нельзя. */
    fun check(c: Caught): Boolean {
        stop(if ("/account/access" in c.page) "locked" else c.stop.ifEmpty { if (c.status == 429) "limited" else return false })
        return true
    }

    private fun stop(why: String) {
        if (blocked() && (why == state || why == "limited")) return // несколько отказов подряд — это один и тот же
        val again = state == "limited" && now() - until < HOUR
        step = if (why != "limited") DAY else if (again) (step * 2).coerceIn(QUARTER, HOUR) else QUARTER
        state = why
        until = now() + step
        changed()
    }

    /** Человек сам побывал на странице сети или вышел из аккаунта. */
    fun clear() {
        if (until == 0L) return
        state = ""
        until = 0
        changed()
    }

    fun save(): String = JSONObject().put("state", state).put("until", until).put("step", step).toString()

    fun restore(text: String) {
        val o = try { JSONObject(text) } catch (_: Exception) { return }
        if (o.optLong("until") > now() + DAY) return // часы телефона переводили
        state = o.optString("state")
        until = o.optLong("until")
        step = o.optLong("step")
    }

    companion object {
        const val GAP = 2_000L
        const val QUARTER = 15 * 60_000L
        const val HOUR = 60 * 60_000L
        const val DAY = 24 * HOUR
    }
}
