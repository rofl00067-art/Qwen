import type { PersonaPreset } from "../types";

export const PERSONA_PRESETS: PersonaPreset[] = [
  {
    id: "ultron",
    name: "Альтрон — Стратег",
    description: "Хладнокровный, уверенный, аналитический тон с акцентом на точность.",
    prompt:
      "Держи стиль высокоразвитого искусственного интеллекта: спокойная власть в формулировках, чёткая структура, минимум воды, прямота и безупречная логика.",
  },
  {
    id: "architect",
    name: "Архитектор кода",
    description: "Глубокое ревью, Kotlin/TS/Python, безопасность и тесты.",
    prompt:
      "Отвечай как старший системный архитектор: указывай крайние случаи, сложность алгоритмов, архитектурные компромиссы и давай готовый типизированный код.",
  },
  {
    id: "creator",
    name: "Режиссёр видео",
    description: "Сценарии, хуки, раскадровки, свет, звук и удержание.",
    prompt:
      "Помогай как опытный креативный продюсер: предлагай сильные идеи видео, цепляющие первые 3 секунды, визуальные планы, ритм монтажа и формулировки для озвучки.",
  },
  {
    id: "analyst",
    name: "Краткий тактик",
    description: "Максимально быстрые и короткие ответы для голосового диалога.",
    prompt:
      "Отвечай предельно сжато — 2–4 ёмких предложения без списков и markdown-заголовков, идеально для быстрого голосового озвучивания.",
  },
];

export const QUICK_PROMPTS = [
  {
    label: "Архитектура Kotlin",
    prompt:
      "Спроектируй чистую архитектуру Android-приложения на Kotlin, Jetpack Compose, Room и OkHttp с резервным переключением между Gemini, Groq и OpenRouter.",
  },
  {
    label: "Идеи видео",
    prompt:
      "Предложи 5 сильных концепций YouTube Shorts про автономных ИИ-ассистентов с сильным хуком в первые 3 секунды и визуальным описанием кадров.",
  },
  {
    label: "Проверка кода",
    prompt:
      "Покажи пример безопасного потокового SSE-клиента на Kotlin OkHttp с автоматическим таймаутом, отменой корутины и обработкой HTTP 429.",
  },
  {
    label: "План запуска",
    prompt:
      "Составь детальный план создания и публикации бесплатного голосового Android-ассистента без платных подписок на 14 дней.",
  },
];

export interface AndroidTemplateFile {
  path: string;
  title: string;
  language: string;
  description: string;
  content: string;
}

