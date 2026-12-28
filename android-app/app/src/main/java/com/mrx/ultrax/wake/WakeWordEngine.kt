package com.mrx.ultrax.wake

import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import org.vosk.android.RecognitionListener
import org.vosk.android.SpeechService
import org.vosk.android.StorageService
import java.io.File

enum class WakeCommand {
    WAKE,
    STOP,
    PAUSE,
    DISABLE_VOICE
}

data class WakeMatch(
    val command: WakeCommand,
    val rawText: String,
    val trailingText: String = ""
)

object WakeWordMatcher {
    private val wakePatterns = listOf(
        Regex("\\b(?:m\\.?\\s*r\\.?\\s*x|mrx)\\b", RegexOption.IGNORE_CASE),
        Regex("(?:^|\\s)(?:м\\.?\\s*р\\.?\\s*х\\.?|мрх|мркс|эм\\s*эр\\s*икс|эм\\s*эр\\s*экс|эмэрикс|эмерэкс)(?=$|\\s)", RegexOption.IGNORE_CASE)
    )

    private val disablePatterns = listOf(
        Regex("выключи\\s+голосовой\\s+режим", RegexOption.IGNORE_CASE),
        Regex("отключи\\s+голосовой\\s+режим", RegexOption.IGNORE_CASE),
        Regex("выключи\\s+микрофон", RegexOption.IGNORE_CASE)
    )

    private val stopPattern = Regex("(?:^|\\s)(?:стоп|хватит|остановись|stop)(?=$|\\s)", RegexOption.IGNORE_CASE)
    private val pausePattern = Regex("(?:^|\\s)(?:пауза|подожди|pause)(?=$|\\s)", RegexOption.IGNORE_CASE)

