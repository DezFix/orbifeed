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
    val likeJs: String = c.getString("like_js")
    val capture: String = c.getString("capture")
    /** Адрес ответа однозначно говорит, какая это лента. */
    val exact: Boolean = c.getBoolean("exact")
    val marker: String = c.getString("marker")
    val origins: Set<String> = c.getJSONArray("origins").strings().toSet()
    private val sites = c.getJSONArray("sites").strings()

    fun feedUrl(feed: String): String = c.getJSONObject("feeds").getString(feed)
    fun publishUrl(text: String): String = c.getString("publish").replace("{text}", Uri.encode(text))
    fun replyUrl(key: String, postUrl: String): String = c.getString("reply").ifEmpty { postUrl }.replace("{key}", key)

    fun owns(url: String): Boolean {
        val host = Uri.parse(url).host ?: return false
        return sites.any { site -> Uri.parse(site).host!!.removePrefix("www.").let { host == it || host.endsWith(".$it") } }
    }

    fun loggedIn(): Boolean = cookieNames(origins.first()).contains(c.getString("login_cookie"))

    fun logout() {
        val jar = CookieManager.getInstance()
        for (site in sites) {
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
