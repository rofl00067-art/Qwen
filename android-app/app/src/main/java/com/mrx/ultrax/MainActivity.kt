package com.mrx.ultrax

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Apps
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Send
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.mrx.ultrax.control.AppLauncherManager
import com.mrx.ultrax.control.InstalledAppInfo
import com.mrx.ultrax.control.ParsedVoiceCommand
import com.mrx.ultrax.control.VoiceCommandAction
import com.mrx.ultrax.control.VoiceCommandParser
import com.mrx.ultrax.network.AiFailoverClient
import com.mrx.ultrax.vision.MrxCameraXOverlay
import com.mrx.ultrax.voice.UltronVoiceEngine
import com.mrx.ultrax.voice.UltronVoiceProfile
import com.mrx.ultrax.voice.VoiceAssistantState
import com.mrx.ultrax.wake.MrxWakeWordService
import com.mrx.ultrax.wake.WakeCommand
import com.mrx.ultrax.wake.WakeWordMatcher
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.speech.RecognizerIntent
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

private val ObsidianBg = Color(0xFF060608)
private val ObsidianSurface = Color(0xFF101016)
private val CrimsonCore = Color(0xFFE11D48)
private val CrimsonGlow = Color(0xFFFF3B56)

data class UiMessage(
    val id: String,
    val role: String,
    val content: String,
    val provider: String = ""
)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    background = ObsidianBg,
                    surface = ObsidianSurface,
                    primary = CrimsonCore,
                    onBackground = Color(0xFFF4F4F5),
                    onSurface = Color(0xFFF4F4F5),
                    onPrimary = Color.White
                )
            ) {
                Surface(modifier = Modifier.fillMaxSize(), color = ObsidianBg) {
                    MrxUltraXScreen()
                }
            }
        }
    }
}