    fun match(raw: String): WakeMatch? {
        val cleaned = raw.lowercase()
            .replace(Regex("[^\\p{L}\\p{N}\\s.]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
        if (cleaned.isEmpty()) return null

        var matchedWake = false
        var rest = cleaned
        for (rx in wakePatterns) {
            val found = rx.find(cleaned)
            if (found != null) {
                matchedWake = true
                val before = cleaned.substring(0, found.range.first).trim()
                val after = cleaned.substring(found.range.last + 1).trim()
                rest = (after.ifEmpty { before }).trim()
                break
            }
        }

        val scope = if (matchedWake) rest else cleaned
        if (disablePatterns.any { it.containsMatchIn(scope) }) {
            return WakeMatch(WakeCommand.DISABLE_VOICE, raw)
        }
        if (matchedWake && stopPattern.containsMatchIn(scope) && scope.split(" ").size <= 3) {
            return WakeMatch(WakeCommand.STOP, raw)
        }
        if (matchedWake && pausePattern.containsMatchIn(scope) && scope.split(" ").size <= 3) {
            return WakeMatch(WakeCommand.PAUSE, raw)
        }
        if (matchedWake) {
            return WakeMatch(WakeCommand.WAKE, raw, rest)
        }
        return null
    }
}

/**
 * Настоящий локальный Wake Word Engine на базе Vosk (офлайн AudioRecord 16 kHz PCM).
 *
 * КРИТИЧЕСКОЕ ИСПРАВЛЕНИЕ ПОВТОРНОЙ АКТИВАЦИИ:
 * - При pause() полностью останавливаем и освобождаем SpeechService (AudioRecord),
 *   чтобы системный SpeechRecognizer гарантированно получил микрофон без ERROR_AUDIO / BUSY.
 * - Модель Vosk остаётся в памяти (model), поэтому resume() мгновенно создаёт
 *   ровно один чистый SpeechService с новым Recognizer — без утечки старого буфера,
 *   без двойных слушателей и без повторной распаковки модели.
 */
class WakeWordEngine(
    private val context: Context,
    private val onMatch: (WakeMatch) -> Unit,
    private val onStatus: (String) -> Unit,
    private val onError: (String) -> Unit
) : RecognitionListener {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var model: Model? = null
    private var speechService: SpeechService? = null
    @Volatile
    private var isPaused: Boolean = false
    @Volatile
    private var isReleased: Boolean = false
    @Volatile
    private var listenerGeneration: Int = 0
    private var isStartingModel: Boolean = false
    private var lastTriggerAtMs: Long = 0L
    private var consecutiveRestartErrors: Int = 0
    private var pendingRestartRunnable: Runnable? = null

    fun start() {
        isReleased = false
        isPaused = false
        consecutiveRestartErrors = 0
        cancelPendingRestart()

        if (model != null) {
            startRecognizerService(model!!)
            return
        }
        if (isStartingModel) return

        val localDir = File(context.filesDir, "vosk-model-ru")
        if (localDir.exists() && localDir.isDirectory && localDir.list()?.isNotEmpty() == true) {
            initModelFromPath(localDir.absolutePath)
            return
        }

        val hasAssetModel = try {
            context.assets.list("model-ru")?.isNotEmpty() == true
        } catch (_: Exception) {
            false
        }

        if (!hasAssetModel) {
            onError(
                "Офлайн-модель Vosk не найдена в app/src/main/assets/model-ru. " +
                    "Скачайте vosk-model-small-ru-0.22 и распакуйте её в assets/model-ru перед сборкой APK. " +
                    "Перезапуск обычного SpeechRecognizer для имитации Wake Word отключён."
            )
            return
        }

        isStartingModel = true
        onStatus("Загрузка локальной модели Vosk (ru)...")
        StorageService.unpack(
            context,
            "model-ru",
            "vosk-model-ru",
            { unpackedModel ->
                isStartingModel = false
                if (isReleased) {
                    try { unpackedModel.close() } catch (_: Exception) {}
                    return@unpack
                }
                model = unpackedModel
                if (!isPaused) {
                    startRecognizerService(unpackedModel)
                }
            },
            { exception ->
                isStartingModel = false
                onError("Не удалось распаковать офлайн-модель Vosk: ${exception.message}")
            }
        )
    }

    private fun initModelFromPath(path: String) {
        isStartingModel = true
        onStatus("Инициализация офлайн Wake Word (Vosk)...")
        Thread {
            try {
                val loaded = Model(path)
                mainHandler.post {
                    isStartingModel = false
                    if (isReleased) {
                        try { loaded.close() } catch (_: Exception) {}
                        return@post
                    }
                    model = loaded
                    if (!isPaused) {
                        startRecognizerService(loaded)
                    }
                }
            } catch (e: Exception) {
                mainHandler.post {
                    isStartingModel = false
                    onError("Ошибка загрузки модели Vosk: ${e.message}")
                }
            }
        }.start()
    }

    private fun cancelPendingRestart() {
        pendingRestartRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingRestartRunnable = null
    }

    private fun stopSpeechServiceOnly() {
        listenerGeneration += 1
        val svc = speechService
        speechService = null
        if (svc != null) {
            try { svc.stop() } catch (_: Exception) {}
            try { svc.shutdown() } catch (_: Exception) {}
        }
    }

    private fun startRecognizerService(loadedModel: Model) {
        mainHandler.post {
            if (isReleased || isPaused) return@post
            cancelPendingRestart()
            // Гарантированно закрываем предыдущий SpeechService (строго 1 слушатель)
            stopSpeechServiceOnly()
            val gen = listenerGeneration
            try {
                val recognizer = Recognizer(loadedModel, SAMPLE_RATE_HZ, GRAMMAR_JSON)
                val service = SpeechService(recognizer, SAMPLE_RATE_HZ)
                speechService = service
                val ok = service.startListening(GenerationListener(gen))
                if (ok) {
                    consecutiveRestartErrors = 0
                    onStatus("Ожидание ключевого слова «МРХ» / «MRX» (офлайн, Vosk)")
                } else {
                    stopSpeechServiceOnly()
                    scheduleSelfRestart("AudioRecord занят — повторный запуск Vosk...")
                }
            } catch (e: Exception) {
                stopSpeechServiceOnly()
                scheduleSelfRestart("Перезапуск WakeWordEngine после ошибки: ${e.message}")
            }
        }
    }

    private fun scheduleSelfRestart(reason: String) {
        if (isReleased || isPaused) return
        consecutiveRestartErrors += 1
        if (consecutiveRestartErrors > MAX_RESTART_ERRORS) {
            onError("WakeWordEngine (Vosk) остановлен после $MAX_RESTART_ERRORS ошибок микрофона.")
            return
        }
        onStatus(reason)
        cancelPendingRestart()
        val runnable = Runnable {
            pendingRestartRunnable = null
            if (isReleased || isPaused) return@Runnable
            val loaded = model
            if (loaded != null) {
                startRecognizerService(loaded)
            } else {
                start()
            }
        }
        pendingRestartRunnable = runnable
        mainHandler.postDelayed(runnable, RESTART_DELAY_MS)
    }

    /**
     * Полностью освобождает AudioRecord во время речи MRX («Да, сэр?» / ответ ИИ)
     * и работы SpeechRecognizer, не выгружая модель Vosk из памяти.
     */
    fun pause() {
        isPaused = true
        cancelPendingRestart()
        mainHandler.post {
            stopSpeechServiceOnly()
        }
    }

    /**
     * Возобновляет ожидание «МРХ» чистым перезапуском SpeechService поверх загруженной модели.
     */
    fun resume() {
        if (isReleased) return
        isPaused = false
        consecutiveRestartErrors = 0
        cancelPendingRestart()
        val loaded = model
        if (loaded != null) {
            startRecognizerService(loaded)
        } else {
            start()
        }
    }

    fun release() {
        isReleased = true
        isPaused = true
        cancelPendingRestart()
        stopSpeechServiceOnly()
        try {
            model?.close()
        } catch (_: Exception) {
        }
        model = null
    }

    private fun handleHypothesis(jsonString: String?, isFinal: Boolean, gen: Int) {
        if (isReleased || isPaused || gen != listenerGeneration || jsonString.isNullOrBlank()) return
        val key = if (isFinal) "text" else "partial"
        val heard = try {
            JSONObject(jsonString).optString(key, "").trim()
        } catch (_: Exception) {
            ""
        }
        if (heard.isEmpty() || heard == "[unk]") return

        val matched = WakeWordMatcher.match(heard) ?: return
        val now = System.currentTimeMillis()
        if (now - lastTriggerAtMs < TRIGGER_COOLDOWN_MS) return
        lastTriggerAtMs = now

        // Мгновенно отключаем обработку до передачи управления в Service/Activity
        isPaused = true
        mainHandler.post {
            stopSpeechServiceOnly()
            onMatch(matched)
        }
    }

    private inner class GenerationListener(private val gen: Int) : RecognitionListener {
        override fun onPartialResult(hypothesis: String?) {
            handleHypothesis(hypothesis, isFinal = false, gen = gen)
        }

        override fun onResult(hypothesis: String?) {
            handleHypothesis(hypothesis, isFinal = true, gen = gen)
        }

        override fun onFinalResult(hypothesis: String?) {
            handleHypothesis(hypothesis, isFinal = true, gen = gen)
        }

        override fun onError(exception: Exception?) {
            if (isReleased || isPaused || gen != listenerGeneration) return
            scheduleSelfRestart("Восстановление Vosk после ошибки: ${exception?.message ?: "аудио"}")
        }

        override fun onTimeout() {
            if (isReleased || isPaused || gen != listenerGeneration) return
            scheduleSelfRestart("Таймаут Vosk — перезапуск ожидания...")
        }
    }

    override fun onPartialResult(hypothesis: String?) {}
    override fun onResult(hypothesis: String?) {}
    override fun onFinalResult(hypothesis: String?) {}
    override fun onError(exception: Exception?) {}
    override fun onTimeout() {}

    companion object {
        private const val SAMPLE_RATE_HZ = 16000.0f
        private const val TRIGGER_COOLDOWN_MS = 1400L
        private const val RESTART_DELAY_MS = 650L
        private const val MAX_RESTART_ERRORS = 5

        private const val GRAMMAR_JSON = """
            [
              "мрх",
              "м р х",
              "эм эр икс",
              "эм эр экс",
              "мркс",
              "стоп",
              "пауза",
              "выключи голосовой режим",
              "[unk]"
            ]
        """
    }
}
