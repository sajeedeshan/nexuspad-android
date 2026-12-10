# Keep JavaScriptInterface methods used by WebView
-keepclassmembers class com.nexuspad.controller.HapticsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
