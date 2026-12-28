package com.mrx.ultrax.bridge

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.content.ContextCompat
import com.mrx.ultrax.control.AppLauncherManager
import com.mrx.ultrax.control.VoiceCommandParser
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Безопасный JS-мост (window.MrxAndroidBridge) для связи веб-интерфейса MRX ULTRA X
 * с нативным запуском приложений Android (PackageManager + Intent) и нативным
 * распознаванием русской речи (SpeechRecognizer, ru-RU) без платных облачных API.
 */
class MrxAndroidBridge(
    private val context: Context,
    private val appLauncher: AppLauncherManager = AppLauncherManager(context),
    private val webViewRef: WebView? = null
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val packageNameRegex = Regex("^[a-zA-Z0-9._]{3,120}$")
    private var speechRecognizer: SpeechRecognizer? = null
    private var preferOfflineSpeech = true
    private var isListening = false
    private var lastPartialText = ""
    @Volatile
    private var speechSessionId = 0

    private fun hasRecordAudioPermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun emitSpeechEvent(payload: JSONObject) {
        val wv = webViewRef ?: return
        val js = "window.__mrxNativeSpeechCallback && window.__mrxNativeSpeechCallback(${payload});"
        mainHandler.post {
            wv.evaluateJavascript(js, null)
        }
    }

    @JavascriptInterface
    fun getBridgeInfoJson(): String {
        return JSONObject().apply {
            put("platform", "android")
            put("isNativeBridge", true)
            put("bridgeVersion", BRIDGE_VERSION)
            put("hostPackage", context.packageName)
            put("sdkInt", Build.VERSION.SDK_INT)
            put("speechRecognitionAvailable", SpeechRecognizer.isRecognitionAvailable(context))
            put("hasRecordAudioPermission", hasRecordAudioPermission())
            put("speechLanguage", "ru-RU")
            put(
                "supportedCommands",
                JSONArray(
                    listOf(
                        "youtube",
                        "telegram",
                        "whatsapp",
                        "chrome",
                        "camera",
                        "settings",
                        "home"
                    )
                )
            )
        }.toString()
    }

    @JavascriptInterface
    fun isSpeechRecognitionAvailable(): String {
        val available = SpeechRecognizer.isRecognitionAvailable(context)
        val granted = hasRecordAudioPermission()
        val message = when {
            !granted -> "Нет разрешения RECORD_AUDIO. Разрешите доступ к микрофону в настройках Android."
            !available -> "На устройстве не найден системный сервис SpeechRecognizer."
            else -> "Android SpeechRecognizer (ru-RU) готов к работе."
        }
        return JSONObject().apply {
            put("available", available)
            put("hasRecordAudioPermission", granted)
            put("language", "ru-RU")
            put("message", message)
        }.toString()
    }

    @JavascriptInterface
    fun startSpeechRecognition(): String {
        if (!hasRecordAudioPermission()) {
            return JSONObject().apply {
                put("started", false)
                put("errorCode", "permission-denied")
                put("message", "Нет разрешения RECORD_AUDIO. Разрешите микрофон для MRX ULTRA X в настройках Android.")
            }.toString()
        }
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            return JSONObject().apply {
                put("started", false)
                put("errorCode", "not-supported")
                put("message", "Распознавание речи Android SpeechRecognizer недоступно на этом устройстве.")
            }.toString()
        }

        mainHandler.post {
            startInternalRecognizer(useOffline = preferOfflineSpeech)
        }
        return JSONObject().apply {
            put("started", true)
            put("language", "ru-RU")
            put("message", "Запуск Android SpeechRecognizer (ru-RU).")
        }.toString()
    }

    @JavascriptInterface
    fun stopSpeechRecognition() {
        mainHandler.post {
            try {
                speechRecognizer?.stopListening()
            } catch (_: Exception) {
            }
            if (isListening && lastPartialText.isNotBlank()) {
                val flushed = lastPartialText
                lastPartialText = ""
                isListening = false
                emitSpeechEvent(JSONObject().put("type", "final").put("text", flushed))
            }
        }
    }

    @JavascriptInterface
    fun cancelSpeechRecognition() {
        mainHandler.post {
            speechSessionId += 1
            isListening = false
            lastPartialText = ""
            try {
                speechRecognizer?.destroy()
            } catch (_: Exception) {
            }
            speechRecognizer = null
        }
    }

    private fun startInternalRecognizer(useOffline: Boolean) {
        val sid = ++speechSessionId
        lastPartialText = ""
        try {
            speechRecognizer?.destroy()
        } catch (_: Exception) {
        }
        isListening = true
        speechRecognizer = SpeechRecognizer.createSpeechRecognizer(context).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    if (sid != speechSessionId) return
                    emitSpeechEvent(JSONObject().put("type", "ready"))
                }

                override fun onBeginningOfSpeech() {}

                override fun onRmsChanged(rmsdB: Float) {
                    if (sid != speechSessionId) return
                    val normalized = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f)
                    emitSpeechEvent(JSONObject().put("type", "rms").put("level", normalized))
                }

                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {
                    if (sid != speechSessionId) return
                    emitSpeechEvent(JSONObject().put("type", "rms").put("level", 0f))
                }

                override fun onError(error: Int) {
                    if (sid != speechSessionId) return
                    if (
                        useOffline &&
                        (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ||
                            error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)
                    ) {
                        preferOfflineSpeech = false
                        startInternalRecognizer(useOffline = false)
                        return
                    }
                    isListening = false
                    if (lastPartialText.isNotBlank() &&
                        (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT)
                    ) {
                        val flushed = lastPartialText
                        lastPartialText = ""
                        emitSpeechEvent(JSONObject().put("type", "final").put("text", flushed))
                        emitSpeechEvent(JSONObject().put("type", "end"))
                        return
                    }
                    val (code, message) = when (error) {
                        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
                            "not-allowed" to "Нет разрешения RECORD_AUDIO."
                        SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
                            "busy" to "Микрофон занят другим приложением или процессом."
                        SpeechRecognizer.ERROR_AUDIO ->
                            "audio-capture" to "Ошибка аудиозаписи. Проверьте микрофон."
                        SpeechRecognizer.ERROR_NO_MATCH ->
                            "no-speech" to "Нет результата: речь не распознана."
                        SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                            "no-speech" to "Нет результата: таймаут ожидания речи."
                        SpeechRecognizer.ERROR_NETWORK,
                        SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                            "network" to "Ошибка сети SpeechRecognizer. Установите офлайн-пакет русского языка."
                        SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
                        SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
                            "language-not-supported" to "Язык ru-RU не установлен на устройстве."
                        else ->
                            "unknown" to "Ошибка Android SpeechRecognizer (код $error)."
                    }
                    emitSpeechEvent(
                        JSONObject()
                            .put("type", "error")
                            .put("code", code)
                            .put("message", message)
                    )
                    emitSpeechEvent(JSONObject().put("type", "end"))
                }

                override fun onResults(results: Bundle?) {
                    if (sid != speechSessionId) return
                    isListening = false
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        ?.trim()
                        .orEmpty()
                    val resolved = text.ifEmpty { lastPartialText.trim() }
                    lastPartialText = ""
                    if (resolved.isNotEmpty()) {
                        emitSpeechEvent(JSONObject().put("type", "final").put("text", resolved))
                    } else {
                        emitSpeechEvent(
                            JSONObject()
                                .put("type", "error")
                                .put("code", "no-speech")
                                .put("message", "Нет результата: речь не распознана.")
                        )
                    }
                    emitSpeechEvent(JSONObject().put("type", "end"))
                }

                override fun onPartialResults(partialResults: Bundle?) {
                    if (sid != speechSessionId) return
                    val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        ?.trim()
                        .orEmpty()
                    if (text.isNotEmpty()) {
                        lastPartialText = text
                        emitSpeechEvent(JSONObject().put("type", "partial").put("text", text))
                    }
                }

                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
        }

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ru-RU")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "ru-RU")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, useOffline)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 400L)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1300L)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L)
        }
        try {
            speechRecognizer?.startListening(intent)
        } catch (_: Exception) {
            isListening = false
            emitSpeechEvent(
                JSONObject()
                    .put("type", "error")
                    .put("code", "busy")
                    .put("message", "Не удалось запустить SpeechRecognizer: микрофон может быть занят.")
            )
            emitSpeechEvent(JSONObject().put("type", "end"))
        }
    }

    fun release() {
        mainHandler.post {
            try {
                speechRecognizer?.destroy()
            } catch (_: Exception) {
            }
            speechRecognizer = null
            isListening = false
        }
    }

    @JavascriptInterface
    fun isAppInstalled(packageName: String): String {
        val cleanPkg = packageName.trim()
        if (!packageNameRegex.matches(cleanPkg)) {
            return JSONObject().apply {
                put("installed", false)
                put("canLaunch", false)
                put("packageName", cleanPkg)
                put("displayName", cleanPkg)
                put("message", "Некорректное имя пакета Android.")
            }.toString()
        }

        val check = appLauncher.checkAppInstalled(cleanPkg, cleanPkg)
        return JSONObject().apply {
            put("installed", check.installed)
            put("canLaunch", check.canLaunch)
            put("packageName", check.packageName)
            put("displayName", check.displayName)
            put("message", check.message)
        }.toString()
    }

    @JavascriptInterface
    fun checkCommand(commandText: String): String {
        val parsed = VoiceCommandParser.parse(commandText.take(200))
            ?: return JSONObject().apply {
                put("matched", false)
                put("installed", false)
                put("canLaunch", false)
                put("requiresConfirmation", false)
                put("message", "Команда не распознана как системное действие Android.")
            }.toString()

        val availability = appLauncher.checkCommandAvailability(parsed)
        return JSONObject().apply {
            put("matched", true)
            put("label", parsed.humanLabel)
            put("installed", availability.installed)
            put("canLaunch", availability.canLaunch)
            put("packageName", availability.packageName)
            put("displayName", availability.displayName)
            put("requiresConfirmation", parsed.requiresConfirmation)
            put("confirmationReason", parsed.confirmationReason)
            put("message", availability.message)
        }.toString()
    }

    @JavascriptInterface
    fun executeVoiceCommand(commandText: String, userConfirmed: Boolean): String {
        val parsed = VoiceCommandParser.parse(commandText.take(200))
            ?: return JSONObject().apply {
                put("executed", false)
                put("success", false)
                put("installed", false)
                put("requiresConfirmation", false)
                put("spokenFeedback", "Команда не распознана как запуск приложения.")
            }.toString()

        if (parsed.requiresConfirmation && !userConfirmed) {
            return JSONObject().apply {
                put("executed", false)
                put("success", false)
                put("installed", true)
                put("requiresConfirmation", true)
                put("confirmationReason", parsed.confirmationReason)
                put("label", parsed.humanLabel)
                put("spokenFeedback", "Требуется подтверждение: ${parsed.humanLabel}.")
            }.toString()
        }

        val availability = appLauncher.checkCommandAvailability(parsed)
        if (!availability.installed || !availability.canLaunch) {
            return JSONObject().apply {
                put("executed", false)
                put("success", false)
                put("installed", availability.installed)
                put("packageName", availability.packageName)
                put("requiresConfirmation", false)
                put("label", parsed.humanLabel)
                put("spokenFeedback", availability.message)
            }.toString()
        }

        val execResult = runOnMainThreadSync {
            appLauncher.executeCommand(parsed)
        } ?: return JSONObject().apply {
            put("executed", false)
            put("success", false)
            put("installed", availability.installed)
            put("packageName", availability.packageName)
            put("label", parsed.humanLabel)
            put("spokenFeedback", "Превышено время ожидания запуска Android Intent.")
        }.toString()

        return JSONObject().apply {
            put("executed", true)
            put("success", execResult.success)
            put("installed", execResult.installed)
            put("packageName", execResult.packageName)
            put("actionType", execResult.actionType)
            put("label", parsed.humanLabel)
            put("spokenFeedback", execResult.spokenFeedback)
        }.toString()
    }

    @JavascriptInterface
    fun launchAppByPackage(packageName: String, displayName: String): String {
        val cleanPkg = packageName.trim()
        if (!packageNameRegex.matches(cleanPkg)) {
            return JSONObject().apply {
                put("success", false)
                put("installed", false)
                put("packageName", cleanPkg)
                put("spokenFeedback", "Некорректное имя пакета.")
            }.toString()
        }

        val visibleApp = appLauncher.getInstalledLauncherApps().firstOrNull { it.packageName == cleanPkg }
            ?: return JSONObject().apply {
                put("success", false)
                put("installed", appLauncher.isPackageInstalled(cleanPkg))
                put("packageName", cleanPkg)
                put("spokenFeedback", "Приложение $displayName не найдено среди доступных для запуска.")
            }.toString()

        val result = runOnMainThreadSync {
            appLauncher.launchPackage(visibleApp.packageName, visibleApp.label)
        } ?: return JSONObject().apply {
            put("success", false)
            put("installed", true)
            put("packageName", visibleApp.packageName)
            put("spokenFeedback", "Таймаут запуска приложения.")
        }.toString()

        return JSONObject().apply {
            put("success", result.success)
            put("installed", result.installed)
            put("packageName", result.packageName)
            put("spokenFeedback", result.spokenFeedback)
        }.toString()
    }

    @JavascriptInterface
    fun getInstalledAppsJson(): String {
        val arr = JSONArray()
        for (app in appLauncher.getInstalledLauncherApps()) {
            arr.put(
                JSONObject().apply {
                    put("label", app.label)
                    put("packageName", app.packageName)
                    put("isSensitive", app.isSensitive)
                }
            )
        }
        return arr.toString()
    }

    private fun <T> runOnMainThreadSync(block: () -> T): T? {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return block()
        }
        var result: T? = null
        val latch = CountDownLatch(1)
        mainHandler.post {
            try {
                result = block()
            } finally {
                latch.countDown()
            }
        }
        return if (latch.await(3, TimeUnit.SECONDS)) result else null
    }

    companion object {
        const val BRIDGE_NAME = "MrxAndroidBridge"
        const val BRIDGE_VERSION = "1.1.0"

        /**
         * Безопасно подключает мост к WebView:
         * - ограничивает навигацию и доступ к микрофону только указанным HTTPS-хостом;
         * - выдаёт PermissionRequest.RESOURCE_AUDIO_CAPTURE, если у приложения есть RECORD_AUDIO.
         */
        @SuppressLint("SetJavaScriptEnabled")
        fun attachToWebView(
            webView: WebView,
            context: Context,
            allowedHost: String
        ): MrxAndroidBridge {
            val bridge = MrxAndroidBridge(context, webViewRef = webView)
            webView.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = false
                setSupportMultipleWindows(false)
            }
            webView.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val url = request?.url ?: return true
                    val isHttpsAllowed = url.scheme == "https" && url.host == allowedHost
                    return !isHttpsAllowed
                }
            }
            webView.webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest?) {
                    if (request == null) return
                    val originAllowed =
                        request.origin?.scheme == "https" && request.origin?.host == allowedHost
                    val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                    val hasNativeAudio = ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.RECORD_AUDIO
                    ) == PackageManager.PERMISSION_GRANTED
                    if (originAllowed && wantsAudio && hasNativeAudio) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    } else {
                        request.deny()
                    }
                }
            }
            webView.addJavascriptInterface(bridge, BRIDGE_NAME)
            return bridge
        }
    }
}
