package io.github.dezfix.onefeed

import android.os.Handler
import android.os.Looper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Настоящие настройки X, но страница поддельная и отдаётся с самого эмулятора. */
@RunWith(AndroidJUnit4::class)
class FeedLoaderTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val main = Handler(Looper.getMainLooper())
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val asked = CopyOnWriteArrayList<String>()
    private val states = LinkedBlockingQueue<String>()
    private val bodies = CopyOnWriteArrayList<Caught>()
    private var loader: FeedLoader? = null

    /** answer(путь, который раз его просят) -> код и тело; null — не отвечать. */
    private fun serve(answer: (String, Int) -> Pair<Int, String>?) = Thread {
        while (!server.isClosed) try {
            val socket = server.accept()
            Thread {
                val path = socket.getInputStream().bufferedReader().readLine().orEmpty().split(" ").getOrElse(1) { "" }
                asked += path
                val (code, body) = (if (path == "/home") 200 to PAGE else answer(path, asked.count { it == path })) ?: return@Thread
                val bytes = body.toByteArray()
                try { socket.getOutputStream().apply {
                    write("HTTP/1.1 $code X\r\nContent-Type: ${if (path == "/home") "text/html" else "application/json"}\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
                    write(bytes); flush()
                } } catch (_: java.io.IOException) { } // страницу закрыли раньше, чем пришёл ответ
                socket.close()
            }.start()
        } catch (_: java.io.IOException) { return@Thread }
    }.start()

    private fun load(feed: String, tries: Int = 3): String? {
        if (!Python.isStarted()) Python.start(AndroidPlatform(context))
        val all = JSONArray(Python.getInstance().getModule("core.server").callAttr("nets_json").toString())
        val site = "http://127.0.0.1:${server.localPort}"
        val config = (0 until all.length()).map { all.getJSONObject(it) }.first { it.getString("id") == "x" }
            .put("origins", JSONArray(listOf(site))).put("sites", JSONArray(listOf(site)))
            .put("feeds", JSONObject().put("subs", "$site/home").put("me", "$site/home"))
        val net = Net(config)
        val js = context.assets.open("capture.js").bufferedReader().readText()
        main.post {
            loader = FeedLoader(net, 6_000, tries, {
                NetPage(context, net, js, { _, c ->
                    bodies += c
                    val real = if ("Latest" in c.url) "subs" else "me"
                    if (net.limits.check(c)) loader!!.stop() else if (c.status == 200) loader!!.got(real)
                }, { loader!!.died() })
            }) { f, s -> states += "$f $s" }
            loader!!.refresh(feed)
        }
        return states.poll(50, TimeUnit.SECONDS)
    }

    @After fun stop() { server.close(); InstrumentationRegistry.getInstrumentation().runOnMainSync { loader?.close() } }

    @Test fun switchesToSubscriptions() {
        serve { path, _ -> 200 to if ("Latest" in path) POSTS else "{}" }
        assertEquals("subs done", load("subs"))
        assertTrue(bodies.any { "Latest" in it.url && "tweet_results" in it.body })
    }

    @Test fun repeatsWhenThereIsNoAnswer() {
        serve { path, n -> if ("Latest" in path && n == 1) null else 200 to POSTS }
        assertEquals("subs done", load("subs"))
        assertEquals("$asked\n${Log.text()}", 2, asked.count { it == "/home" })
    }

    @Test fun emptyAnswerIsNotAnError() {
        serve { _, _ -> 200 to "{}" }
        assertEquals("me done", load("me"))
    }

    @Test fun limitIsReported() {
        serve { _, _ -> 429 to "{}" }
        assertEquals("me limited", load("me"))
    }

    @Test fun lockedAccountStopsLoading() {
        serve { _, _ -> 200 to """{"errors":[{"code":326,"message":"locked"}],"data":{}}""" }
        assertEquals("me locked", load("me"))
        main.post { loader!!.refresh("me") } // сеть отказала: страницу больше не открываем
        assertEquals("me locked", states.poll(50, TimeUnit.SECONDS))
        assertEquals(1, asked.count { it == "/home" })
    }

    @Test fun pageSleepsAfterWorkAndWakesForTheNext() {
        serve { _, _ -> 200 to POSTS }
        assertEquals("me done", load("me"))
        val page = loader!!.page!!
        assertTrue(page.awake)
        Thread.sleep(8_000)
        assertTrue("страница не уснула", !page.awake)
        main.post { loader!!.refresh("me") }
        assertEquals("me done", states.poll(50, TimeUnit.SECONDS))
        assertTrue("страница не проснулась", page.awake)
    }

    @Test fun forgottenPageIsClosedAndOpensAgain() {
        serve { _, _ -> 200 to POSTS }
        assertEquals("me done", load("me"))
        InstrumentationRegistry.getInstrumentation().runOnMainSync { loader!!.page!!.expired() }
        assertTrue("страница осталась в памяти", loader!!.page == null)
        val again = LinkedBlockingQueue<String>()
        main.post { loader!!.reopen("subs") { again += "готово" } }
        assertEquals("готово", again.poll(50, TimeUnit.SECONDS))
        assertTrue(bodies.any { "Latest" in it.url } && loader!!.page != null)
        assertTrue("лишнее сообщение об обновлении", states.isEmpty())
    }

    @Test fun givesUpAfterAllTries() {
        serve { _, _ -> null }
        assertEquals("me failed", load("me", tries = 2))
        assertEquals(2, asked.count { it == "/home" })
    }

    private companion object {
        const val POSTS = """{"tweet_results":{}}"""
        const val PAGE = """<!DOCTYPE html><div role="tablist"><a role="tab" aria-selected="true">1</a><a role="tab" aria-selected="false">2</a></div><script>
            const tabs = [...document.querySelectorAll('[role=tab]')], ask = (n) => fetch('/graphql/q/' + n).catch(() => {});
            tabs.forEach((t, i) => t.onclick = () => { tabs.forEach((o) => o.setAttribute('aria-selected', o === t)); ask(i ? 'HomeLatestTimeline' : 'HomeTimeline'); });
            ask('HomeTimeline');</script>"""
    }
}
