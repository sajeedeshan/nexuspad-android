package com.nexuspad.controller

import android.annotation.SuppressLint
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class GamepadActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var hapticsBridge: HapticsBridge
    private var targetHost: String = "192.168.8.140:8765"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Keep screen permanently awake during gaming
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContentView(R.layout.activity_gamepad)
        enableImmersiveFullscreen()

        targetHost = intent.getStringExtra(EXTRA_HOST) ?: "192.168.8.140:8765"
        hapticsBridge = HapticsBridge(this)

        webView = findViewById(R.id.gamepadWebView)
        webView.setBackgroundColor(Color.parseColor("#0A0C10"))
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null)

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.allowFileAccess = true
        settings.allowContentAccess = true
        settings.cacheMode = WebSettings.LOAD_NO_CACHE
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW

        // Expose native Android amplitude vibration API to gamepad.js
        webView.addJavascriptInterface(hapticsBridge, "AndroidBridge")
        webView.webChromeClient = WebChromeClient()
        webView.webViewClient = object : WebViewClient() {
            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                // If live HTTP server didn't respond on initial load, fall back cleanly to bundled offline UI
                if (request.isForMainFrame && !view.url.orEmpty().startsWith("file://")) {
                    loadBundledGamepad()
                }
            }
        }

        // Load bundled local UI immediately with target PC host (instant zero-lag startup + auto-connects WS)
        loadBundledGamepad()
    }

    private fun loadBundledGamepad() {
        val encodedHost = Uri.encode(targetHost)
        webView.loadUrl("file:///android_asset/www/index.html?host=$encodedHost")
    }

    private fun enableImmersiveFullscreen() {
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            enableImmersiveFullscreen()
        }
    }

    override fun onDestroy() {
        hapticsBridge.stopVibration()
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        const val EXTRA_HOST = "extra_host"
    }
}
