# MRX ULTRA X — Нативный Android-проект (Kotlin + Jetpack Compose)

Этот каталог содержит готовый проект Android Studio для сборки нативного `.apk` без платных сервисов.

## Почему APK не собран в облачной среде
В облачном Node.js-контейнере отсутствуют `java`, `Android SDK` и `Gradle`, поэтому бинарный файл `.apk` нужно собрать локально на компьютере с Android Studio или в CI (GitHub Actions).

## Что уже реализовано
- `MainActivity.kt` — чёрно-красный интерфейс Альтрона на Jetpack Compose, анимированный реактор `UltronReactorCanvas`, запрос разрешения `RECORD_AUDIO` во время работы, кнопки `STOP` и `REPEAT`, профили голоса ULTRON (`0.89×` / `0.56`), переключатель непрерывного диалога и список установленных приложений.
- `UltronVoiceEngine.kt` — офлайн-приоритетный русский `SpeechRecognizer` (`ru-RU`) с резервом `RecognizerIntent` и локальный мужской `TextToSpeech` с выразительной интонацией.
- `control/VoiceCommandParser.kt` и `control/AppLauncherManager.kt` — распознавание русских команд («Открой YouTube», «Открой Telegram», «Открой Chrome», «Открой камеру», «Открой настройки», «Вернись домой»), явная проверка установки через `PackageManager.getPackageInfo()` и запуск через `Intent`.
- `bridge/MrxAndroidBridge.kt` — безопасный `@JavascriptInterface` мост (`window.MrxAndroidBridge`) для подключения веб-интерфейса MRX ULTRA X к нативному запуску приложений и проверке пакетов с обязательным подтверждением чувствительных команд.
- `AiFailoverClient.kt` — потоковый SSE-клиент OkHttp, подключённый к серверу MRX ULTRA X (`BuildConfig.MRX_BACKEND_URL`).
- `KeystoreVault.kt` — аппаратное шифрование AES-256-GCM через `AndroidKeyStore`.
- `MrxDatabase.kt` — локальное хранение истории диалогов в Room.
- `wake/WakeWordEngine.kt` и `wake/MrxWakeWordService.kt` — настоящий офлайн-движок ключевого слова «МРХ» / «MRX» на базе `Vosk` (`com.alphacephei:vosk-android:0.3.75`) с ограниченным словарём и Foreground Service (`foregroundServiceType="microphone"`), без имитации через перезапуск `SpeechRecognizer` и без платных API.
- `AndroidManifest.xml` — разрешения `INTERNET`, `RECORD_AUDIO`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `POST_NOTIFICATIONS` и явные `<queries>` для YouTube, Telegram, WhatsApp, Chrome, камеры, настроек и сервисов речи на Android 11–15 (без `QUERY_ALL_PACKAGES`, без `CAMERA` и без root).

## Офлайн-модель для Wake Word (Android)
1. Скачайте бесплатную русскую модель `vosk-model-small-ru-0.22` с сайта AlphaCephei.
2. Распакуйте её содержимое в `android-app/app/src/main/assets/model-ru/`.
3. Без этой папки `WakeWordEngine` честно сообщит об отсутствии модели (не имитируя локальный KWS через перезапуск `SpeechRecognizer`).

## Как собрать APK
1. Откройте папку `android-app` в **Android Studio (Ladybug / Meerkat+)**.
2. При необходимости замените `MRX_BACKEND_URL` в `app/build.gradle.kts` на URL вашего развёрнутого сервера.
3. Выполните `Build → Build Bundle(s) / APK(s) → Build APK(s)` или в терминале:
   ```bash
   ./gradlew assembleDebug
   ```
4. Готовый APK появится по пути: `app/build/outputs/apk/debug/app-debug.apk`.
