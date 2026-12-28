package com.mrx.ultrax.wake

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.mrx.ultrax.MainActivity

/**
 * Foreground Service для честного и прозрачного ожидания ключевого слова «МРХ» / «MRX»
 * (foregroundServiceType="microphone").
 * Гарантирует освобождение AudioRecord перед запуском SpeechRecognizer и чистый
 * перезапуск ожидания (RESTARTING -> WAITING_FOR_WAKE_WORD) после каждого ответа.
 */
class MrxWakeWordService : Service() {

    private var wakeEngine: WakeWordEngine? = null
    private var activationCount: Int = 0

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopForeground(STOP_FOREGROUND_REMOVE)
                wakeEngine?.release()
                wakeEngine = null
                broadcastEvent("stopped", "Wake Word остановлен.", "OFF")
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_PAUSE -> {
                wakeEngine?.pause()
                updateNotification("MRX Wake Word: эхо-защита (ответ / вопрос)")
                broadcastEvent("state", "AudioRecord освобождён для вопроса/TTS", "PAUSED")
                return START_STICKY
            }
            ACTION_RESUME -> {
                broadcastEvent("state", "Возобновление ожидания «МРХ»", "RESTARTING")
                ensureWakeEngineStarted(resumeOnly = true)
                updateNotification("Ожидание «МРХ» / «MRX» (активаций: $activationCount)")
                return START_STICKY
            }
            else -> {
                val notification = buildNotification("Инициализация офлайн Wake Word...")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notification)
                }
                ensureWakeEngineStarted(resumeOnly = false)
                return START_STICKY
            }
        }
    }

    private fun ensureWakeEngineStarted(resumeOnly: Boolean) {
        if (wakeEngine == null) {
            wakeEngine = WakeWordEngine(
                context = applicationContext,
                onMatch = { match ->
                    val eventName = when (match.command) {
                        WakeCommand.WAKE -> {
                            activationCount += 1
                            "wake"
                        }
                        WakeCommand.STOP -> "stop"
                        WakeCommand.PAUSE -> "pause"
                        WakeCommand.DISABLE_VOICE -> "disable_voice"
                    }
                    // AudioRecord уже остановлен внутри WakeWordEngine перед вызовом onMatch
                    val nextState = if (match.command == WakeCommand.WAKE) "ACTIVATED" else "RESTARTING"
                    broadcastEvent(eventName, match.trailingText, nextState, activationCount)
                },
                onStatus = { msg ->
                    updateNotification(msg)
                    val st = if (msg.contains("Ожидание", ignoreCase = true)) {
                        "WAITING_FOR_WAKE_WORD"
                    } else {
                        "RESTARTING"
                    }
                    broadcastEvent("status", msg, st, activationCount)
                },
                onError = { err ->
                    updateNotification("Ошибка Wake Word")
                    broadcastEvent("error", err, "ERROR", activationCount)
                }
            ).also { it.start() }
        } else if (resumeOnly) {
            wakeEngine?.resume()
        } else {
            wakeEngine?.resume()
        }
    }

    private fun broadcastEvent(
        event: String,
        text: String = "",
        state: String = "",
        count: Int = activationCount
    ) {
        val intent = Intent(ACTION_WAKE_EVENT).apply {
            setPackage(packageName)
            putExtra(EXTRA_EVENT, event)
            putExtra(EXTRA_TEXT, text)
            putExtra(EXTRA_STATE, state)
            putExtra(EXTRA_ACTIVATION_COUNT, count)
        }
        sendBroadcast(intent)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "MRX Wake Word",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Постоянное уведомление при локальном ожидании ключевого слова МРХ / MRX"
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(contentText: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        val stopIntent = Intent(this, MrxWakeWordService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("MRX ULTRA X — Wake Word")
            .setContentText(contentText)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(openPending)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Выключить", stopPending)
            .build()
    }

    private fun updateNotification(text: String) {
        val nm = getSystemService(NotificationManager::class.java)
        nm?.notify(NOTIFICATION_ID, buildNotification(text))
    }

    override fun onDestroy() {
        wakeEngine?.release()
        wakeEngine = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val CHANNEL_ID = "mrx_wake_channel"
        const val NOTIFICATION_ID = 4071
        const val ACTION_START = "com.mrx.ultrax.WAKE_START"
        const val ACTION_PAUSE = "com.mrx.ultrax.WAKE_PAUSE"
        const val ACTION_RESUME = "com.mrx.ultrax.WAKE_RESUME"
        const val ACTION_STOP = "com.mrx.ultrax.WAKE_STOP"
        const val ACTION_WAKE_EVENT = "com.mrx.ultrax.WAKE_EVENT"
        const val EXTRA_EVENT = "event"
        const val EXTRA_TEXT = "text"
        const val EXTRA_STATE = "state"
        const val EXTRA_ACTIVATION_COUNT = "activation_count"
    }
}