@Composable
fun MrxUltraXScreen() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val apiClient = remember { AiFailoverClient(BuildConfig.MRX_BACKEND_URL) }
    val appLauncher = remember { AppLauncherManager(context) }

    val messages = remember { mutableStateListOf<UiMessage>() }
    var activeScreen by remember { mutableStateOf("core") } // "core" | "apps"
    var appSearchQuery by remember { mutableStateOf("") }
    var installedApps by remember { mutableStateOf<List<InstalledAppInfo>>(emptyList()) }
    var pendingCommand by remember { mutableStateOf<ParsedVoiceCommand?>(null) }
    var pendingAppLaunch by remember { mutableStateOf<InstalledAppInfo?>(null) }

    var inputText by remember { mutableStateOf("") }
    var coreState by remember { mutableStateOf("idle") }
    var isListening by remember { mutableStateOf(false) }
    var isSpeaking by remember { mutableStateOf(false) }
    var isStreaming by remember { mutableStateOf(false) }
    var continuousDialog by remember { mutableStateOf(true) }
    var wakeWordEnabled by remember { mutableStateOf(false) }
    var wakePhase by remember { mutableStateOf("OFF") }
    var wakeActivationCount by remember { mutableStateOf(0) }
    val wakeStateLog = remember { mutableStateListOf<String>() }
    var wakeStatusLabel by remember { mutableStateOf("Wake Word выключен") }
    var pendingWakeAck by remember { mutableStateOf(false) }
    var awaitingWakeResumeAfterReply by remember { mutableStateOf(false) }
    var wakeResumeJob by remember { mutableStateOf<Job?>(null) }
    var autoSpeak by remember { mutableStateOf(true) }
    var isPaused by remember { mutableStateOf(false) }
    var assistantState by remember { mutableStateOf(VoiceAssistantState.IDLE) }
    var lastRecognizedText by remember { mutableStateOf("") }
    var micLevel by remember { mutableFloatStateOf(0f) }
    var speechRate by remember { mutableFloatStateOf(UltronVoiceProfile.CLASSIC.baseRate) }
    var speechPitch by remember { mutableFloatStateOf(UltronVoiceProfile.CLASSIC.basePitch) }
    var selectedProfile by remember { mutableStateOf(UltronVoiceProfile.CLASSIC) }
    var statusError by remember { mutableStateOf("") }
    var streamJob by remember { mutableStateOf<Job?>(null) }

    // ULTRON Vision (CameraX) state
    var showVisionCamera by remember { mutableStateOf(false) }
    var cameraUseFront by remember { mutableStateOf(false) }
    var cameraFlashEnabled by remember { mutableStateOf(false) }
    var cameraCaptureTrigger by remember { mutableStateOf(0) }
    var visionPrompt by remember { mutableStateOf("") }
    var visionAnalyzing by remember { mutableStateOf(false) }
    var visionResultText by remember { mutableStateOf("") }
    var pendingCaptureAfterPermission by remember { mutableStateOf(false) }

    val recordWakeState: (String, String) -> Unit = { phase, note ->
        wakePhase = phase
        val line = if (note.isNotBlank()) "$phase · $note" else phase
        wakeStateLog.add(0, line)
        while (wakeStateLog.size > 12) {
            wakeStateLog.removeAt(wakeStateLog.lastIndex)
        }
    }

    var sendPromptRef: ((String) -> Unit)? by remember { mutableStateOf(null) }
    var cameraPermissionLauncherRef: (() -> Unit)? by remember { mutableStateOf(null) }

    // Альтернативный системный ввод речи, если SpeechRecognizer недоступен
    val fallbackSpeechLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        isListening = false
        coreState = "idle"
        if (result.resultCode == Activity.RESULT_OK) {
            val recognized = result.data
                ?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                ?.firstOrNull()
                ?.trim()
            if (!recognized.isNullOrEmpty()) {
                inputText = recognized
                sendPromptRef?.invoke(recognized)
            }
        }
    }

    val voiceEngine = remember {
        UltronVoiceEngine(
            context = context,
            onPartial = { partial ->
                inputText = partial
                lastRecognizedText = partial
            },
            onFinalText = { finalText ->
                isListening = false
                inputText = finalText
                lastRecognizedText = finalText
                sendPromptRef?.invoke(finalText)
            },
            onRmsLevel = { level -> micLevel = level },
            onSpeakingChanged = { speaking, completedNormally ->
                isSpeaking = speaking
                coreState = when {
                    speaking -> "speaking"
                    isStreaming -> "thinking"
                    else -> "idle"
                }
                if (!speaking) {
                    if (pendingWakeAck) {
                        pendingWakeAck = false
                        wakeResumeJob?.cancel()
                        if (completedNormally && wakeWordEnabled && !isPaused) {
                            // Короткая защита от эха «Да, сэр?» перед включением микрофона вопроса
                            recordWakeState("LISTENING_FOR_QUESTION", "после «Да, сэр?»")
                            wakeStatusLabel = "Слушаю вопрос или команду"
                            wakeResumeJob = scope.launch {
                                delay(380L)
                                if (wakeWordEnabled && !isPaused) {
                                    voiceEngineHolder()?.autoDialogEnabled = false
                                    voiceEngineHolder()?.startListening()
                                }
                            }
                        } else if (wakeWordEnabled && !isPaused) {
                            // Не оставляем Wake Word зависшим при сбое TTS «Да, сэр?»
                            recordWakeState("RESTARTING", "возврат после сбоя ответа")
                            wakeResumeJob = scope.launch {
                                delay(550L)
                                if (wakeWordEnabled && !isPaused) {
                                    context.startService(
                                        Intent(context, MrxWakeWordService::class.java).apply {
                                            action = MrxWakeWordService.ACTION_RESUME
                                        }
                                    )
                                    wakeStatusLabel = "Ожидание «МРХ» / «MRX» (Vosk)"
                                }
                            }
                        }
                    } else if (awaitingWakeResumeAfterReply && wakeWordEnabled && !isPaused) {
                        awaitingWakeResumeAfterReply = false
                        wakeResumeJob?.cancel()
                        recordWakeState("RESTARTING", "после завершения TTS ответа")
                        wakeResumeJob = scope.launch {
                            delay(420L)
                            if (wakeWordEnabled && !isPaused && !isSpeaking && !isListening && !isStreaming) {
                                context.startService(
                                    Intent(context, MrxWakeWordService::class.java).apply {
                                        action = MrxWakeWordService.ACTION_RESUME
                                    }
                                )
                                wakeStatusLabel = "Ожидание «МРХ» / «MRX» (Vosk)"
                            }
                        }
                    }
                }
            },
            onStateChanged = { st ->
                assistantState = st
                isPaused = (st == VoiceAssistantState.PAUSED)
                isListening = (st == VoiceAssistantState.LISTENING)
                coreState = when (st) {
                    VoiceAssistantState.LISTENING -> "listening"
                    VoiceAssistantState.PROCESSING -> "thinking"
                    VoiceAssistantState.SPEAKING -> "speaking"
                    VoiceAssistantState.ERROR -> "error"
                    VoiceAssistantState.IDLE,
                    VoiceAssistantState.PAUSED -> "idle"
                }
            },
            onAlternativeRecognitionNeeded = {
                isListening = false
                try {
                    val intent = voiceEngineHolder()?.buildFallbackRecognitionIntent()
                    if (intent != null) {
                        fallbackSpeechLauncher.launch(intent)
                    } else {
                        statusError = "Сервис распознавания речи недоступен на устройстве."
                    }
                } catch (_: Exception) {
                    statusError = "На устройстве не найден системный сервис распознавания речи."
                    coreState = "error"
                }
            },
            onError = { msg ->
                statusError = msg
                isListening = false
                if (wakeWordEnabled && !isPaused && !pendingWakeAck && !isSpeaking && !isStreaming) {
                    awaitingWakeResumeAfterReply = false
                    wakeResumeJob?.cancel()
                    recordWakeState("RESTARTING", "восстановление после ошибки SpeechRecognizer")
                    wakeResumeJob = scope.launch {
                        delay(600L)
                        if (wakeWordEnabled && !isPaused && !isSpeaking && !isStreaming) {
                            context.startService(
                                Intent(context, MrxWakeWordService::class.java).apply {
                                    action = MrxWakeWordService.ACTION_RESUME
                                }
                            )
                            wakeStatusLabel = "Ожидание «МРХ» / «MRX» (Vosk)"
                        }
                    }
                }
            }
        )
    }

    voiceEngine.autoDialogEnabled = continuousDialog && !wakeWordEnabled
    voiceEngineRef = voiceEngine

    val sendWakeServiceAction: (String) -> Unit = { actionName ->
        val svcIntent = Intent(context, MrxWakeWordService::class.java).apply {
            action = actionName
        }
        if (actionName == MrxWakeWordService.ACTION_START && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ContextCompat.startForegroundService(context, svcIntent)
        } else {
            context.startService(svcIntent)
        }
    }

    DisposableEffect(Unit) {
        installedApps = appLauncher.getInstalledLauncherApps()
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context?, intent: Intent?) {
                val ev = intent?.getStringExtra(MrxWakeWordService.EXTRA_EVENT).orEmpty()
                val text = intent?.getStringExtra(MrxWakeWordService.EXTRA_TEXT).orEmpty()
                val svcState = intent?.getStringExtra(MrxWakeWordService.EXTRA_STATE).orEmpty()
                val svcCount = intent?.getIntExtra(MrxWakeWordService.EXTRA_ACTIVATION_COUNT, -1) ?: -1
                if (svcCount >= 0) {
                    wakeActivationCount = svcCount
                }
                when (ev) {
                    "state" -> if (svcState.isNotBlank() && svcState != "PAUSED") {
                        recordWakeState(svcState, text)
                    }
                    "status" -> {
                        wakeStatusLabel = text
                        if (svcState == "WAITING_FOR_WAKE_WORD" || svcState == "RESTARTING") {
                            recordWakeState(svcState, text)
                        }
                    }
                    "error" -> {
                        statusError = text
                        wakeStatusLabel = "Ошибка Wake Word"
                        wakeWordEnabled = false
                        recordWakeState("ERROR", text)
                    }
                    "stopped" -> {
                        wakeResumeJob?.cancel()
                        wakeWordEnabled = false
                        pendingWakeAck = false
                        awaitingWakeResumeAfterReply = false
                        wakeStatusLabel = "Wake Word выключен"
                        recordWakeState("OFF", "остановлен")
                    }
                    "wake" -> {
                        // Защита от двойной активации и самоактивации во время вопроса/ответа/TTS
                        if (pendingWakeAck || isListening || isStreaming || isSpeaking ||
                            wakePhase == "ACTIVATED" || wakePhase == "LISTENING_FOR_QUESTION" ||
                            wakePhase == "PROCESSING" || wakePhase == "SPEAKING"
                        ) {
                            return
                        }
                        wakeResumeJob?.cancel()
                        isPaused = false
                        sendWakeServiceAction(MrxWakeWordService.ACTION_PAUSE)
                        if (text.isNotBlank()) {
                            recordWakeState("PROCESSING", "слитная команда: $text")
                            wakeStatusLabel = "Выполняю: $text"
                            awaitingWakeResumeAfterReply = true
                            sendPromptRef?.invoke(text)
                        } else {
                            recordWakeState("ACTIVATED", "«МРХ» → «Да, сэр?» (#$wakeActivationCount)")
                            pendingWakeAck = true
                            awaitingWakeResumeAfterReply = false
                            wakeStatusLabel = "Ответ: «Да, сэр?»"
                            voiceEngine.speechRate = speechRate
                            voiceEngine.pitch = speechPitch
                            voiceEngine.speak("Да, сэр?")
                        }
                    }
                    "stop" -> {
                        streamJob?.cancel()
                        wakeResumeJob?.cancel()
                        isStreaming = false
                        pendingWakeAck = false
                        awaitingWakeResumeAfterReply = false
                        voiceEngine.stopAll()
                        if (wakeWordEnabled) {
                            recordWakeState("RESTARTING", "команда «стоп»")
                            wakeResumeJob = scope.launch {
                                delay(420L)
                                if (wakeWordEnabled && !isPaused) {
                                    sendWakeServiceAction(MrxWakeWordService.ACTION_RESUME)
                                    wakeStatusLabel = "Ожидание «МРХ» / «MRX»"
                                }
                            }
                        }
                    }
                    "pause" -> {
                        wakeResumeJob?.cancel()
                        voiceEngine.pause()
                        sendWakeServiceAction(MrxWakeWordService.ACTION_PAUSE)
                        recordWakeState("PAUSED", "команда «пауза»")
                        wakeStatusLabel = "Ожидание на паузе"
                    }
                    "disable_voice" -> {
                        wakeResumeJob?.cancel()
                        wakeWordEnabled = false
                        pendingWakeAck = false
                        awaitingWakeResumeAfterReply = false
                        voiceEngine.stopAll()
                        sendWakeServiceAction(MrxWakeWordService.ACTION_STOP)
                        recordWakeState("OFF", "команда «выключи голосовой режим»")
                        wakeStatusLabel = "Wake Word выключен"
                    }
                }
            }
        }
        val filter = IntentFilter(MrxWakeWordService.ACTION_WAKE_EVENT)
        ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)

        onDispose {
            wakeResumeJob?.cancel()
            try {
                context.unregisterReceiver(receiver)
            } catch (_: Exception) {
            }
            streamJob?.cancel()
            voiceEngine.release()
            voiceEngineRef = null
        }
    }

    val runParsedCommand: (ParsedVoiceCommand) -> Unit = { parsed ->
        val availability = appLauncher.checkCommandAvailability(parsed)
        val result = if (!availability.installed || !availability.canLaunch) {
            com.mrx.ultrax.control.CommandExecutionResult(
                success = false,
                spokenFeedback = availability.message,
                packageName = availability.packageName,
                installed = availability.installed
            )
        } else {
            appLauncher.executeCommand(parsed)
        }
        messages.add(
            UiMessage(
                id = UUID.randomUUID().toString(),
                role = "assistant",
                content = result.spokenFeedback,
                provider = if (result.packageName.isNotBlank()) {
                    "ULTRON Voice Control · ${result.packageName}"
                } else {
                    "ULTRON Voice Control"
                }
            )
        )
        if (!result.success) {
            statusError = result.spokenFeedback
        }
        voiceEngine.speechRate = speechRate
        voiceEngine.pitch = speechPitch
        voiceEngine.speak(result.spokenFeedback)
    }

    val sendPrompt: (String) -> Unit = { rawText ->
        val text = rawText.trim()
        if (text.isNotEmpty() && !isStreaming) {
            statusError = ""
            voiceEngine.stopSpeaking(resetToIdle = false)

            // Проверка команд «MRX, стоп», «MRX, пауза», «MRX, выключи голосовой режим»
            val wakeMatch = WakeWordMatcher.match(text)
            if (wakeMatch?.command == WakeCommand.STOP) {
                streamJob?.cancel()
                isStreaming = false
                pendingWakeAck = false
                awaitingWakeResumeAfterReply = false
                voiceEngine.stopAll()
                inputText = ""
                if (wakeWordEnabled) {
                    sendWakeServiceAction(MrxWakeWordService.ACTION_RESUME)
                    wakeStatusLabel = "Ожидание «МРХ» / «MRX» (Vosk)"
                }
            } else if (wakeMatch?.command == WakeCommand.PAUSE) {
                pendingWakeAck = false
                awaitingWakeResumeAfterReply = false
                voiceEngine.pause()
                inputText = ""
                if (wakeWordEnabled) {
                    sendWakeServiceAction(MrxWakeWordService.ACTION_PAUSE)
                    wakeStatusLabel = "Ожидание на паузе"
                }
            } else if (wakeMatch?.command == WakeCommand.DISABLE_VOICE) {
                wakeWordEnabled = false
                pendingWakeAck = false
                awaitingWakeResumeAfterReply = false
                voiceEngine.stopAll()
                inputText = ""
                sendWakeServiceAction(MrxWakeWordService.ACTION_STOP)
                wakeStatusLabel = "Wake Word выключен"
            } else {
                val effectivePrompt = if (wakeMatch?.command == WakeCommand.WAKE && wakeMatch.trailingText.isNotBlank()) {
                    wakeMatch.trailingText
                } else {
                    text
                }
                if (wakeWordEnabled) {
                    awaitingWakeResumeAfterReply = true
                }

                // 1. Check ULTRON Vision & Voice Control commands locally before calling AI API
                val parsedCmd = VoiceCommandParser.parse(effectivePrompt)
                if (parsedCmd != null) {
                    messages.add(UiMessage(UUID.randomUUID().toString(), "user", effectivePrompt))
                    inputText = ""
                    when (val action = parsedCmd.action) {
                        is VoiceCommandAction.OpenCamera -> {
                            val hasCam = ContextCompat.checkSelfPermission(
                                context,
                                Manifest.permission.CAMERA
                            ) == PackageManager.PERMISSION_GRANTED
                            if (hasCam) {
                                showVisionCamera = true
                                visionResultText = ""
                                voiceEngine.speak("Открываю камеру MRX Vision.")
                            } else {
                                pendingCaptureAfterPermission = false
                                cameraPermissionLauncherRef?.invoke()
                            }
                        }
                        is VoiceCommandAction.CloseCamera -> {
                            showVisionCamera = false
                            cameraFlashEnabled = false
                            voiceEngine.speak("Камера закрыта.")
                        }
                        is VoiceCommandAction.SwitchCamera -> {
                            cameraUseFront = !cameraUseFront
                            voiceEngine.speak(if (cameraUseFront) "Переключаю на фронтальную камеру." else "Переключаю на основную камеру.")
                        }
                        is VoiceCommandAction.SetFlash -> {
                            cameraFlashEnabled = action.enabled
                            voiceEngine.speak(if (action.enabled) "Включаю вспышку." else "Выключаю вспышку.")
                        }
                        is VoiceCommandAction.TakePhoto -> {
                            val hasCam = ContextCompat.checkSelfPermission(
                                context,
                                Manifest.permission.CAMERA
                            ) == PackageManager.PERMISSION_GRANTED
                            if (hasCam) {
                                showVisionCamera = true
                                cameraCaptureTrigger++
                                voiceEngine.speak("Делаю снимок.")
                            } else {
                                pendingCaptureAfterPermission = true
                                cameraPermissionLauncherRef?.invoke()
                            }
                        }
                        is VoiceCommandAction.VisionAnalyze -> {
                            visionPrompt = action.prompt
                            val hasCam = ContextCompat.checkSelfPermission(
                                context,
                                Manifest.permission.CAMERA
                            ) == PackageManager.PERMISSION_GRANTED
                            if (hasCam) {
                                showVisionCamera = true
                                cameraCaptureTrigger++
                                voiceEngine.speak("Делаю снимок. Подтвердите отправку на анализ.")
                            } else {
                                pendingCaptureAfterPermission = true
                                cameraPermissionLauncherRef?.invoke()
                            }
                        }
                        else -> {
                            if (parsedCmd.requiresConfirmation) {
                                pendingCommand = parsedCmd
                                val warnText = "Требуется подтверждение: ${parsedCmd.humanLabel}."
                                voiceEngine.speechRate = speechRate
                                voiceEngine.pitch = speechPitch
                                voiceEngine.speak(warnText)
                            } else {
                                runParsedCommand(parsedCmd)
                            }
                        }
                    }
                } else {
                    // 2. Regular AI query via streaming failover backend
                    messages.add(UiMessage(UUID.randomUUID().toString(), "user", effectivePrompt))
                    val assistantId = UUID.randomUUID().toString()
                    messages.add(UiMessage(assistantId, "assistant", ""))
                    inputText = ""
                    isStreaming = true
                    voiceEngine.setProcessing()
                    coreState = "thinking"

                    val historyPairs = messages
                        .dropLast(2)
                        .takeLast(18)
                        .map { it.role to it.content }

                    streamJob = scope.launch {
                        val acc = StringBuilder()
                        var activeProvider = ""
                        try {
                            apiClient.streamChat(effectivePrompt, historyPairs).collect { ev ->
                                when (ev.type) {
                                    "meta" -> activeProvider = ev.provider
                                    "delta" -> {
                                        acc.append(ev.text)
                                        val idx = messages.indexOfFirst { it.id == assistantId }
                                        if (idx >= 0) {
                                            messages[idx] = messages[idx].copy(
                                                content = acc.toString(),
                                                provider = activeProvider
                                            )
                                        }
                                    }
                                    "error" -> statusError = ev.text
                                }
                            }
                            isStreaming = false
                            val reply = acc.toString().trim()
                            if (autoSpeak && reply.isNotEmpty()) {
                                voiceEngine.speechRate = speechRate
                                voiceEngine.pitch = speechPitch
                                voiceEngine.speak(reply)
                            } else {
                                coreState = "idle"
                                if (awaitingWakeResumeAfterReply && wakeWordEnabled) {
                                    awaitingWakeResumeAfterReply = false
                                    delay(420L)
                                    sendWakeServiceAction(MrxWakeWordService.ACTION_RESUME)
                                    wakeStatusLabel = "Ожидание «МРХ» / «MRX» (Vosk)"
                                }
                            }
                        } catch (e: Exception) {
                            isStreaming = false
                            coreState = "error"
                            statusError = e.message ?: "Ошибка соединения с backend MRX."
                            if (awaitingWakeResumeAfterReply && wakeWordEnabled) {
                                awaitingWakeResumeAfterReply = false
                                delay(600L)
                                sendWakeServiceAction(MrxWakeWordService.ACTION_RESUME)
                                wakeStatusLabel = "Ожидание «МРХ» / «MRX» (Vosk)"
                            }
                        }
                    }
                }
            }
        }
    }
    sendPromptRef = sendPrompt

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            statusError = ""
            isListening = true
            coreState = "listening"
            voiceEngine.startListening()
        } else {
            statusError = "Требуется разрешение RECORD_AUDIO для голосового управления."
            coreState = "error"
        }
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            statusError = ""
            showVisionCamera = true
            visionResultText = ""
            if (pendingCaptureAfterPermission) {
                pendingCaptureAfterPermission = false
                cameraCaptureTrigger++
            }
        } else {
            pendingCaptureAfterPermission = false
            statusError = "Доступ к камере запрещён. Включите разрешение CAMERA в настройках приложения Android."
            voiceEngine.speak("Доступ к камере запрещён. Разрешите камеру в настройках приложения.")
        }
    }
    cameraPermissionLauncherRef = { cameraPermissionLauncher.launch(Manifest.permission.CAMERA) }

    val toggleMic = {
        // Voice barge-in: tapping while speaking immediately stops TTS & listens
        if (isSpeaking) {
            voiceEngine.stopSpeaking(resetToIdle = false)
            voiceEngine.startListening()
        } else if (isPaused) {
            statusError = ""
            voiceEngine.resume()
        } else if (isListening) {
            voiceEngine.stopListening()
        } else {
            streamJob?.cancel()
            isStreaming = false
            voiceEngine.stopSpeaking(resetToIdle = false)
            val hasPerm = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            if (hasPerm) {
                statusError = ""
                voiceEngine.autoDialogEnabled = continuousDialog
                voiceEngine.startListening()
            } else {
                permissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(ObsidianBg)
            .padding(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        // Header
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "MRX ULTRA X",
                color = Color.White,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 1.5.sp
            )
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                IconButton(onClick = {
                    val hasCam = ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.CAMERA
                    ) == PackageManager.PERMISSION_GRANTED
                    if (hasCam) {
                        showVisionCamera = true
                        visionResultText = ""
                    } else {
                        pendingCaptureAfterPermission = false
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    }
                }) {
                    Icon(
                        Icons.Default.CameraAlt,
                        contentDescription = "MRX Vision камера",
                        tint = if (showVisionCamera) CrimsonCore else Color(0xFFD4D4D8)
                    )
                }
                IconButton(onClick = { activeScreen = "core" }) {
                    Icon(
                        Icons.Default.Chat,
                        contentDescription = "Чат и реактор",
                        tint = if (activeScreen == "core") CrimsonCore else Color(0xFF71717A)
                    )
                }
                IconButton(onClick = {
                    installedApps = appLauncher.getInstalledLauncherApps()
                    activeScreen = "apps"
                }) {
                    Icon(
                        Icons.Default.Apps,
                        contentDescription = "Установленные приложения",
                        tint = if (activeScreen == "apps") CrimsonCore else Color(0xFF71717A)
                    )
                }
            }
        }

        if (activeScreen == "apps") {
            // Installed Apps Browser with Search
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = appSearchQuery,
                onValueChange = { appSearchQuery = it },
                modifier = Modifier.fillMaxWidth(),
                placeholder = { Text("Поиск установленных приложений...", color = Color(0xFF71717A)) },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = CrimsonCore) },
                singleLine = true,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = CrimsonCore,
                    unfocusedBorderColor = Color(0x33FFFFFF),
                    focusedTextColor = Color.White,
                    unfocusedTextColor = Color.White
                )
            )
            Spacer(Modifier.height(10.dp))
            val filtered = installedApps.filter {
                val q = appSearchQuery.trim().lowercase()
                q.isEmpty() || it.label.lowercase().contains(q) || it.packageName.lowercase().contains(q)
            }
            Text(
                text = "Найдено приложений: ${filtered.size} (без root, через PackageManager)",
                color = Color(0xFF71717A),
                fontSize = 12.sp,
                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp)
            )
            // Быстрая проверка 5 ключевых команд через PackageManager и Intent
            val quickCommands = remember {
                listOf(
                    "Открой YouTube",
                    "Открой Telegram",
                    "Открой Chrome",
                    "Открой камеру",
                    "Открой настройки"
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                quickCommands.forEach { cmdText ->
                    val parsedQuick = remember(cmdText) { VoiceCommandParser.parse(cmdText) }
                    val checkQuick = remember(installedApps, cmdText) {
                        parsedQuick?.let { appLauncher.checkCommandAvailability(it) }
                    }
                    val ok = checkQuick?.installed == true && checkQuick.canLaunch
                    TextButton(
                        onClick = {
                            if (parsedQuick != null) {
                                activeScreen = "core"
                                if (parsedQuick.requiresConfirmation) {
                                    pendingCommand = parsedQuick
                                    voiceEngine.speak("Требуется подтверждение: ${parsedQuick.humanLabel}.")
                                } else {
                                    runParsedCommand(parsedQuick)
                                }
                            }
                        },
                        modifier = Modifier
                            .weight(1f)
                            .background(
                                if (ok) Color(0x2210B981) else Color(0x22E11D48),
                                RoundedCornerShape(8.dp)
                            )
                    ) {
                        Text(
                            text = when {
                                cmdText.contains("YouTube") -> "YT"
                                cmdText.contains("Telegram") -> "TG"
                                cmdText.contains("Chrome") -> "CR"
                                cmdText.contains("камер") -> "CAM"
                                else -> "SET"
                            },
                            color = if (ok) Color(0xFF6EE7B7) else CrimsonGlow,
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
            }
            LazyColumn(
                modifier = Modifier.weight(1f).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(filtered, key = { it.packageName }) { app ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(ObsidianSurface, RoundedCornerShape(12.dp))
                            .border(1.dp, Color(0x1FFFFFFF), RoundedCornerShape(12.dp))
                            .clickable {
                                if (app.isSensitive) {
                                    pendingAppLaunch = app
                                } else {
                                    val res = appLauncher.launchPackage(app.packageName, app.label)
                                    voiceEngine.speak(res.spokenFeedback)
                                    if (!res.success) statusError = res.spokenFeedback
                                }
                            }
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(app.label, color = Color.White, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                            Text(app.packageName, color = Color(0xFF71717A), fontSize = 11.sp)
                        }
                        Text(
                            text = if (app.isSensitive) "Подтвердить" else "Открыть",
                            color = if (app.isSensitive) Color(0xFFFCD34D) else CrimsonGlow,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
        } else {
            // Ultron Reactor Core + Wake Word ON/OFF + Continuous Dialog
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Wake Word", color = if (wakeWordEnabled) CrimsonGlow else Color(0xFFA1A1AA), fontSize = 11.sp)
                    Spacer(Modifier.size(4.dp))
                    Switch(
                        checked = wakeWordEnabled,
                        onCheckedChange = { enable ->
                            if (enable) {
                                val hasMic = ContextCompat.checkSelfPermission(
                                    context,
                                    Manifest.permission.RECORD_AUDIO
                                ) == PackageManager.PERMISSION_GRANTED
                                if (!hasMic) {
                                    statusError = "Разрешите RECORD_AUDIO перед включением Wake Word."
                                    permissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                } else {
                                    wakeWordEnabled = true
                                    wakeStatusLabel = "Запуск офлайн Wake Word (Vosk)..."
                                    sendWakeServiceAction(MrxWakeWordService.ACTION_START)
                                }
                            } else {
                                wakeWordEnabled = false
                                pendingWakeAck = false
                                awaitingWakeResumeAfterReply = false
                                wakeStatusLabel = "Wake Word выключен"
                                sendWakeServiceAction(MrxWakeWordService.ACTION_STOP)
                            }
                        }
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Непрерывный", color = Color(0xFFA1A1AA), fontSize = 11.sp)
                    Spacer(Modifier.size(4.dp))
                    Switch(
                        checked = continuousDialog,
                        onCheckedChange = { continuousDialog = it }
                    )
                }
            }
            if (wakeWordEnabled || wakeStateLog.isNotEmpty()) {
                Text(
                    text = "$wakePhase · активаций: $wakeActivationCount · $wakeStatusLabel",
                    color = CrimsonGlow,
                    fontSize = 11.sp,
                    modifier = Modifier.padding(bottom = 2.dp)
                )
                if (wakeStateLog.isNotEmpty()) {
                    Text(
                        text = wakeStateLog.take(3).joinToString("  ←  "),
                        color = Color(0xFF71717A),
                        fontSize = 9.sp,
                        maxLines = 2,
                        modifier = Modifier.padding(bottom = 2.dp)
                    )
                }
            }

            UltronReactorCanvas(
                state = coreState,
                audioLevel = micLevel,
                modifier = Modifier
                    .size(152.dp)
                    .clickable { toggleMic() }
            )

            Spacer(Modifier.height(6.dp))

            Text(
                text = assistantState.name + when (assistantState) {
                    VoiceAssistantState.LISTENING -> " · Слушаю (тишина 1.5с)"
                    VoiceAssistantState.PROCESSING -> " · Обработка ответа"
                    VoiceAssistantState.SPEAKING -> " · Озвучиваю (нажмите для перебивания)"
                    VoiceAssistantState.PAUSED -> " · Пауза"
                    VoiceAssistantState.ERROR -> " · Ошибка"
                    VoiceAssistantState.IDLE -> " · Готов"
                },
                color = when (assistantState) {
                    VoiceAssistantState.LISTENING -> CrimsonGlow
                    VoiceAssistantState.PROCESSING -> Color(0xFFFCD34D)
                    VoiceAssistantState.SPEAKING -> Color(0xFFFDA4AF)
                    VoiceAssistantState.ERROR -> Color(0xFFEF4444)
                    else -> Color(0xFFA1A1AA)
                },
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.padding(top = 4.dp)
            )
            if (lastRecognizedText.isNotBlank()) {
                Text(
                    text = "Вы: «$lastRecognizedText»",
                    color = Color(0xFFE4E4E7),
                    fontSize = 12.sp,
                    modifier = Modifier.padding(top = 2.dp, bottom = 4.dp)
                )
            }

            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Button(
                    onClick = {
                        streamJob?.cancel()
                        isStreaming = false
                        voiceEngine.stopAll()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1F1F28))
                ) {
                    Icon(Icons.Default.Stop, contentDescription = "STOP", modifier = Modifier.size(16.dp))
                    Spacer(Modifier.size(4.dp))
                    Text("STOP", fontSize = 11.sp)
                }

                Button(
                    onClick = {
                        if (isPaused) voiceEngine.resume() else voiceEngine.pause()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1F1F28))
                ) {
                    Text(if (isPaused) "RESUME" else "PAUSE", fontSize = 11.sp)
                }

                Button(
                    onClick = {
                        voiceEngine.speechRate = speechRate
                        voiceEngine.pitch = speechPitch
                        voiceEngine.repeatLast()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1F1F28))
                ) {
                    Icon(Icons.Default.Refresh, contentDescription = "REPEAT", modifier = Modifier.size(16.dp))
                    Spacer(Modifier.size(4.dp))
                    Text("REPEAT", fontSize = 11.sp)
                }
            }

            // Профили голоса ULTRON (локальный Android TTS — 0 API-запросов)
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                UltronVoiceProfile.entries.forEach { profile ->
                    val active = selectedProfile == profile
                    TextButton(
                        onClick = {
                            selectedProfile = profile
                            speechRate = profile.baseRate
                            speechPitch = profile.basePitch
                            voiceEngine.applyProfile(profile)
                        },
                        modifier = Modifier
                            .weight(1f)
                            .background(
                                if (active) Color(0x33E11D48) else ObsidianSurface,
                                RoundedCornerShape(8.dp)
                            )
                    ) {
                        Text(
                            text = when (profile) {
                                UltronVoiceProfile.CLASSIC -> "ULTRON"
                                UltronVoiceProfile.COMMANDER -> "Команд."
                                UltronVoiceProfile.TACTICAL -> "Тактик"
                                UltronVoiceProfile.NATURAL -> "Обычн."
                            },
                            color = if (active) Color.White else Color(0xFFA1A1AA),
                            fontSize = 10.sp
                        )
                    }
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 2.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Скорость: ${"%.2f".format(speechRate)}×", color = Color(0xFFA1A1AA), fontSize = 11.sp)
                    Slider(
                        value = speechRate,
                        onValueChange = { speechRate = it },
                        valueRange = 0.65f..1.35f,
                        colors = SliderDefaults.colors(thumbColor = CrimsonCore, activeTrackColor = CrimsonCore)
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text("Тон: ${"%.2f".format(speechPitch)}", color = Color(0xFFA1A1AA), fontSize = 11.sp)
                    Slider(
                        value = speechPitch,
                        onValueChange = { speechPitch = it },
                        valueRange = 0.40f..1.15f,
                        colors = SliderDefaults.colors(thumbColor = CrimsonCore, activeTrackColor = CrimsonCore)
                    )
                }
            }

            if (statusError.isNotBlank()) {
                Text(
                    text = statusError,
                    color = Color(0xFFFCD34D),
                    fontSize = 12.sp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 4.dp)
                        .background(Color(0x22F59E0B), RoundedCornerShape(8.dp))
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                )
            }

            LazyColumn(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(messages, key = { it.id }) { msg ->
                    val isUser = msg.role == "user"
                    Box(
                        modifier = Modifier.fillMaxWidth(),
                        contentAlignment = if (isUser) Alignment.CenterEnd else Alignment.CenterStart
                    ) {
                        Column(
                            modifier = Modifier
                                .background(
                                    color = if (isUser) Color(0xFF1A1A24) else ObsidianSurface,
                                    shape = RoundedCornerShape(12.dp)
                                )
                                .border(
                                    width = 1.dp,
                                    color = if (isUser) Color(0x22FFFFFF) else Color(0x33E11D48),
                                    shape = RoundedCornerShape(12.dp)
                                )
                                .padding(12.dp)
                        ) {
                            Text(
                                text = if (msg.content.isEmpty() && !isUser) "Обработка запроса..." else msg.content,
                                color = Color(0xFFF4F4F5),
                                fontSize = 14.sp
                            )
                            if (msg.provider.isNotBlank()) {
                                Spacer(Modifier.height(4.dp))
                                Text(msg.provider, color = Color(0xFF71717A), fontSize = 10.sp)
                            }
                        }
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = inputText,
                    onValueChange = { inputText = it },
                    modifier = Modifier.weight(1f),
                    placeholder = { Text("Скажите «Открой YouTube» или спросите ИИ...", color = Color(0xFF71717A)) },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = CrimsonCore,
                        unfocusedBorderColor = Color(0x33FFFFFF),
                        focusedTextColor = Color.White,
                        unfocusedTextColor = Color.White
                    )
                )
                IconButton(
                    onClick = toggleMic,
                    modifier = Modifier
                        .size(48.dp)
                        .background(if (isListening) CrimsonCore else ObsidianSurface, CircleShape)
                ) {
                    Icon(
                        imageVector = if (isListening) Icons.Default.MicOff else Icons.Default.Mic,
                        contentDescription = "Микрофон",
                        tint = Color.White
                    )
                }
                IconButton(
                    onClick = { sendPrompt(inputText) },
                    modifier = Modifier
                        .size(48.dp)
                        .background(CrimsonCore, CircleShape)
                ) {
                    Icon(Icons.Default.Send, contentDescription = "Отправить", tint = Color.White)
                }
            }
        }
    }

    // Confirmation dialog for sensitive voice commands
    pendingCommand?.let { cmd ->
        AlertDialog(
            onDismissRequest = { pendingCommand = null },
            containerColor = ObsidianSurface,
            title = { Text("Подтвердите действие", color = Color.White) },
            text = {
                Text(
                    text = "${cmd.humanLabel}\n\n${cmd.confirmationReason}",
                    color = Color(0xFFD4D4D8)
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        val toRun = cmd
                        pendingCommand = null
                        runParsedCommand(toRun)
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = CrimsonCore)
                ) { Text("Подтвердить") }
            },
            dismissButton = {
                TextButton(onClick = { pendingCommand = null }) {
                    Text("Отмена", color = Color(0xFFA1A1AA))
                }
            }
        )
    }

    // Confirmation dialog for launching sensitive apps from the Installed Apps list
    pendingAppLaunch?.let { app ->
        AlertDialog(
            onDismissRequest = { pendingAppLaunch = null },
            containerColor = ObsidianSurface,
            title = { Text("Открыть «${app.label}»?", color = Color.White) },
            text = {
                Text(
                    text = "Приложение может изменять настройки или работать с личными данными.",
                    color = Color(0xFFD4D4D8)
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        val target = app
                        pendingAppLaunch = null
                        val res = appLauncher.launchPackage(target.packageName, target.label)
                        voiceEngine.speak(res.spokenFeedback)
                        if (!res.success) statusError = res.spokenFeedback
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = CrimsonCore)
                ) { Text("Открыть") }
            },
            dismissButton = {
                TextButton(onClick = { pendingAppLaunch = null }) {
                    Text("Отмена", color = Color(0xFFA1A1AA))
                }
            }
        )
    }

    // Full-screen CameraX Vision Overlay
    if (showVisionCamera) {
        MrxCameraXOverlay(
            useFrontCamera = cameraUseFront,
            onToggleCameraFacing = { cameraUseFront = !cameraUseFront },
            flashEnabled = cameraFlashEnabled,
            onFlashChanged = { cameraFlashEnabled = it },
            captureTrigger = cameraCaptureTrigger,
            initialPrompt = visionPrompt,
            isAnalyzing = visionAnalyzing,
            analysisResult = visionResultText,
            onClose = {
                showVisionCamera = false
                cameraFlashEnabled = false
                visionAnalyzing = false
            },
            onSnapshotReadyForConsent = {
                voiceEngine.speechRate = speechRate
                voiceEngine.pitch = speechPitch
                voiceEngine.speak("Снимок готов. Подтвердите отправку изображения на анализ.")
            },
            onAnalyzeConfirmed = { base64Jpeg, prompt ->
                if (!visionAnalyzing) {
                    visionAnalyzing = true
                    visionResultText = ""
                    val q = prompt.ifBlank { "Что ты видишь на этом снимке? Опиши объекты, текст и обстановку на русском языке." }
                    messages.add(UiMessage(UUID.randomUUID().toString(), "user", "📷 $q"))
                    val assistantId = UUID.randomUUID().toString()
                    messages.add(UiMessage(assistantId, "assistant", ""))
                    if (wakeWordEnabled) {
                        awaitingWakeResumeAfterReply = true
                    }
                    scope.launch {
                        val acc = StringBuilder()
                        var activeProvider = ""
                        try {
                            apiClient.streamChat(
                                message = q,
                                history = emptyList(),
                                imageBase64 = base64Jpeg,
                                imageMimeType = "image/jpeg"
                            ).collect { ev ->
                                when (ev.type) {
                                    "meta" -> activeProvider = ev.provider
                                    "delta" -> {
                                        acc.append(ev.text)
                                        visionResultText = acc.toString()
                                        val idx = messages.indexOfFirst { it.id == assistantId }
                                        if (idx >= 0) {
                                            messages[idx] = messages[idx].copy(
                                                content = acc.toString(),
                                                provider = activeProvider
                                            )
                                        }
                                    }
                                    "error" -> {
                                        statusError = ev.text
                                        visionResultText = ev.text
                                    }
                                }
                            }
                            visionAnalyzing = false
                            val reply = acc.toString().trim()
                            if (reply.isNotEmpty() && autoSpeak) {
                                voiceEngine.speechRate = speechRate
                                voiceEngine.pitch = speechPitch
                                voiceEngine.speak(reply)
                            }
                        } catch (e: Exception) {
                            visionAnalyzing = false
                            val errMsg = e.message ?: "Ошибка анализа изображения."
                            statusError = errMsg
                            visionResultText = errMsg
                        }
                    }
                }
            },
            onStatusMessage = { msg -> statusError = msg }
        )
    }
}

