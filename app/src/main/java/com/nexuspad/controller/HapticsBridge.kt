package com.nexuspad.controller

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.webkit.JavascriptInterface
import org.json.JSONArray
import kotlin.math.max
import kotlin.math.min

/**
 * Native Android Hardware Haptics Bridge exposed to the controller UI as `window.AndroidBridge`.
 * Uses VibrationEffect amplitude control (1..255) to emulate realistic dual-motor console rumble.
 */
class HapticsBridge(context: Context) {

    private val vibrator: Vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val manager = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
        manager.defaultVibrator
    } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
    }

    private fun clampAmp(amp: Int): Int = min(255, max(1, amp))

    @JavascriptInterface
    fun vibrate(durationMs: Int, amplitude: Int) {
        val dur = max(5, durationMs).toLong()
        val amp = clampAmp(amplitude)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val effect = if (vibrator.hasAmplitudeControl()) {
                VibrationEffect.createOneShot(dur, amp)
            } else {
                VibrationEffect.createOneShot(dur, VibrationEffect.DEFAULT_AMPLITUDE)
            }
            vibrator.vibrate(effect)
        } else {
            @Suppress("DEPRECATION")
            vibrator.vibrate(dur)
        }
    }

    @JavascriptInterface
    fun vibratePattern(patternJson: String, amplitude: Int) {
        try {
            val arr = JSONArray(patternJson)
            if (arr.length() == 0) return
            val timings = LongArray(arr.length())
            val amps = IntArray(arr.length())
            val clampedAmp = clampAmp(amplitude)

            for (i in 0 until arr.length()) {
                timings[i] = max(5, arr.getInt(i)).toLong()
                amps[i] = if (i % 2 == 0) clampedAmp else 0
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val effect = if (vibrator.hasAmplitudeControl()) {
                    VibrationEffect.createWaveform(timings, amps, -1)
                } else {
                    VibrationEffect.createWaveform(longArrayOf(0L) + timings, -1)
                }
                vibrator.vibrate(effect)
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(longArrayOf(0L) + timings, -1)
            }
        } catch (_: Exception) {
        }
    }

    /**
     * Translates Xbox/PlayStation dual-motor force-feedback bytes (0..255)
     * into authentic hardware actuator waveforms.
     */
    @JavascriptInterface
    fun rumble(largeMotor: Int, smallMotor: Int) {
        val heavy = min(255, max(0, largeMotor))
        val light = min(255, max(0, smallMotor))
        if (heavy < 10 && light < 10) {
            stopVibration()
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && vibrator.hasAmplitudeControl()) {
            val timings: LongArray
            val amps: IntArray

            if (heavy > 90 && light > 60) {
                // Combined explosion / impact + high-frequency rattle
                timings = longArrayOf(55, 14, 30, 14, 65)
                amps = intArrayOf(clampAmp(heavy), 0, clampAmp(light), 0, clampAmp((heavy * 0.85).toInt()))
            } else if (heavy >= light) {
                // Deep low-frequency thump
                val dur = (45 + (heavy / 255.0) * 120).toLong()
                timings = longArrayOf(dur)
                amps = intArrayOf(clampAmp(heavy))
            } else {
                // Crisp high-frequency buzz (engine rev, gravel, weapon recoil)
                timings = longArrayOf(18, 12, 18, 12, 18)
                amps = intArrayOf(clampAmp(light), 0, clampAmp(light), 0, clampAmp(light))
            }
            vibrator.vibrate(VibrationEffect.createWaveform(timings, amps, -1))
        } else {
            val combined = max(heavy, light)
            vibrate((25 + (combined / 255.0) * 100).toInt(), combined)
        }
    }

    @JavascriptInterface
    fun stopVibration() {
        try {
            vibrator.cancel()
        } catch (_: Exception) {
        }
    }
}
