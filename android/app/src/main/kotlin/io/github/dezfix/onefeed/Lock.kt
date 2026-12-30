package io.github.dezfix.onefeed

import android.app.Activity
import android.app.KeyguardManager
import android.graphics.Color
import android.os.SystemClock
import android.view.Gravity
import android.widget.Button
import android.widget.FrameLayout

/** Вход по отпечатку или PIN телефона. Проверяет сам Android, приложение узнаёт только «да» или «нет». */
class Lock(private val activity: Activity, private val root: FrameLayout) {
    private val guard = activity.getSystemService(KeyguardManager::class.java)
    private val saved = activity.getSharedPreferences("lock", 0) // нужно знать до запуска ядра, поэтому хранится отдельно
    private var hiddenAt = 0L
    private var asking = false
    var closed = false
        private set
    private val cover = FrameLayout(activity).apply {
        setBackgroundColor(activity.getColor(R.color.ink))
        isClickable = true
        elevation = 100f // выше ленты и окон сетей
        addView(Button(activity, null, android.R.attr.borderlessButtonStyle).apply {
            text = "Разблокировать"
            setTextColor(Color.WHITE)
            isAllCaps = false
            textSize = 18f
            setOnClickListener { ask() }
        }, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
    }

    var enabled: Boolean
        get() = saved.getBoolean("on", false)
        set(value) { if (value != enabled) saved.edit().putBoolean("on", value).apply() }

    fun possible(): Boolean = guard.isDeviceSecure

    fun hidden() { if (!closed) hiddenAt = SystemClock.elapsedRealtime() }

    /** Первый запуск или возвращение больше чем через минуту. Без блокировки на самом телефоне проверять нечем. */
    fun shown() {
        if (closed || !enabled || !possible()) return
        if (hiddenAt != 0L && SystemClock.elapsedRealtime() - hiddenAt < 60_000) return
        closed = true
        root.addView(cover, FrameLayout.LayoutParams(-1, -1))
        ask()
    }

    @Suppress("DEPRECATION")
    private fun ask() {
        if (asking) return
        val question = guard.createConfirmDeviceCredentialIntent("Orbifeed", "Подтвердите, что это вы") ?: return answer(true) // блокировку телефона сняли
        asking = true
        activity.startActivityForResult(question, ASK)
    }

    fun answer(ok: Boolean) {
        asking = false
        if (!ok) return
        closed = false
        root.removeView(cover)
    }

    companion object { const val ASK = 9 }
}