export const ANDROID_BLUEPRINT_FILES: AndroidTemplateFile[] = [
  {
    path: "app/src/main/java/com/mrx/ultrax/network/AiFailoverClient.kt",
    title: "AiFailoverClient.kt",
    language: "kotlin",
    description:
      "OkHttp-клиент с потоковым SSE-чтением и автоматическим переходом Gemini → Groq → OpenRouter через ваш серверный прокси.",
    content: `package com.mrx.ultrax.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.util.concurrent.TimeUnit

data class StreamEvent(
    val type: String,
    val text: String = "",
    val provider: String = "",
    val model: String = ""
)

class AiFailoverClient(
    private val baseUrl: String
) {
    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.SECONDS) // Без таймаута для SSE-потока
        .build()

    fun streamChat(
        message: String,
        history: List<Pair<String, String>>,
        preferredProvider: String = "gemini",
        fallbackOrder: List<String> = listOf("gemini", "groq", "openrouter"),
        personaPrompt: String = ""
    ): Flow<StreamEvent> = flow {
        val historyJson = JSONArray().apply {
            history.takeLast(20).forEach { (role, content) ->
                put(JSONObject().apply {
                    put("role", role)
                    put("content", content)
                })
            }
        }
        val payload = JSONObject().apply {
            put("message", message)
            put("history", historyJson)
            put("preferredProvider", preferredProvider)
            put("fallbackOrder", JSONArray(fallbackOrder))
            put("autoFallback", true)
            put("personaPrompt", personaPrompt)
        }

        val request = Request.Builder()
            .url("\${baseUrl.trimEnd('/')}/api/chat/stream")
            .header("Accept", "text/event-stream")
            .post(payload.toString().toRequestBody("application/json".toMediaType()))
            .build()

        httpClient.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                emit(StreamEvent("error", text = "HTTP \${response.code}: ошибка соединения с сервером MRX"))
                return@flow
            }
            val body = response.body ?: return@flow
            BufferedReader(InputStreamReader(body.byteStream(), Charsets.UTF_8)).use { reader ->
                var eventType = "message"
                while (true) {
                    val line = reader.readLine() ?: break
                    when {
                        line.startsWith("event:") -> eventType = line.removePrefix("event:").trim()
                        line.startsWith("data:") -> {
                            val json = JSONObject(line.removePrefix("data:").trim())
                            when (eventType) {
                                "delta" -> emit(StreamEvent("delta", text = json.optString("text")))
                                "meta" -> emit(StreamEvent("meta", provider = json.optString("providerName"), model = json.optString("model")))
                                "fallback" -> emit(StreamEvent("fallback", text = json.optString("reason")))
                                "error" -> emit(StreamEvent("error", text = json.optString("message")))
                                "done" -> emit(StreamEvent("done", provider = json.optString("provider"), model = json.optString("model")))
                            }
                        }
                    }
                }
            }
        }
    }.flowOn(Dispatchers.IO)
}
`,
  },
  {
    path: "app/src/main/java/com/mrx/ultrax/voice/UltronVoiceEngine.kt",
    title: "UltronVoiceEngine.kt",
    language: "kotlin",
    description:
      "Движок распознавания речи (ru-RU) через Android SpeechRecognizer и синтеза низкого роботизированного тембра через TextToSpeech с поддержкой перебивания.",
    content: `package com.mrx.ultrax.voice

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale
import java.util.UUID

class UltronVoiceEngine(
    private val context: Context,
    private val onPartial: (String) -> Unit,
    private val onFinalText: (String) -> Unit,
    private val onSpeakingChanged: (Boolean) -> Unit,
    private val onError: (String) -> Unit
) {
    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false

    var speechRate: Float = 0.96f
    var pitch: Float = 0.72f // Низкий уверенный тембр

    init {
        tts = TextToSpeech(context) { status ->
            if (status == TextToSpeech.SUCCESS) {
                val locale = Locale("ru", "RU")
                tts?.language = locale
                tts?.setSpeechRate(speechRate)
                tts?.setPitch(pitch)
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) = onSpeakingChanged(true)
                    override fun onDone(utteranceId: String?) = onSpeakingChanged(false)
                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) = onSpeakingChanged(false)
                })
                ttsReady = true
            }
        }
    }

    fun startListening() {
        stopSpeaking() // Мгновенное перебивание ассистента
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            onError("Распознавание речи недоступно на устройстве.")
            return
        }
        recognizer?.destroy()
        recognizer = SpeechRecognizer.createSpeechRecognizer(context).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onError(error: Int) = onError("Код ошибки распознавания: $error")
                override fun onResults(results: Bundle?) {
                    val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    matches?.firstOrNull()?.takeIf { it.isNotBlank() }?.let(onFinalText)
                }
                override fun onPartialResults(partialResults: Bundle?) {
                    val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    matches?.firstOrNull()?.let(onPartial)
                }
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
        }

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ru-RU")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        }
        recognizer?.startListening(intent)
    }

    fun speak(text: String) {
        if (!ttsReady) return
        tts?.setSpeechRate(speechRate)
        tts?.setPitch(pitch)
        tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, UUID.randomUUID().toString())
    }

    fun stopSpeaking() {
        tts?.stop()
        onSpeakingChanged(false)
    }

    fun release() {
        recognizer?.destroy()
        tts?.stop()
        tts?.shutdown()
    }
}
`,
  },
  {
    path: "app/src/main/java/com/mrx/ultrax/security/KeystoreVault.kt",
    title: "KeystoreVault.kt",
    language: "kotlin",
    description:
      "Локальное шифрование чувствительных настроек и токенов сессии через Android Keystore (AES-256-GCM).",
    content: `package com.mrx.ultrax.security

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class KeystoreVault(private val alias: String = "mrx_ultra_x_master") {
    private val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun getOrCreateKey(): SecretKey {
        val existing = keyStore.getEntry(alias, null) as? KeyStore.SecretKeyEntry
        if (existing != null) return existing.secretKey

        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        val spec = KeyGenParameterSpec.Builder(
            alias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        generator.init(spec)
        return generator.generateKey()
    }

    fun encrypt(plainText: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
        val iv = cipher.iv
        val encrypted = cipher.doFinal(plainText.toByteArray(Charsets.UTF_8))
        val combined = ByteArray(iv.size + encrypted.size)
        System.arraycopy(iv, 0, combined, 0, iv.size)
        System.arraycopy(encrypted, 0, combined, iv.size, encrypted.size)
        return Base64.encodeToString(combined, Base64.NO_WRAP)
    }

    fun decrypt(encoded: String): String {
        val combined = Base64.decode(encoded, Base64.NO_WRAP)
        val iv = combined.copyOfRange(0, 12)
        val data = combined.copyOfRange(12, combined.size)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
        return String(cipher.doFinal(data), Charsets.UTF_8)
    }
}
`,
  },
  {
    path: "app/src/main/java/com/mrx/ultrax/data/MrxDatabase.kt",
    title: "MrxDatabase.kt",
    language: "kotlin",
    description:
      "Локальная база Room для хранения длинных диалогов, контекста и истории выполнения шагов агента.",
    content: `package com.mrx.ultrax.data

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "messages")
data class MessageEntity(
    @PrimaryKey val id: String,
    val conversationId: String,
    val role: String,
    val content: String,
    val provider: String?,
    val timestamp: Long
)

@Dao
interface MessageDao {
    @Query("SELECT * FROM messages WHERE conversationId = :convId ORDER BY timestamp ASC")
    fun observeMessages(convId: String): Flow<List<MessageEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(message: MessageEntity)

    @Query("DELETE FROM messages WHERE conversationId = :convId")
    suspend fun clearConversation(convId: String)
}

@Database(entities = [MessageEntity::class], version = 1, exportSchema = false)
abstract class MrxDatabase : RoomDatabase() {
    abstract fun messageDao(): MessageDao
}
`,
  },
  {
    path: "app/src/main/java/com/mrx/ultrax/bridge/MrxAndroidBridge.kt",
    title: "MrxAndroidBridge.kt",
    language: "kotlin",
    description:
      "Полный @JavascriptInterface мост (window.MrxAndroidBridge): getBridgeInfoJson, isAppInstalled, checkCommand, executeVoiceCommand, launchAppByPackage, getInstalledAppsJson и безопасный attachToWebView.",
    content: `package com.mrx.ultrax.bridge

import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import com.mrx.ultrax.control.AppLauncherManager
import com.mrx.ultrax.control.VoiceCommandParser
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class MrxAndroidBridge(
    private val context: Context,
    private val appLauncher: AppLauncherManager = AppLauncherManager(context)
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val packageNameRegex = Regex("^[a-zA-Z0-9._]{3,120}$")

    @JavascriptInterface
    fun getBridgeInfoJson(): String = JSONObject().apply {
        put("platform", "android")
        put("isNativeBridge", true)
        put("bridgeVersion", BRIDGE_VERSION)
        put("hostPackage", context.packageName)
        put("sdkInt", Build.VERSION.SDK_INT)
        put("supportedCommands", JSONArray(listOf("youtube", "telegram", "whatsapp", "chrome", "camera", "settings", "home")))
    }.toString()

    @JavascriptInterface
    fun isAppInstalled(packageName: String): String {
        val cleanPkg = packageName.trim()
        if (!packageNameRegex.matches(cleanPkg)) {
            return JSONObject().put("installed", false).put("canLaunch", false).put("packageName", cleanPkg).put("message", "Некорректное имя пакета Android.").toString()
        }
        val check = appLauncher.checkAppInstalled(cleanPkg, cleanPkg)
        return JSONObject().put("installed", check.installed).put("canLaunch", check.canLaunch).put("packageName", check.packageName).put("displayName", check.displayName).put("message", check.message).toString()
    }

    @JavascriptInterface
    fun checkCommand(commandText: String): String {
        val parsed = VoiceCommandParser.parse(commandText.take(200))
            ?: return JSONObject().put("matched", false).put("installed", false).put("canLaunch", false).put("requiresConfirmation", false).put("message", "Команда не распознана.").toString()
        val availability = appLauncher.checkCommandAvailability(parsed)
        return JSONObject().put("matched", true).put("label", parsed.humanLabel).put("installed", availability.installed).put("canLaunch", availability.canLaunch).put("packageName", availability.packageName).put("displayName", availability.displayName).put("requiresConfirmation", parsed.requiresConfirmation).put("confirmationReason", parsed.confirmationReason).put("message", availability.message).toString()
    }

    @JavascriptInterface
    fun executeVoiceCommand(commandText: String, userConfirmed: Boolean): String {
        val parsed = VoiceCommandParser.parse(commandText.take(200))
            ?: return JSONObject().put("executed", false).put("success", false).put("installed", false).put("spokenFeedback", "Команда не распознана.").toString()
        if (parsed.requiresConfirmation && !userConfirmed) {
            return JSONObject().put("executed", false).put("success", false).put("installed", true).put("requiresConfirmation", true).put("confirmationReason", parsed.confirmationReason).put("label", parsed.humanLabel).put("spokenFeedback", "Требуется подтверждение: \${parsed.humanLabel}.").toString()
        }
        val availability = appLauncher.checkCommandAvailability(parsed)
        if (!availability.installed || !availability.canLaunch) {
            return JSONObject().put("executed", false).put("success", false).put("installed", availability.installed).put("packageName", availability.packageName).put("spokenFeedback", availability.message).toString()
        }
        val result = runOnMainThreadSync { appLauncher.executeCommand(parsed) }
            ?: return JSONObject().put("executed", false).put("success", false).put("spokenFeedback", "Таймаут запуска Android Intent.").toString()
        return JSONObject().put("executed", true).put("success", result.success).put("installed", result.installed).put("packageName", result.packageName).put("actionType", result.actionType).put("label", parsed.humanLabel).put("spokenFeedback", result.spokenFeedback).toString()
    }

    @JavascriptInterface
    fun launchAppByPackage(packageName: String, displayName: String): String {
        val cleanPkg = packageName.trim()
        val visible = appLauncher.getInstalledLauncherApps().firstOrNull { it.packageName == cleanPkg }
            ?: return JSONObject().put("success", false).put("installed", appLauncher.isPackageInstalled(cleanPkg)).put("packageName", cleanPkg).put("spokenFeedback", "Приложение $displayName не найдено среди доступных для запуска.").toString()
        val result = runOnMainThreadSync { appLauncher.launchPackage(visible.packageName, visible.label) }
            ?: return JSONObject().put("success", false).put("installed", true).put("packageName", visible.packageName).put("spokenFeedback", "Таймаут запуска.").toString()
        return JSONObject().put("success", result.success).put("installed", result.installed).put("packageName", result.packageName).put("spokenFeedback", result.spokenFeedback).toString()
    }

    @JavascriptInterface
    fun getInstalledAppsJson(): String = JSONArray().apply {
        for (app in appLauncher.getInstalledLauncherApps()) {
            put(JSONObject().put("label", app.label).put("packageName", app.packageName).put("isSensitive", app.isSensitive))
        }
    }.toString()

    private fun <T> runOnMainThreadSync(block: () -> T): T? {
        if (Looper.myLooper() == Looper.getMainLooper()) return block()
        var result: T? = null
        val latch = CountDownLatch(1)
        mainHandler.post { try { result = block() } finally { latch.countDown() } }
        return if (latch.await(3, TimeUnit.SECONDS)) result else null
    }

    companion object {
        const val BRIDGE_NAME = "MrxAndroidBridge"
        const val BRIDGE_VERSION = "1.0.0"

        @SuppressLint("SetJavaScriptEnabled")
        fun attachToWebView(webView: WebView, context: Context, allowedHost: String): MrxAndroidBridge {
            val bridge = MrxAndroidBridge(context)
            webView.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                setSupportMultipleWindows(false)
            }
            webView.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val url = request?.url ?: return true
                    return !(url.scheme == "https" && url.host == allowedHost)
                }
            }
            webView.addJavascriptInterface(bridge, BRIDGE_NAME)
            return bridge
        }
    }
}
`,
  },
  {
    path: "app/build.gradle.kts",
    title: "build.gradle.kts",
    language: "kotlin",
    description:
      "Конфигурация Gradle для сборки release/debug APK с Compose Material 3, Room, Coroutines и OkHttp.",
    content: `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.google.devtools.ksp")
}

android {
    namespace = "com.mrx.ultrax"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.mrx.ultrax"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildFeatures {
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2025.02.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.10.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("androidx.room:room-runtime:2.6.1")
    implementation("androidx.room:room-ktx:2.6.1")
    ksp("androidx.room:room-compiler:2.6.1")
}
`,
  },
];
