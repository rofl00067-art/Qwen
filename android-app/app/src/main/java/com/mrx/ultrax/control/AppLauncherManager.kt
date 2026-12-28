package com.mrx.ultrax.control

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.MediaStore
import android.provider.Settings

data class InstalledAppInfo(
    val label: String,
    val packageName: String,
    val isSensitive: Boolean
)

data class AppCheckResult(
    val installed: Boolean,
    val canLaunch: Boolean,
    val packageName: String,
    val displayName: String,
    val message: String
)

data class CommandExecutionResult(
    val success: Boolean,
    val spokenFeedback: String,
    val packageName: String = "",
    val installed: Boolean = true,
    val actionType: String = ""
)

class AppLauncherManager(private val context: Context) {

    private val pm: PackageManager = context.packageManager

    fun getInstalledLauncherApps(): List<InstalledAppInfo> {
        val intent = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_LAUNCHER)
        }
        val resolveInfos = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            pm.queryIntentActivities(intent, 0)
        }

        val myPkg = context.packageName
        return resolveInfos
            .mapNotNull { info ->
                val pkg = info.activityInfo?.packageName ?: return@mapNotNull null
                if (pkg == myPkg) return@mapNotNull null
                val label = info.loadLabel(pm)?.toString()?.trim().orEmpty()
                if (label.isEmpty()) return@mapNotNull null
                val lower = "$label $pkg".lowercase()
                val sensitive = listOf("settings", "настройк", "bank", "банк", "pay", "wallet", "mail", "почт")
                    .any { lower.contains(it) }
                InstalledAppInfo(label = label, packageName = pkg, isSensitive = sensitive)
            }
            .distinctBy { it.packageName }
            .sortedBy { it.label.lowercase() }
    }

    fun isPackageInstalled(packageName: String): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(packageName, 0)
            }
            true
        } catch (_: PackageManager.NameNotFoundException) {
            false
        } catch (_: Exception) {
            false
        }
    }

    fun checkAppInstalled(packageName: String, displayName: String = packageName): AppCheckResult {
        val installed = isPackageInstalled(packageName)
        if (!installed) {
            return AppCheckResult(
                installed = false,
                canLaunch = false,
                packageName = packageName,
                displayName = displayName,
                message = "Приложение $displayName ($packageName) не установлено на устройстве."
            )
        }

        val launchIntent = pm.getLaunchIntentForPackage(packageName)
        val resolvedLabel = try {
            val ai = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getApplicationInfo(packageName, PackageManager.ApplicationInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getApplicationInfo(packageName, 0)
            }
            pm.getApplicationLabel(ai).toString()
        } catch (_: Exception) {
            displayName
        }

        return if (launchIntent != null) {
            AppCheckResult(
                installed = true,
                canLaunch = true,
                packageName = packageName,
                displayName = resolvedLabel,
                message = "Приложение $resolvedLabel установлено и готово к запуску."
            )
        } else {
            AppCheckResult(
                installed = true,
                canLaunch = false,
                packageName = packageName,
                displayName = resolvedLabel,
                message = "Приложение $resolvedLabel найдено, но не имеет точки запуска (Launcher Activity)."
            )
        }
    }

    fun resolveAppMatch(
        query: String,
        candidatePackages: List<String> = emptyList(),
        aliases: List<String> = emptyList()
    ): AppCheckResult {
        // 1. Check known packages explicitly via PackageManager
        for (pkg in candidatePackages) {
            val check = checkAppInstalled(pkg, query)
            if (check.installed && check.canLaunch) {
                return check
            }
        }

        // 2. Fuzzy search across visible launcher apps
        val installed = getInstalledLauncherApps()
        val terms = (listOf(query) + aliases).map { it.lowercase().trim() }.filter { it.isNotEmpty() }

        val exact = installed.firstOrNull { app ->
            val l = app.label.lowercase()
            terms.any { l == it }
        }
        if (exact != null) {
            return checkAppInstalled(exact.packageName, exact.label)
        }

        val partial = installed.firstOrNull { app ->
            val l = app.label.lowercase()
            val p = app.packageName.lowercase()
            terms.any { l.contains(it) || p.contains(it) }
        }
        if (partial != null) {
            return checkAppInstalled(partial.packageName, partial.label)
        }

        val primaryHint = candidatePackages.firstOrNull().orEmpty()
        return AppCheckResult(
            installed = false,
            canLaunch = false,
            packageName = primaryHint,
            displayName = query,
            message = if (primaryHint.isNotEmpty()) {
                "Приложение $query ($primaryHint) не найдено на этом устройстве."
            } else {
                "Приложение $query не найдено на этом устройстве."
            }
        )
    }

    fun checkCommandAvailability(parsed: ParsedVoiceCommand): AppCheckResult {
        return when (val action = parsed.action) {
            is VoiceCommandAction.OpenKnownApp -> {
                resolveAppMatch(
                    query = action.appDisplayName,
                    candidatePackages = action.candidatePackages,
                    aliases = action.searchAliases
                )
            }
            is VoiceCommandAction.OpenDynamicApp -> {
                resolveAppMatch(query = action.queryName)
            }
            is VoiceCommandAction.OpenCamera -> {
                val intent = Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA)
                val resolved = intent.resolveActivity(pm)
                if (resolved != null) {
                    AppCheckResult(
                        installed = true,
                        canLaunch = true,
                        packageName = resolved.packageName,
                        displayName = "Камера",
                        message = "Системная камера доступна."
                    )
                } else {
                    resolveAppMatch("Камера", aliases = listOf("camera", "фото"))
                }
            }
            is VoiceCommandAction.OpenSettings -> {
                val intent = Intent(Settings.ACTION_SETTINGS)
                val resolved = intent.resolveActivity(pm)
                AppCheckResult(
                    installed = resolved != null,
                    canLaunch = resolved != null,
                    packageName = resolved?.packageName ?: "com.android.settings",
                    displayName = "Настройки",
                    message = if (resolved != null) {
                        "Системные настройки доступны (требуется подтверждение)."
                    } else {
                        "Не найден обработчик системных настроек."
                    }
                )
            }
            is VoiceCommandAction.GoHome -> {
                val intent = Intent(Intent.ACTION_MAIN).apply {
                    addCategory(Intent.CATEGORY_HOME)
                }
                val resolved = intent.resolveActivity(pm)
                AppCheckResult(
                    installed = resolved != null,
                    canLaunch = resolved != null,
                    packageName = resolved?.packageName ?: "home",
                    displayName = "Домой",
                    message = if (resolved != null) {
                        "Главный экран доступен."
                    } else {
                        "Лаунчер главного экрана не найден."
                    }
                )
            }
            is VoiceCommandAction.CloseCamera,
            is VoiceCommandAction.TakePhoto,
            is VoiceCommandAction.VisionAnalyze,
            is VoiceCommandAction.SwitchCamera,
            is VoiceCommandAction.SetFlash -> {
                AppCheckResult(
                    installed = true,
                    canLaunch = true,
                    packageName = context.packageName,
                    displayName = "MRX Vision (CameraX)",
                    message = "Обрабатывается встроенным модулем CameraX MRX Vision."
                )
            }
        }
    }

    fun launchPackage(packageName: String, displayName: String): CommandExecutionResult {
        val check = checkAppInstalled(packageName, displayName)
        if (!check.installed || !check.canLaunch) {
            return CommandExecutionResult(
                success = false,
                spokenFeedback = check.message,
                packageName = packageName,
                installed = check.installed,
                actionType = "launch_package"
            )
        }

        val launchIntent = pm.getLaunchIntentForPackage(packageName)
            ?: return CommandExecutionResult(
                success = false,
                spokenFeedback = "Приложение ${check.displayName} не найдено или не может быть запущено.",
                packageName = packageName,
                installed = check.installed,
                actionType = "launch_package"
            )

        return try {
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(launchIntent)
            CommandExecutionResult(
                success = true,
                spokenFeedback = "Открываю ${check.displayName}.",
                packageName = packageName,
                installed = true,
                actionType = "launch_package"
            )
        } catch (_: SecurityException) {
            CommandExecutionResult(
                success = false,
                spokenFeedback = "Система Android запретила запуск ${check.displayName}.",
                packageName = packageName,
                installed = true,
                actionType = "launch_package"
            )
        } catch (_: Exception) {
            CommandExecutionResult(
                success = false,
                spokenFeedback = "Не удалось открыть ${check.displayName}: система ограничила запуск.",
                packageName = packageName,
                installed = true,
                actionType = "launch_package"
            )
        }
    }

    fun findAndLaunchApp(
        query: String,
        candidatePackages: List<String> = emptyList(),
        aliases: List<String> = emptyList()
    ): CommandExecutionResult {
        val match = resolveAppMatch(query, candidatePackages, aliases)
        if (!match.installed || !match.canLaunch) {
            return CommandExecutionResult(
                success = false,
                spokenFeedback = match.message,
                packageName = match.packageName,
                installed = match.installed,
                actionType = "find_and_launch"
            )
        }
        return launchPackage(match.packageName, match.displayName)
    }

    fun executeCommand(parsed: ParsedVoiceCommand): CommandExecutionResult {
        return when (val action = parsed.action) {
            is VoiceCommandAction.OpenKnownApp -> {
                findAndLaunchApp(
                    query = action.appDisplayName,
                    candidatePackages = action.candidatePackages,
                    aliases = action.searchAliases
                )
            }
            is VoiceCommandAction.OpenDynamicApp -> {
                findAndLaunchApp(query = action.queryName)
            }
            is VoiceCommandAction.OpenCamera -> {
                try {
                    val intent = Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    val resolved = intent.resolveActivity(pm)
                    if (resolved != null) {
                        context.startActivity(intent)
                        CommandExecutionResult(
                            success = true,
                            spokenFeedback = "Открываю камеру.",
                            packageName = resolved.packageName,
                            installed = true,
                            actionType = "open_camera"
                        )
                    } else {
                        findAndLaunchApp("Камера", aliases = listOf("camera", "фото"))
                    }
                } catch (_: Exception) {
                    CommandExecutionResult(
                        success = false,
                        spokenFeedback = "Не удалось открыть камеру на этом устройстве.",
                        installed = false,
                        actionType = "open_camera"
                    )
                }
            }
            is VoiceCommandAction.OpenSettings -> {
                try {
                    val intent = Intent(Settings.ACTION_SETTINGS).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    val resolved = intent.resolveActivity(pm)
                    if (resolved == null) {
                        CommandExecutionResult(
                            success = false,
                            spokenFeedback = "Системные настройки недоступны на этом устройстве.",
                            installed = false,
                            actionType = "open_settings"
                        )
                    } else {
                        context.startActivity(intent)
                        CommandExecutionResult(
                            success = true,
                            spokenFeedback = "Открываю настройки.",
                            packageName = resolved.packageName,
                            installed = true,
                            actionType = "open_settings"
                        )
                    }
                } catch (_: Exception) {
                    CommandExecutionResult(
                        success = false,
                        spokenFeedback = "Система не позволила открыть настройки.",
                        installed = true,
                        actionType = "open_settings"
                    )
                }
            }
            is VoiceCommandAction.GoHome -> {
                try {
                    val intent = Intent(Intent.ACTION_MAIN).apply {
                        addCategory(Intent.CATEGORY_HOME)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    val resolved = intent.resolveActivity(pm)
                    if (resolved == null) {
                        CommandExecutionResult(
                            success = false,
                            spokenFeedback = "Не удалось определить главный экран.",
                            installed = false,
                            actionType = "go_home"
                        )
                    } else {
                        context.startActivity(intent)
                        CommandExecutionResult(
                            success = true,
                            spokenFeedback = "Возвращаюсь на главный экран.",
                            packageName = resolved.packageName,
                            installed = true,
                            actionType = "go_home"
                        )
                    }
                } catch (_: Exception) {
                    CommandExecutionResult(
                        success = false,
                        spokenFeedback = "Не удалось перейти на главный экран.",
                        installed = true,
                        actionType = "go_home"
                    )
                }
            }
            is VoiceCommandAction.CloseCamera,
            is VoiceCommandAction.TakePhoto,
            is VoiceCommandAction.VisionAnalyze,
            is VoiceCommandAction.SwitchCamera,
            is VoiceCommandAction.SetFlash -> {
                CommandExecutionResult(
                    success = true,
                    spokenFeedback = parsed.humanLabel,
                    packageName = context.packageName,
                    installed = true,
                    actionType = "mrx_vision"
                )
            }
        }
    }
}
