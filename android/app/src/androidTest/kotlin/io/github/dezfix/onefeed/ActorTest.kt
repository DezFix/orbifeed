package io.github.dezfix.onefeed

import android.webkit.CookieManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Настоящие команды для X на поддельной странице: каждое нажатие должно случиться ровно один раз. */
@RunWith(AndroidJUnit4::class)
class ActorTest {
    private val tools = InstrumentationRegistry.getInstrumentation()
    private val context = tools.targetContext
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val site = "http://127.0.0.1:${server.localPort}"
    private val clicks = CopyOnWriteArrayList<String>()
    private val results = LinkedBlockingQueue<JSONObject>()
    private var actor: Actor? = null

    private fun open(page: String): Net {
        Thread {
            while (!server.isClosed) try {
                server.accept().use { socket ->
                    val path = socket.getInputStream().bufferedReader().readLine().orEmpty().split(" ").getOrElse(1) { "" }
                    if (path.startsWith("/click/")) clicks += path.removePrefix("/click/")
                    val bytes = page.toByteArray()
                    socket.getOutputStream().apply {
                        write("HTTP/1.1 200 X\r\nContent-Type: text/html\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
                        write(bytes); flush()
                    }
                }
            } catch (_: java.io.IOException) { }
        }.start()
        if (!Python.isStarted()) Python.start(AndroidPlatform(context))
        val all = JSONArray(Python.getInstance().getModule("core.server").callAttr("nets_json").toString())
        val net = Net((0 until all.length()).map { all.getJSONObject(it) }.first { it.getString("id") == "x" }
            .put("origins", JSONArray(listOf(site))).put("sites", JSONArray(listOf(site))))
        val js = context.assets.open("capture.js").bufferedReader().readText()
        tools.runOnMainSync {
            CookieManager.getInstance().setCookie(site, "auth_token=1")
            actor = Actor(net, { died -> NetPage(context, net, js, { _, _ -> }, died) }, 12) { results += it }
        }
        return net
    }

    private fun act(net: Net, kind: String, on: Boolean, args: String) =
        tools.runOnMainSync { actor!!.add(Act(kind, "x:1", on, "$site/page", "(${net.actJs(kind)})($args)")) }

    private fun result(): String = results.poll(40, TimeUnit.SECONDS)?.let { "${it.getString("kind")} ok=${it.getBoolean("ok")} clicked=${it.getBoolean("clicked")}" } ?: "нет ответа"

    @After fun stop() { server.close(); tools.runOnMainSync { actor?.close() } }

    @Test fun likesOnce() {
        val net = open("$TAP<article><a href='/a/status/1'></a><button data-testid='like' onclick=\"tap('like'); setTimeout(() => this.dataset.testid = 'unlike', 1500)\">1</button></article>")
        act(net, "like", true, "'1', true")
        assertEquals("like ok=true clicked=true", result())
        assertEquals(listOf("like"), clicks.toList())
    }

    @Test fun followsTheRightPerson() {
        val net = open("$TAP<button data-testid='1-follow' aria-label='Follow @anna_b' onclick=\"tap('wrong')\">1</button>" +
            "<button data-testid='2-follow' aria-label='Follow @Anna' onclick=\"tap('anna'); this.dataset.testid = '2-unfollow'\">2</button>")
        act(net, "follow", true, "'anna', true")
        assertEquals("follow ok=true clicked=true", result())
        assertEquals(listOf("anna"), clicks.toList())
    }

    @Test fun sendsOnceAndWaitsForTheWindowToClose() {
        val net = open("$TAP<div id='w'><textarea data-testid='tweetTextarea_0'>Привет</textarea><button data-testid='tweetButton' onclick=\"tap('send'); setTimeout(() => w.remove(), 1500)\">1</button></div>")
        act(net, "send", true, "'Привет', false")
        assertEquals("send ok=true clicked=true", result())
        assertEquals(listOf("send"), clicks.toList())
    }

    @Test fun unconfirmedSendIsNotRepeated() {
        val net = open("$TAP<textarea data-testid='tweetTextarea_0'>Привет</textarea><button data-testid='tweetButton' onclick=\"tap('send')\">1</button>")
        act(net, "send", true, "'Привет', false")
        assertEquals("send ok=false clicked=true", result())
        assertEquals(listOf("send"), clicks.toList())
    }

    @Test fun missingButtonIsReported() {
        val net = open("<p>1</p>")
        act(net, "like", true, "'1', true")
        assertEquals("like ok=false clicked=false", result())
    }

    private companion object { const val TAP = "<!DOCTYPE html><meta charset='utf-8'><script>const tap = (n) => fetch('/click/' + n);</script>" }
}
