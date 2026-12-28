package com.mrx.ultrax.control

sealed class VoiceCommandAction {
    data class OpenKnownApp(
        val appDisplayName: String,
        val candidatePackages: List<String>,
        val searchAliases: List<String>,
        val requiresConfirmation: Boolean = false,
        val confirmationReason: String = ""
    ) : VoiceCommandAction()

    data class OpenDynamicApp(
        val queryName: String,
        val requiresConfirmation: Boolean = false,
        val confirmationReason: String = ""
    ) : VoiceCommandAction()

    data class OpenCamera(
        val requiresConfirmation: Boolean = false
    ) : VoiceCommandAction()

    data object CloseCamera : VoiceCommandAction()
    data object TakePhoto : VoiceCommandAction()
    data class VisionAnalyze(val prompt: String) : VoiceCommandAction()
    data object SwitchCamera : VoiceCommandAction()
    data class SetFlash(val enabled: Boolean) : VoiceCommandAction()

    data class OpenSettings(
        val requiresConfirmation: Boolean = true,
        val confirmationReason: String = "Открытие системных настроек может позволить изменить параметры устройства."
    ) : VoiceCommandAction()

    data object GoHome : VoiceCommandAction()
}

data class ParsedVoiceCommand(
    val action: VoiceCommandAction,
    val originalText: String,
    val humanLabel: String,
    val requiresConfirmation: Boolean,
    val confirmationReason: String
)

object VoiceCommandParser {

    private val sendDataKeywords = listOf(
        "напиши", "отправь", "отправить", "сообщение", "позвони", "передай", "опубликуй", "оплати"
    )

    private val launchPrefixes = listOf(
        "открой", "открыть", "запусти", "запустить", "включи", "включить",
        "перейди в", "зайди в", "покажи", "вызови", "стартуй", "открывай"
    )

    private data class KnownAppRule(
        val displayName: String,
        val packages: List<String>,
        val aliases: List<String>,
        val defaultConfirm: Boolean = false,
        val confirmReason: String = ""
    )

    private val knownApps = listOf(
        KnownAppRule(
            displayName = "YouTube",
            packages = listOf("com.google.android.youtube"),
            aliases = listOf("youtube", "ютуб", "ютюб", "ю туб", "ютьюб")
        ),
        KnownAppRule(
            displayName = "Telegram",
            packages = listOf("org.telegram.messenger", "org.telegram.messenger.web", "org.thunderdog.challegram"),
            aliases = listOf("telegram", "телеграм", "телеграмм", "телегу", "телега", "тг", "tg")
        ),
        KnownAppRule(
            displayName = "WhatsApp",
            packages = listOf("com.whatsapp", "com.whatsapp.w4b"),
            aliases = listOf("whatsapp", "ватсап", "вотсап", "вацап", "вотсапп", "ватсапп")
        ),
        KnownAppRule(
            displayName = "Chrome",
            packages = listOf("com.android.chrome"),
            aliases = listOf("chrome", "хром", "гугл хром", "браузер", "browser")
        )
    )

