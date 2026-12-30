package io.github.dezfix.onefeed

import android.os.Handler
import android.os.Looper
import org.json.JSONObject

/** Одно нажатие на странице сети. call — функция страницы, которая отвечает done или wait. */
class Act(val kind: String, val id: String, val on: Boolean, val url: String, val call: String)

/**
 * Выполняет нажатия по одному в своём скрытом окне, чтобы чтение ленты и постов им не мешало.
 * Начатое нажатие никогда не повторяется: иначе пост мог бы уйти дважды.
 */
class Actor(private val net: Net, private val makePage: (died: (NetPage) -> Unit) -> NetPage, private val tries: Int = 70, private val report: (JSONObject) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val queue = ArrayDeque<Act>()
    private var page: NetPage? = null
    private var now: Act? = null
    private val rest = Runnable { page?.destroy(); page = null }

    fun add(act: Act) {
        if (!net.loggedIn() || !NetPage.supported()) return tell(act, ok = false, clicked = false)
        if (net.limits.blocked()) return tell(act, ok = false, clicked = false)
        queue.addLast(act)
        if (now == null) next()
    }

    private fun next() {
        main.removeCallbacks(rest)
        if (net.limits.blocked()) while (queue.isNotEmpty()) tell(queue.removeFirst(), ok = false, clicked = false)
        val act = queue.removeFirstOrNull()
        now = act
        if (act == null) { page?.rest(); main.postDelayed(rest, 30_000); return } // лишнее окно зря занимает память
        val p = page ?: makePage { died() }.also { page = it }
        val job = p.start(act.url)
        p.poll(job, act.call, tries) { ok ->
            if (ok) finish(act, ok = true, clicked = true)
            else p.web.evaluateJavascript("!!window.__clicked") {
                // Страница ушла на другой адрес и забыла о нажатии: пост мог уйти, поэтому честно говорим «не подтверждено»
                val moved = act.kind == "send" && p.web.url?.substringBefore("?") != act.url.substringBefore("?")
                finish(act, ok = false, clicked = moved || it == "true")
            }
        }
    }

    private fun finish(act: Act, ok: Boolean, clicked: Boolean) {
        if (now !== act) return
        Log.add(net.name, "${act.kind}: ${if (ok) "выполнено" else if (clicked) "нажато, ответа нет" else "кнопка не найдена"}")
        tell(act, ok, clicked)
        page?.cancel()
        if (act.kind == "send" && !ok) { page?.destroy(); page = null } // не оставляем на странице недописанный текст
        // Даём странице время отправить нажатие, прежде чем открыть следующую
        main.postDelayed({ if (now === act) next() }, 1_500)
    }

    private fun died() {
        page = null
        now?.let { finish(it, ok = false, clicked = true) } // нажатие могло успеть уйти
    }

    private fun tell(act: Act, ok: Boolean, clicked: Boolean) =
        report(JSONObject().put("kind", act.kind).put("id", act.id).put("on", act.on).put("ok", ok).put("clicked", clicked).put("paused", !ok && !clicked && net.limits.blocked()))

    fun close() {
        main.removeCallbacksAndMessages(null)
        queue.clear()
        now = null
        page?.destroy()
        page = null
    }
}