private var voiceEngineRef: UltronVoiceEngine? = null
private fun voiceEngineHolder(): UltronVoiceEngine? = voiceEngineRef

@Composable
fun UltronReactorCanvas(
    state: String,
    audioLevel: Float,
    modifier: Modifier = Modifier
) {
    val transition = rememberInfiniteTransition(label = "reactor")
    val angle by transition.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = when (state) {
                    "thinking" -> 2200
                    "speaking" -> 2600
                    "listening" -> 3400
                    else -> 9000
                },
                easing = LinearEasing
            ),
            repeatMode = RepeatMode.Restart
        ),
        label = "angle"
    )

    Canvas(modifier = modifier) {
        val radius = size.minDimension * 0.46f
        val center = Offset(size.width / 2f, size.height / 2f)
        val glowAlpha = when (state) {
            "listening", "speaking" -> 0.55f + audioLevel * 0.35f
            "thinking" -> 0.52f
            else -> 0.3f
        }

        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(CrimsonGlow.copy(alpha = glowAlpha), Color.Transparent),
                center = center,
                radius = radius * 1.1f
            ),
            radius = radius * 1.1f,
            center = center
        )

        rotate(angle, pivot = center) {
            for (i in 0 until 3) {
                drawArc(
                    color = CrimsonCore.copy(alpha = 0.85f),
                    startAngle = i * 120f,
                    sweepAngle = 74f,
                    useCenter = false,
                    topLeft = Offset(center.x - radius * 0.82f, center.y - radius * 0.82f),
                    size = Size(radius * 1.64f, radius * 1.64f),
                    style = Stroke(width = 6f, cap = StrokeCap.Round)
                )
            }
        }

        rotate(-angle * 1.4f, pivot = center) {
            for (i in 0 until 4) {
                drawArc(
                    color = CrimsonGlow.copy(alpha = 0.65f),
                    startAngle = i * 90f,
                    sweepAngle = 48f,
                    useCenter = false,
                    topLeft = Offset(center.x - radius * 0.58f, center.y - radius * 0.58f),
                    size = Size(radius * 1.16f, radius * 1.16f),
                    style = Stroke(width = 4f, cap = StrokeCap.Round)
                )
            }
        }

        drawCircle(color = Color(0xFF0A0A0E), radius = radius * 0.35f, center = center)
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(Color(0xFFFFF0F3), CrimsonGlow, CrimsonCore, Color.Transparent),
                center = center,
                radius = radius * (0.28f + audioLevel * 0.1f)
            ),
            radius = radius * (0.28f + audioLevel * 0.1f),
            center = center
        )
    }
}
