package io.github.dezfix.onefeed

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LimitsTest {
    private var time = 1_000_000_000L
    private val limits = Limits { time }
    private fun answer(status: Int = 200, stop: String = "", page: String = "https://x.com/home") = limits.check(Caught("", page, status, "", stop))
    private fun minutes() = (limits.until - time) / 60_000

    @Test fun ordinaryAnswersChangeNothing() {
        assertFalse(answer())
        assertFalse(answer(status = 500))
        assertFalse(limits.blocked())
    }

    @Test fun waitsLongerWhenAskedAgain() {
        assertTrue(answer(status = 429))
        assertTrue(answer(status = 429)) // тот же отказ, срок не растёт
        assertEquals(15, minutes())
        for (expected in listOf(30L, 60L, 60L)) { time = limits.until; assertFalse(limits.blocked()); answer(status = 429); assertEquals(expected, minutes()) }
        time = limits.until + 2 * Limits.HOUR
        answer(status = 429)
        assertEquals(15, minutes())
    }

    @Test fun lockIsStrongerThanWaitingAndSurvivesRestart() {
        answer(status = 429)
        answer(page = "https://x.com/account/access")
        assertEquals("locked", limits.state)
        answer(status = 429)
        assertEquals("locked", limits.state)
        val next = Limits { time }.apply { restore(limits.save()) }
        assertTrue(next.blocked())
        assertEquals("locked", next.state)
        next.clear()
        assertFalse(next.blocked())
    }

    @Test fun pagesOpenWithAPause() {
        assertEquals(0, limits.left())
        limits.used(opened = true)
        assertEquals(Limits.GAP, limits.left())
        time += 500
        assertEquals(Limits.GAP - 500, limits.left())
        limits.used(opened = false)
        assertEquals(2, limits.lastHour())
        time += Limits.HOUR - 100
        assertEquals(1, limits.lastHour())
    }
}