    fun parse(rawInput: String): ParsedVoiceCommand? {
        val cleaned = rawInput
            .lowercase()
            .replace(Regex("[^\\p{L}\\p{N}\\s]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()

        if (cleaned.isEmpty()) return null

        // 1. Go Home variations
        if (
            cleaned.contains("вернись домой") ||
            cleaned.contains("на главный экран") ||
            cleaned.contains("главный экран") ||
            cleaned.contains("рабочий стол") ||
            cleaned.contains("сверни всё") ||
            cleaned.contains("сверни все") ||
            cleaned.contains("сверни приложение") ||
            cleaned == "домой" ||
            cleaned == "home" ||
            cleaned == "сверни"
        ) {
            return ParsedVoiceCommand(
                action = VoiceCommandAction.GoHome,
                originalText = rawInput,
                humanLabel = "Вернуться на главный экран",
                requiresConfirmation = false,
                confirmationReason = ""
            )
        }

        // 2. Settings variations (always requires confirmation)
        if (
            cleaned.contains("настройк") ||
            cleaned.contains("параметр") ||
            cleaned.contains("settings")
        ) {
            val reason = "Открытие системных настроек позволяет изменять параметры устройства. Подтвердите переход."
            return ParsedVoiceCommand(
                action = VoiceCommandAction.OpenSettings(confirmationReason = reason),
                originalText = rawInput,
                humanLabel = "Открыть настройки устройства",
                requiresConfirmation = true,
                confirmationReason = reason
            )
        }

        // 3. ULTRON Vision & Camera variations (specific commands first)
        if (
            cleaned.contains("выключи вспыш") ||
            cleaned.contains("отключи вспыш") ||
            cleaned.contains("погаси вспыш") ||
            cleaned.contains("выключи фонарик") ||
            cleaned.contains("flash off")
        ) {
            return ParsedVoiceCommand(
                action = VoiceCommandAction.SetFlash(false),
                originalText = rawInput,
                humanLabel = "Выключить вспышку",
                requiresConfirmation = false,
                confirmationReason = ""
            )
        }

        if (
            cleaned.contains("включи вспыш") ||
            cleaned.contains("активируй вспыш") ||
            cleaned.contains("включи фонарик") ||
            cleaned.contains("flash on")
        ) {
            return ParsedVoiceCommand(
                action = VoiceCommandAction.SetFlash(true),
                originalText = rawInput,
                humanLabel = "Включить вспышку",
                requiresConfirmation = false,
                confirmationReason = ""
            )
        }

        if (
            cleaned.contains("переключи камер") ||
            cleaned.contains("смени камер") ||
            cleaned.contains("поменяй камер") ||
            cleaned.contains("фронтальную камер") ||
            cleaned.contains("переднюю камер") ||
            cleaned.contains("заднюю камер") ||
            cleaned.contains("основную камер") ||
            cleaned.contains("switch camera")
        ) {
            return ParsedVoiceCommand(
                action = VoiceCommandAction.SwitchCamera,
                originalText = rawInput,
                humanLabel = "Переключить камеру",
                requiresConfirmation = false,
                confirmationReason = ""
            )
        }

        if (
            cleaned.contains("закрой камер") ||
            cleaned.contains("выключи камер") ||
            cleaned.contains("отключи камер") ||
            cleaned.contains("останови камер") ||
            cleaned.contains("close camera")
        ) {
            return ParsedVoiceCommand(
                action = VoiceCommandAction.CloseCamera,
                originalText = rawInput,
                humanLabel = "Закрыть камеру",
                requiresConfirmation = false,
                confirmationReason = ""
            )
        }

        if (
            cleaned.contains("опиши окружающ") ||
            cleaned.contains("опиши обстановк") ||
            cleaned.contains("опиши окружен") ||
            cleaned.contains("опиши сцен") ||
            cleaned.contains("опиши комнат") ||
            cleaned.contains("что вокруг")
        ) {
            return ParsedVoiceCommand(
                action = VoiceCommandAction.VisionAnalyze(
                    "Опиши окружающую обстановку на этом снимке: пространство, освещение, расположение предметов и контекст на русском языке."
                ),
                originalText = rawInput,
                humanLabel = "Описать окружающую обстановку",
                requiresConfirmation = false,
                confirmationReason = ""
            )
        }

        if (
            cleaned.contains("посмотри на это") ||
            cleaned.contains("взгляни на это") ||
            cleaned.contains("изучи это") ||
            cleaned.contains("проанализируй кадр") ||
            cleaned.contains("прочитай текст")
        ) {
            return ParsedVoiceCommand(
                action = VoiceCommandAction.VisionAnalyze(
                    "Внимательно изучи этот снимок. Определи главный объект, прочитай весь видимый текст (OCR) и опиши важные детали на русском языке."
                ),
                originalText = rawInput,
                humanLabel = "Посмотреть и проанализировать",
                requiresConfirmation = false,
                confirmationReason = ""
            )
        }

        if (
            cleaned.contains("что ты видишь") ||
            cleaned.contains("что видишь") ||
            cleaned.contains("что в кадре") ||
            cleaned.contains("что передо мной") ||
            cleaned.contains("what do you see")
        ) {
            return ParsedVoiceCommand(
                action = VoiceCommandAction.VisionAnalyze(
                    "Что ты видишь на этом снимке? Кратко перечисли основные объекты, надписи и общую обстановку на русском языке."
                ),
                originalText = rawInput,
                humanLabel = "Что ты видишь?",
                requiresConfirmation = false,
                confirmationReason = ""
            )
        }

        if (
            cleaned.contains("сделай фото") ||
            cleaned.contains("сделай снимок") ||
            cleaned.contains("сфотографируй") ||
            cleaned.contains("щёлкни") ||
            cleaned.contains("щелкни") ||
            cleaned == "фото" ||
            cleaned == "снимок"
        ) {
            return ParsedVoiceCommand(
                action = VoiceCommandAction.TakePhoto,
                originalText = rawInput,
                humanLabel = "Сделать снимок",
                requiresConfirmation = false,
                confirmationReason = ""
            )
        }

        if (
            cleaned.contains("камер") ||
            cleaned.contains("camera") ||
            cleaned.contains("включи фото") ||
            cleaned.contains("режим фото") ||
            cleaned.contains("открой vision")
        ) {
            return ParsedVoiceCommand(
                action = VoiceCommandAction.OpenCamera(),
                originalText = rawInput,
                humanLabel = "Открыть камеру",
                requiresConfirmation = false,
                confirmationReason = ""
            )
        }

        val mentionsSendData = sendDataKeywords.any { cleaned.contains(it) }

        // 4. Known app rules
        for (rule in knownApps) {
            if (rule.aliases.any { alias -> matchesWordOrPhrase(cleaned, alias) }) {
                val shouldConfirm = rule.defaultConfirm || mentionsSendData
                val reason = if (mentionsSendData) {
                    "Команда может отправить сообщение или данные через ${rule.displayName}. Подтвердите запуск."
                } else {
                    rule.confirmReason
                }
                return ParsedVoiceCommand(
                    action = VoiceCommandAction.OpenKnownApp(
                        appDisplayName = rule.displayName,
                        candidatePackages = rule.packages,
                        searchAliases = rule.aliases,
                        requiresConfirmation = shouldConfirm,
                        confirmationReason = reason
                    ),
                    originalText = rawInput,
                    humanLabel = "Открыть ${rule.displayName}",
                    requiresConfirmation = shouldConfirm,
                    confirmationReason = reason
                )
            }
        }

        // 5. Generic dynamic app launch: "открой <название>"
        for (prefix in launchPrefixes) {
            if (cleaned.startsWith("$prefix ")) {
                val appQuery = cleaned.removePrefix("$prefix ").trim()
                    .removePrefix("приложение ")
                    .removePrefix("программу ")
                    .trim()
                if (appQuery.isNotEmpty() && appQuery.length <= 40) {
                    val sensitiveApp = listOf("банк", "sber", "tinkoff", "сбер", "кошел", "wallet", "оплат", "почт", "mail")
                        .any { appQuery.contains(it) }
                    val shouldConfirm = mentionsSendData || sensitiveApp
                    val reason = when {
                        mentionsSendData -> "Команда содержит действие отправки данных через «$appQuery». Подтвердите запуск."
                        sensitiveApp -> "Приложение «$appQuery» может выполнять финансовые операции или отправлять личные данные. Подтвердите запуск."
                        else -> ""
                    }
                    return ParsedVoiceCommand(
                        action = VoiceCommandAction.OpenDynamicApp(
                            queryName = appQuery,
                            requiresConfirmation = shouldConfirm,
                            confirmationReason = reason
                        ),
                        originalText = rawInput,
                        humanLabel = "Открыть «$appQuery»",
                        requiresConfirmation = shouldConfirm,
                        confirmationReason = reason
                    )
                }
            }
        }

        return null
    }

    private fun matchesWordOrPhrase(text: String, target: String): Boolean {
        if (target.contains(" ")) {
            return text.contains(target)
        }
        return text.split(" ").any { it == target || (target.length >= 4 && it.startsWith(target)) }
    }
}
