package io.github.dezfix.onefeed

import android.content.Intent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.security.MessageDigest
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Вместо GitHub — сервер на самом эмуляторе, вместо новой версии — APK этого же приложения. */
open class UpdaterBase {
    protected val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val apk = File(context.packageResourcePath).readBytes()
    protected val states = LinkedBlockingQueue<String>()
    protected val asked = LinkedBlockingQueue<Intent>()
    private var updater: Updater? = null

    protected fun updater(code: Int, sha: String = MessageDigest.getInstance("SHA-256").digest(apk).joinToString("") { "%02x".format(it) }): Updater {
        val info = """{"code":$code,"name":"0.1.$code","file":"one-feed-$code.apk","size":${apk.size},"sha256":"$sha"}""".toByteArray()
        Thread {
            while (!server.isClosed) try {
                server.accept().use { s ->
                    val path = s.getInputStream().bufferedReader().readLine().orEmpty().split(" ").getOrElse(1) { "" }
                    val body = if (path == "/version.json") info else apk
                    s.getOutputStream().apply { write("HTTP/1.1 200 OK\r\nContent-Length: ${body.size}\r\nConnection: close\r\n\r\n".toByteArray()); write(body); flush() }
                }
            } catch (_: java.io.IOException) { }
        }.start()
        File(context.cacheDir, "update.apk").delete()
        return Updater(context, 5, "http://127.0.0.1:${server.localPort}/", { asked += it }) { s, _, _ -> if (s != "checking" && s != "loading") states += s }.also { updater = it }
    }

    protected fun next(): String? = states.poll(60, TimeUnit.SECONDS)
    /** На мобильной сети приложение ждёт разрешения, поэтому сначала может прийти found. */
    protected fun ready(u: Updater) { u.check(); val s = next(); if (s != "found") assertEquals("ready", s) }

    @After fun stop() { server.close(); updater?.close() }
}

@RunWith(AndroidJUnit4::class)
class UpdaterTest : UpdaterBase() {
    @Test fun sameVersionNeedsNothing() { updater(5).check(); assertEquals("latest", next()) }

    @Test fun brokenFileIsRejected() {
        val u = updater(6, sha = "0".repeat(64))
        u.check()
        val s = next()
        if (s == "found") { u.install(); assertEquals("failed", next()) } else assertEquals("failed", s)
        assertEquals(false, File(context.cacheDir, "update.apk").exists())
    }

    @Test fun newVersionAsksToInstall() {
        val u = updater(6)
        ready(u)
        u.install()
        assertNotNull("Android не спросил об установке: $states", asked.poll(60, TimeUnit.SECONDS))
    }
}

/** Настоящая установка: Android закроет приложение вместе с тестом, результат проверяет tools/smoke.sh. */
@RunWith(AndroidJUnit4::class)
class UpdaterInstall : UpdaterBase() {
    @Test fun installsItself() {
        val u = updater(6)
        ready(u)
        u.install()
        Thread.sleep(40_000)
    }
}
