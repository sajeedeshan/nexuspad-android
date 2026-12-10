@echo off
title Build NexusPad Android APK
color 0b
cd /d "%~dp0"

echo ======================================================================
echo    NEXUSPAD ANDROID - APK BUILDER
echo ======================================================================
echo.

where gradle >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo [INFO] Gradle / Android SDK is not installed on this PC.
    echo.
    echo  HOW TO BUILD YOUR APK (2 EASY OPTIONS):
    echo   Option 1 (Android Studio):
    echo     Open this folder ('nexuspad-android') in Android Studio and click:
    echo     Build -^> Build Bundle(s) / APK(s) -^> Build APK(s)
    echo.
    echo   Option 2 (Cloud Build - Zero Install via GitHub Actions):
    echo     Push this folder to a GitHub repo and run the included workflow:
    echo     .github/workflows/build-apk.yml to download NexusPad.apk!
    echo.
    pause
    exit /b 0
)

gradle assembleDebug
if %ERRORLEVEL% EQU 0 (
    echo.
    echo [SUCCESS] APK built at:
    echo   app\build\outputs\apk\debug\app-debug.apk
) else (
    echo [ERROR] Build failed. Make sure Android SDK 34 and JDK 17 are installed.
)
pause
