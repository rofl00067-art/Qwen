package com.mrx.ultrax.voice

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.ArrayDeque
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger

enum class VoiceAssistantState {
    IDLE,
    LISTENING,
    PROCESSING,
    SPEAKING,
    PAUSED,
    ERROR
}

enum class UltronVoiceProfile(
    val displayName: String,
    val baseRate: Float,
    val basePitch: Float,
    val pauseMs: Long
) {
    CLASSIC("ULTRON Классический", 0.89f, 0.56f, 120L),
    COMMANDER("Командир", 0.94f, 0.48f, 140L),
    TACTICAL("Тактический", 1.06f, 0.68f, 70L),
    NATURAL("Естественный", 0.98f, 1.00f, 50L)
}

/**
 * Автоматический голосовой движок для Android APK:
 * - системный SpeechRecognizer (ru-RU, офлайн-приоритет, 0 платных аудио-API)
 * - определение тишины 1.3–1.5 сек для автоотправки фразы
 * - защита от дублей (3.5 сек) и бесконечного цикла (до 3 тихих попыток -> PAUSED)
 * - локальный мужской русский TextToSpeech с выразительной интонацией и barge-in
 *
 * Ограничение Android: постоянное фоновое прослушивание без Foreground Service
 * (type="microphone") приостанавливается системой в фоне.
 */
