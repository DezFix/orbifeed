package io.github.dezfix.onefeed

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/** Ядро само ходит в интернет за видео и языками: на Android у Python должны работать сертификаты. */
@RunWith(AndroidJUnit4::class)
class CoreNetTest {
    @Test fun secureConnectionWorks() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        if (!Python.isStarted()) Python.start(AndroidPlatform(context))
        val answer = Python.getInstance().getModule("core.langs").callAttr("fetch", "https://raw.githubusercontent.com/github/gitignore/main/README.md")
        assertEquals(200, answer.get("status")!!.toInt())
        answer.callAttr("close")
    }
}
