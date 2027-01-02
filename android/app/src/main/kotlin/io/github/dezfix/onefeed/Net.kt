package io.github.dezfix.onefeed

import android.net.Uri
import android.webkit.CookieManager
import android.webkit.WebStorage
import org.json.JSONArray
import org.json.JSONObject

/** Описание сети. Приходит из Python (core/nets), поэтому новая сеть не требует менять Kotlin. */
class Net(private val c: JSONObject) {
    val id: String = c.getString("id")
    val name: String = c.getString("name")
    val home: String = c.getString("home")
    val login: String = c.getString("login")
    val notices: String = c.getString("notices")
    val prepareJs: String = c.getString("prepare_js")
    /** Функция, которая находит на странице имя вошедшего человека. */
    val meJs: String = c.getString("me_js")
    /** Адрес, который сам переходит на профиль вошедшего человека. null — сеть такого не умеет. */
    fun meUrl(): String? {
        val pattern = c.getString("me_cookie").ifEmpty { return null }
        val id = Regex(pattern).find(CookieManager.getInstance().getCookie(origins.first()).orEmpty())?.groupValues?.get(1) ?: return null
        return c.getString("me_url").replace("{id}", id)
    }
    /** Каким адресом заканчивается ответ сети о том, кто вошёл. */
    private val meAnswer = c.getString("me_answer").ifEmpty { null }?.let { Regex(it) }
    fun tellsMe(url: String) = meAnswer?.containsMatchIn(url.substringBefore('?')) == true
    val personLink: String = c.getString("person_link")
    fun actJs(kind: String): String = c.getJSONObject("acts").getString(kind)
    val capture: String = c.getString("capture")
    /** Адрес ответа однозначно говорит, какая это лента. */
    val exact: Boolean = c.getBoolean("exact")
    val marker: JSONArray = c.getJSONArray("marker")
    /** Коды ошибок, после которых обращаться к сети нельзя. */
    val stops: JSONObject = c.getJSONObject("stops")
    val limits = Limits()
    val origins: Set<String> = c.getJSONArray("origins").strings().toSet()
    private val sites = c.getJSONArray("sites").strings()

    fun feedUrl(feed: String): String = c.getJSONObject("feeds").getString(feed)
    fun publishUrl(text: String): String = c.getString("publish").replace("{text}", Uri.encode(text))
    fun replyUrl(key: String, postUrl: String, text: String): String =
        c.getString("reply").ifEmpty { postUrl }.replace("{url}", postUrl).replace("{key}", key).replace("{text}", Uri.encode(text))
    /** Где у сети комментарии к посту. */
    fun threadUrl(postUrl: String): String = c.getString("thread").ifEmpty { postUrl }.replace("{url}", postUrl)
    /** Комментарии лежат не на странице самого поста. */
    val apart: Boolean = c.getString("thread").isNotEmpty()
    /** Сеть увела страницу на проверку или на сообщение о блокировке. Пусто — обычная страница. */
    fun wall(url: String): String {
        val walls = c.getJSONObject("walls")
        val path = Uri.parse(url).path.orEmpty()
        return walls.keys().asSequence().firstOrNull { path.startsWith(it) }?.let { walls.getString(it) }.orEmpty()
    }
    /** who: «имя» или «имя/вкладка». */
    fun profileUrl(who: String): String {
        val tabs = c.getJSONArray("tabs")
        val path = List(tabs.length()) { tabs.getJSONObject(it) }.firstOrNull { it.getString("id") == who.substringAfter("/", "") }?.getString("path").orEmpty()
        return c.getString("profile").replace("{user}", Uri.encode(who.substringBefore("/"))) + path
    }
    /** kind: p — посты, u — люди. */
    fun searchUrl(kind: String, text: String): String = c.getJSONObject("search").getString(kind).replace("{text}", Uri.encode(text))

    fun owns(url: String): Boolean {
        val host = Uri.parse(url).host ?: return false
        return sites.any { site -> Uri.parse(site).host!!.removePrefix("www.").let { host == it || host.endsWith(".$it") } }
    }

    fun loggedIn(): Boolean = cookieNames(origins.first()).contains(c.getString("login_cookie"))

    /** Это главный сайт сети, а не тот, через который она только пускает (Threads входит через Instagram). */
    fun lives(url: String) = Uri.parse(url).host.orEmpty().removePrefix("www.") == Uri.parse(sites.first()).host!!.removePrefix("www.")

    /** others — сети, где вход остаётся: их куки не трогаем. */
    fun logout(others: List<Net>) {
        val jar = CookieManager.getInstance()
        for (site in sites.filter { s -> others.none { it.lives(s) } }) {
            val host = Uri.parse(site).host!!
            val domain = host.removePrefix("www.")
            for (name in cookieNames(site)) {
                val dead = "$name=; Max-Age=0; Path=/; Secure"
                jar.setCookie(site, dead)
                jar.setCookie(site, "$dead; Domain=$host")
                jar.setCookie(site, "$dead; Domain=.$domain")
            }
            WebStorage.getInstance().deleteOrigin(site)
        }
        jar.flush()
    }

    private fun cookieNames(url: String): List<String> =
        CookieManager.getInstance().getCookie(url).orEmpty().split(";").map { it.substringBefore("=").trim() }.filter { it.isNotEmpty() }
}

fun JSONArray.strings(): List<String> = List(length()) { getString(it) }