class UltronVoiceEngine(
    private val context: Context,
    private val onPartial: (String) -> Unit,
    private val onFinalText: (String) -> Unit,
    private val onRmsLevel: (Float) -> Unit,
    private val onSpeakingChanged: (Boolean, Boolean) -> Unit, // (isSpeaking, completedNormally)
    private val onStateChanged: (VoiceAssistantState) -> Unit = {},
    private val onAlternativeRecognitionNeeded: () -> Unit,
    private val onError: (String) -> Unit
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val activeRunId = AtomicInteger(0)
    private val speechSessionId = AtomicInteger(0)
    private var lastSpokenText: String = ""
    private val sentenceQueue = ArrayDeque<String>()
    private var preferOfflineSpeech = true
    private var pendingTtsWatchdog: Runnable? = null

    // Защита от двойной отправки и бесконечного цикла распознавания
    private var lastAcceptedNormalized: String = ""
    private var lastAcceptedAtMs: Long = 0L
    private var lastPartialText: String = ""
    private var consecutiveEmptyCycles: Int = 0
    private var lastRestartAtMs: Long = 0L

    var isPaused: Boolean = false
        private set
    var currentState: VoiceAssistantState = VoiceAssistantState.IDLE
        private set
    var autoDialogEnabled: Boolean = false

    var speechRate: Float = UltronVoiceProfile.CLASSIC.baseRate
    var pitch: Float = UltronVoiceProfile.CLASSIC.basePitch
    var expressiveIntonation: Boolean = true
    var interSentencePauseMs: Long = UltronVoiceProfile.CLASSIC.pauseMs

    private var pendingAutoRestart: Runnable? = null

    init {
        tts = TextToSpeech(context) { status ->
            if (status == TextToSpeech.SUCCESS) {
                val ruLocale = Locale("ru", "RU")
                val langStatus = tts?.setLanguage(ruLocale)
                if (langStatus == TextToSpeech.LANG_MISSING_DATA || langStatus == TextToSpeech.LANG_NOT_SUPPORTED) {
                    emitState(VoiceAssistantState.ERROR)
                    onError("Русский голосовой пакет TTS не установлен. Скачайте его в настройках синтеза речи Android.")
                } else {
                    val ruVoices = tts?.voices?.filter { it.locale.language == "ru" }.orEmpty()
                    val bestVoice =
                        ruVoices.firstOrNull { !it.isNetworkConnectionRequired && it.name.contains("male", ignoreCase = true) }
                            ?: ruVoices.firstOrNull { !it.isNetworkConnectionRequired && Regex("dmitry|pavel|yuri|rus|rem|x-rud|x-ruf", RegexOption.IGNORE_CASE).containsMatchIn(it.name) }
                            ?: ruVoices.firstOrNull { !it.isNetworkConnectionRequired }
                            ?: ruVoices.firstOrNull()
                    if (bestVoice != null) {
                        tts?.voice = bestVoice
                    }
                }
                tts?.setSpeechRate(speechRate)
                tts?.setPitch(pitch)
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {
                        if (utteranceId?.startsWith("mrx-${activeRunId.get()}-") == true) {
                            mainHandler.post {
                                emitState(VoiceAssistantState.SPEAKING)
                                onSpeakingChanged(true, false)
                            }
                        }
                    }

                    override fun onDone(utteranceId: String?) {
                        val runPrefix = "mrx-${activeRunId.get()}-"
                        if (utteranceId?.startsWith(runPrefix) == true) {
                            mainHandler.post {
                                cancelTtsWatchdog()
                                if (sentenceQueue.isNotEmpty()) {
                                    mainHandler.postDelayed(
                                        { speakNextSentence(activeRunId.get()) },
                                        interSentencePauseMs
                                    )
                                } else {
                                    onSpeakingChanged(false, true)
                                    if (autoDialogEnabled && !isPaused) {
                                        scheduleAutoRestart(450L)
                                    } else if (!isPaused) {
                                        emitState(VoiceAssistantState.IDLE)
                                    }
                                }
                            }
                        }
                    }

                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) {
                        if (utteranceId?.startsWith("mrx-${activeRunId.get()}-") == true) {
                            mainHandler.post {
                                cancelTtsWatchdog()
                                sentenceQueue.clear()
                                onSpeakingChanged(false, false)
                                emitState(VoiceAssistantState.ERROR)
                            }
                        }
                    }
                })
                ttsReady = true
            } else {
                emitState(VoiceAssistantState.ERROR)
                onError("Не удалось инициализировать локальный Android TextToSpeech.")
            }
        }
    }

    private fun emitState(state: VoiceAssistantState) {
        currentState = state
        mainHandler.post { onStateChanged(state) }
    }

    private fun cancelScheduledRestart() {
        pendingAutoRestart?.let { mainHandler.removeCallbacks(it) }
        pendingAutoRestart = null
    }

    private fun cancelTtsWatchdog() {
        pendingTtsWatchdog?.let { mainHandler.removeCallbacks(it) }
        pendingTtsWatchdog = null
    }

    fun scheduleAutoRestart(delayMs: Long = 450L) {
        cancelScheduledRestart()
        if (isPaused || !autoDialogEnabled) return
        val runnable = Runnable {
            pendingAutoRestart = null
            if (isPaused || !autoDialogEnabled) return@Runnable
            val now = System.currentTimeMillis()
            if (now - lastRestartAtMs < RESTART_COOLDOWN_MS) return@Runnable
            lastRestartAtMs = now
            startListening()
        }
        pendingAutoRestart = runnable
        mainHandler.postDelayed(runnable, delayMs)
    }

    fun setProcessing() {
        cancelScheduledRestart()
        emitState(VoiceAssistantState.PROCESSING)
    }

    fun pause() {
        isPaused = true
        cancelScheduledRestart()
        stopListening()
        stopSpeaking(resetToIdle = false)
        emitState(VoiceAssistantState.PAUSED)
    }

    fun resume() {
        isPaused = false
        consecutiveEmptyCycles = 0
        startListening()
    }

    fun resetLoopGuards() {
        lastAcceptedNormalized = ""
        lastAcceptedAtMs = 0L
        consecutiveEmptyCycles = 0
    }

    fun applyProfile(profile: UltronVoiceProfile) {
        speechRate = profile.baseRate
        pitch = profile.basePitch
        interSentencePauseMs = profile.pauseMs
    }

    fun isSpeechRecognizerAvailable(): Boolean {
        return SpeechRecognizer.isRecognitionAvailable(context)
    }

    private fun acceptUtteranceIfFresh(text: String): Boolean {
        val norm = text.lowercase()
            .replace(Regex("[^\\p{L}\\p{N}\\s]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
        if (norm.isEmpty()) return false
        val now = System.currentTimeMillis()
        if (norm == lastAcceptedNormalized && now - lastAcceptedAtMs < DUPLICATE_WINDOW_MS) {
            return false
        }
        lastAcceptedNormalized = norm
        lastAcceptedAtMs = now
        consecutiveEmptyCycles = 0
        return true
    }

    /**
     * Запускает локальный Android SpeechRecognizer (ru-RU, 0 API-запросов).
     * Автоматически перебивает текущий ответ TTS (barge-in).
     */
    fun startListening() {
        mainHandler.post {
            cancelScheduledRestart()
            isPaused = false
            stopSpeaking(resetToIdle = false)
            if (!SpeechRecognizer.isRecognitionAvailable(context)) {
                emitState(VoiceAssistantState.ERROR)
                onAlternativeRecognitionNeeded()
                return@post
            }
            startInternalRecognizer(useOffline = preferOfflineSpeech)
        }
    }

    private fun startInternalRecognizer(useOffline: Boolean) {
        val sid = speechSessionId.incrementAndGet()
        lastPartialText = ""
        try {
            recognizer?.destroy()
        } catch (_: Exception) {
        }
        emitState(VoiceAssistantState.LISTENING)
        recognizer = SpeechRecognizer.createSpeechRecognizer(context).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    if (sid != speechSessionId.get()) return
                    emitState(VoiceAssistantState.LISTENING)
                }
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {
                    if (sid != speechSessionId.get()) return
                    val normalized = ((rmsdB + 2f) / 12f).coerceIn(0f, 1f)
                    onRmsLevel(normalized)
                }
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {
                    if (sid != speechSessionId.get()) return
                    onRmsLevel(0f)
                }
                override fun onError(error: Int) {
                    if (sid != speechSessionId.get()) return
                    onRmsLevel(0f)
                    if (
                        useOffline &&
                        (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ||
                            error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)
                    ) {
                        preferOfflineSpeech = false
                        startInternalRecognizer(useOffline = false)
                        return
                    }

                    // Если успел прийти промежуточный текст — отправляем его вместо потери фразы
                    if (
                        lastPartialText.isNotBlank() &&
                        (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT)
                    ) {
                        val flushed = lastPartialText.trim()
                        lastPartialText = ""
                        if (acceptUtteranceIfFresh(flushed)) {
                            emitState(VoiceAssistantState.PROCESSING)
                            onFinalText(flushed)
                        }
                        return
                    }

                    // Ограничение бесконечных тихих повторов в непрерывном диалоге
                    if (
                        autoDialogEnabled &&
                        !isPaused &&
                        (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT)
                    ) {
                        consecutiveEmptyCycles += 1
                        if (consecutiveEmptyCycles < MAX_CONSECUTIVE_EMPTY_RETRIES) {
                            onError("Тишина — повторная попытка ($consecutiveEmptyCycles/$MAX_CONSECUTIVE_EMPTY_RETRIES)...")
                            scheduleAutoRestart(650L)
                            return
                        } else {
                            isPaused = true
                            emitState(VoiceAssistantState.PAUSED)
                            onError("Автодиалог поставлен на паузу после $MAX_CONSECUTIVE_EMPTY_RETRIES тихих циклов.")
                            return
                        }
                    }

                    val message = when (error) {
                        SpeechRecognizer.ERROR_AUDIO -> "Ошибка аудиозаписи. Проверьте микрофон."
                        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Нет разрешения RECORD_AUDIO."
                        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "Микрофон занят другим процессом распознавания."
                        SpeechRecognizer.ERROR_NETWORK,
                        SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Нет сети для SpeechRecognizer. Установите офлайн-пакет русского языка в настройках Android."
                        SpeechRecognizer.ERROR_NO_MATCH -> "Нет результата: речь не распознана. Повторите."
                        SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Нет результата: таймаут ожидания речи."
                        SpeechRecognizer.ERROR_CLIENT -> "Распознавание остановлено."
                        SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED,
                        SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "Русский язык (ru-RU) недоступен в SpeechRecognizer."
                        else -> "Ошибка SpeechRecognizer (код $error)."
                    }
                    emitState(
                        if (error == SpeechRecognizer.ERROR_CLIENT) VoiceAssistantState.IDLE
                        else VoiceAssistantState.ERROR
                    )
                    onError(message)
                }
                override fun onResults(results: Bundle?) {
                    if (sid != speechSessionId.get()) return
                    onRmsLevel(0f)
                    val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        ?.trim()
                        .orEmpty()
                        .ifEmpty { lastPartialText.trim() }
                    lastPartialText = ""
                    if (text.isNotEmpty()) {
                        if (acceptUtteranceIfFresh(text)) {
                            emitState(VoiceAssistantState.PROCESSING)
                            onFinalText(text)
                        } else {
                            // Не оставляем Wake Word в зависшем состоянии при дубле
                            emitState(VoiceAssistantState.IDLE)
                            onError("Повтор фразы проигнорирован.")
                        }
                    } else {
                        emitState(VoiceAssistantState.IDLE)
                        onError("Нет результата: речь не распознана.")
                    }
                }
                override fun onPartialResults(partialResults: Bundle?) {
                    if (sid != speechSessionId.get()) return
                    val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        ?.trim()
                        .orEmpty()
                    if (text.isNotEmpty()) {
                        lastPartialText = text
                        onPartial(text)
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
            // Автоматическое определение конца речи (тишина ~1.3–1.5 сек)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 400L)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1300L)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L)
        }
        try {
            recognizer?.startListening(intent)
        } catch (_: Exception) {
            emitState(VoiceAssistantState.ERROR)
            onError("Не удалось запустить SpeechRecognizer: микрофон может быть занят.")
        }
    }

    fun buildFallbackRecognitionIntent(): Intent {
        return Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ru-RU")
            putExtra(RecognizerIntent.EXTRA_PROMPT, "Говорите команду для MRX ULTRA X")
        }
    }

    fun stopListening() {
        mainHandler.post {
            try {
                recognizer?.stopListening()
            } catch (_: Exception) {
            }
            onRmsLevel(0f)
        }
    }

    fun speak(rawText: String) {
        val cleaned = rawText
            .replace(Regex("```[\\s\\S]*?```"), " Фрагмент кода выведен на экран. ")
            .replace(Regex("[`*_#]"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
        if (cleaned.isEmpty() || !ttsReady) {
            // Всегда завершаем цикл, чтобы Wake Word не зависал при !ttsReady
            mainHandler.post {
                onSpeakingChanged(false, true)
                if (autoDialogEnabled && !isPaused) {
                    scheduleAutoRestart(450L)
                }
            }
            return
        }

        cancelScheduledRestart()
        cancelTtsWatchdog()
        val runId = activeRunId.incrementAndGet()
        lastSpokenText = cleaned
        sentenceQueue.clear()

        val parts = Regex("[^.!?]+[.!?]*").findAll(cleaned)
            .map { it.value.trim() }
            .filter { it.isNotEmpty() }
            .toList()

        if (parts.isEmpty()) sentenceQueue.add(cleaned)
        else parts.forEach { sentenceQueue.add(it) }

        tts?.stop()
        speakNextSentence(runId)
    }

    private fun speakNextSentence(runId: Int) {
        if (runId != activeRunId.get()) return
        val sentence = sentenceQueue.pollFirst() ?: run {
            onSpeakingChanged(false, true)
            if (autoDialogEnabled && !isPaused) {
                scheduleAutoRestart(450L)
            } else if (!isPaused) {
                emitState(VoiceAssistantState.IDLE)
            }
            return
        }

        var pitchDelta = 0f
        var rateDelta = 0f
        if (expressiveIntonation) {
            when {
                sentence.endsWith("?") -> {
                    pitchDelta = 0.08f
                    rateDelta = 0.02f
                }
                sentence.endsWith("!") -> {
                    pitchDelta = -0.04f
                    rateDelta = -0.03f
                }
                sentence.length > 90 -> {
                    pitchDelta = -0.02f
                    rateDelta = -0.02f
                }
            }
        }

        val finalRate = (speechRate + rateDelta).coerceIn(0.65f, 1.45f)
        val finalPitch = (pitch + pitchDelta).coerceIn(0.40f, 1.25f)
        tts?.setSpeechRate(finalRate)
        tts?.setPitch(finalPitch)

        val uttId = "mrx-$runId-${sentenceQueue.size}"
        cancelTtsWatchdog()
        val maxWaitMs = (sentence.length * 165L).coerceIn(5500L, 28000L)
        val watchdog = Runnable {
            if (runId != activeRunId.get()) return@Runnable
            pendingTtsWatchdog = null
            if (sentenceQueue.isNotEmpty()) {
                speakNextSentence(runId)
            } else {
                onSpeakingChanged(false, true)
                if (autoDialogEnabled && !isPaused) {
                    scheduleAutoRestart(450L)
                } else if (!isPaused) {
                    emitState(VoiceAssistantState.IDLE)
                }
            }
        }
        pendingTtsWatchdog = watchdog
        mainHandler.postDelayed(watchdog, maxWaitMs)

        val speakResult = tts?.speak(sentence, TextToSpeech.QUEUE_FLUSH, null, uttId)
        if (speakResult != TextToSpeech.SUCCESS) {
            cancelTtsWatchdog()
            sentenceQueue.clear()
            mainHandler.post {
                onSpeakingChanged(false, false)
                emitState(VoiceAssistantState.ERROR)
            }
        }
    }

    fun repeatLast() {
        if (lastSpokenText.isNotBlank()) {
            speak(lastSpokenText)
        }
    }

    fun stopSpeaking(resetToIdle: Boolean = true) {
        activeRunId.incrementAndGet()
        cancelTtsWatchdog()
        sentenceQueue.clear()
        tts?.stop()
        onSpeakingChanged(false, false)
        if (resetToIdle && !isPaused) {
            emitState(VoiceAssistantState.IDLE)
        }
    }

    fun stopAll() {
        isPaused = false
        cancelScheduledRestart()
        stopListening()
        stopSpeaking(resetToIdle = true)
        resetLoopGuards()
        emitState(VoiceAssistantState.IDLE)
    }

    fun release() {
        cancelScheduledRestart()
        activeRunId.incrementAndGet()
        sentenceQueue.clear()
        recognizer?.destroy()
        recognizer = null
        tts?.stop()
        tts?.shutdown()
        tts = null
    }

    companion object {
        private const val DUPLICATE_WINDOW_MS = 3500L
        private const val RESTART_COOLDOWN_MS = 550L
        private const val MAX_CONSECUTIVE_EMPTY_RETRIES = 3
    }
}
