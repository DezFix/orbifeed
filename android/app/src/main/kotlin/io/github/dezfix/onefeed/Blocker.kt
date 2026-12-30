package io.github.dezfix.onefeed

import android.content.Context
import android.net.Uri

/** Блокировка рекламы и трекеров по адресам из EasyList и EasyPrivacy. Список собирается на GitHub. */
class Blocker(context: Context) {
    @Volatile private var hosts: Set<String> = emptySet()

    init {
        Thread { hosts = context.assets.open("blocklist.txt").bufferedReader().useLines { lines -> lines.filter { it.isNotEmpty() && it[0] != '#' }.toHashSet() } }.start()
    }

    fun blocks(url: Uri, page: String?): Boolean {
        val host = url.host ?: return false
        val site = page?.let { Uri.parse(it).host }?.removePrefix("www.")
        if (site != null && (host == site || host.endsWith(".$site"))) return false
        var part = host
        while (part.contains('.')) {
            if (part in hosts) return true
            part = part.substringAfter('.')
        }
        return false
    }
}
