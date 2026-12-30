package io.github.dezfix.onefeed

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.net.ConnectivityManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Обновления из открытого репозитория на GitHub. О телефоне и пользователе ничего не сообщает.
 * Состояния: checking, latest, offline, found (ждёт разрешения скачать), loading, ready, installing, failed.
 * Чужой APK Android не поставит: подпись должна совпасть с установленной.
 */
class Updater(private val context: Context, private val current: Long, private val base: String = BASE,
              private val confirm: (Intent) -> Unit, private val tell: (state: String, version: String, percent: Int) -> Unit) {
    private class Release(val code: Long, val name: String, val file: String, val size: Long, val sha: String)

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val apk = File(context.cacheDir, "update.apk")
    private var release: Release? = null
    private var checkedAt = 0L
    /** Что нового в найденной версии: JSON-список строк. */
    @Volatile var notes = "[]"
        private set
    @Volatile private var closed = false
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) = installed(i)
    }

    init {
        ContextCompat.registerReceiver(context, receiver, IntentFilter(ACTION), ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    private fun say(state: String, percent: Int = 0) {
        val version = release?.name.orEmpty()
        main.post { if (!closed) tell(state, version, percent) }
    }

    /** Повторный запуск приложения из фона: не чаще раза в полчаса. */
    fun checkIfOld() { if (System.currentTimeMillis() - checkedAt > 30 * 60_000L) check() }

    fun check() {
        checkedAt = System.currentTimeMillis()
        worker.execute {
            say("checking")
            try {
                val j = JSONObject(open("version.json").inputStream.use { it.readBytes().decodeToString() })
                val r = Release(j.getLong("code"), j.getString("name"), j.getString("file"), j.getLong("size"), j.getString("sha256"))
                require(FILE.matches(r.file) && r.size in 1..MAX)
                if (r.code <= current) { release = null; apk.delete(); return@execute say("latest") }
                release = r
                notes = (j.optJSONArray("notes") ?: JSONArray()).toString()
                val metered = context.getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered
                if (sum(apk) == r.sha) say("ready") else if (metered) say("found") else if (download(r)) say("ready")
            } catch (_: Exception) {
                checkedAt = 0
                say("offline")
            }
        }
    }

    /** Пользователь нажал «Обновить». */
    fun install() = worker.execute {
        val r = release ?: return@execute
        try {
            if (sum(apk) != r.sha && !download(r)) return@execute
            say("installing")
            commit(r)
        } catch (_: Exception) { say("failed") }
    }

    private fun open(file: String) = (URL(base + file).openConnection() as HttpURLConnection).apply {
        connectTimeout = 15_000
        readTimeout = 30_000
        useCaches = false
        setRequestProperty("User-Agent", "orbifeed") // обычная подпись Android выдаёт модель телефона
        if (responseCode != 200) throw java.io.IOException("код $responseCode")
    }

    private fun download(r: Release): Boolean {
        say("loading")
        try {
            open(r.file).inputStream.use { input ->
                apk.outputStream().use { out ->
                    val buffer = ByteArray(64 * 1024)
                    var done = 0L
                    var shown = 0
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        done += n
                        if (done > r.size) throw java.io.IOException("файл больше обещанного")
                        out.write(buffer, 0, n)
                        val percent = (done * 100 / r.size).toInt()
                        if (percent >= shown + 5) { shown = percent; say("loading", percent) }
                    }
                }
            }
            if (sum(apk) == r.sha) return true
        } catch (_: java.io.IOException) { /* сообщим ниже */ }
        apk.delete()
        say("failed")
        return false
    }

    private fun sum(file: File): String {
        if (!file.exists()) return ""
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) { val n = input.read(buffer); if (n < 0) break; digest.update(buffer, 0, n) }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    private fun commit(r: Release) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(context.packageName)
        // Android 12+ может обновить приложение без лишнего вопроса, если пользователь уже разрешил установку
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            session.openWrite("app", 0, r.size).use { out ->
                apk.inputStream().use { it.copyTo(out) }
                session.fsync(out)
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            session.commit(PendingIntent.getBroadcast(context, id, Intent(ACTION).setPackage(context.packageName), flags).intentSender)
        }
    }

    private fun installed(i: Intent) {
        when (i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                say("ready") // если пользователь передумает, кнопка останется
                IntentCompat.getParcelableExtra(i, Intent.EXTRA_INTENT, Intent::class.java)?.let(confirm)
            }
            PackageInstaller.STATUS_SUCCESS -> Unit
            PackageInstaller.STATUS_FAILURE_ABORTED -> say("ready")
            else -> say("failed")
        }
    }

    fun close() {
        closed = true
        context.unregisterReceiver(receiver)
        worker.shutdown()
    }

    companion object {
        private const val BASE = "https://github.com/DezFix/orbifeed/releases/latest/download/"
        private const val ACTION = "io.github.dezfix.onefeed.INSTALLED"
        private const val MAX = 300L * 1024 * 1024
        private val FILE = Regex("[a-z-]+-\\d+\\.apk")
    }
}
