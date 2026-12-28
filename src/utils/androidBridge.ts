import type { ParsedWebVoiceCommand } from "./voiceCommands";

export type RuntimeMode = "android-bridge" | "android-webview" | "web-browser";

export interface MrxAndroidNativeBridge {
  getBridgeInfoJson(): string;
  isAppInstalled(packageName: string): string;
  checkCommand(commandText: string): string;
  executeVoiceCommand(commandText: string, userConfirmed: boolean): string;
  launchAppByPackage(packageName: string, displayName: string): string;
  getInstalledAppsJson(): string;
  isSpeechRecognitionAvailable?(): string;
  startSpeechRecognition?(): string;
  stopSpeechRecognition?(): void;
  cancelSpeechRecognition?(): void;
  startNetworkScan?(): string;
  stopNetworkScan?(): string;
  getLocalNetworkSnapshotJson?(): string;
}

export interface BridgeRadarDevice {
  id: string;
  name: string;
  ip: string;
  serviceType: string;
  status: "online" | "responding" | "scanned";
  rssi?: string;
}

export interface BridgeNetworkSnapshot {
  ssid?: string;
  localIp?: string;
  gateway?: string;
  subnet?: string;
  protocol?: string;
  scanning?: boolean;
  devices?: BridgeRadarDevice[];
}

export interface BridgeSpeechAvailability {
  available: boolean;
  hasRecordAudioPermission: boolean;
  language: string;
  message: string;
}

export interface BridgeSpeechEvent {
  type: "ready" | "partial" | "final" | "rms" | "error" | "end";
  text?: string;
  level?: number;
  code?: string;
  message?: string;
}

export interface BridgeInfo {
  platform: string;
  isNativeBridge: boolean;
  bridgeVersion: string;
  hostPackage: string;
  sdkInt: number;
  speechRecognitionAvailable?: boolean;
  hasRecordAudioPermission?: boolean;
  speechLanguage?: string;
  supportedCommands: string[];
}

export interface AppRuntimeInfo {
  mode: RuntimeMode;
  label: string;
  canLaunchNativeApps: boolean;
  description: string;
  userAgent: string;
  bridgeInfo: BridgeInfo | null;
}

export interface BridgeCheckResult {
  matched?: boolean;
  label?: string;
  installed: boolean;
  canLaunch: boolean;
  packageName: string;
  displayName?: string;
  requiresConfirmation?: boolean;
  confirmationReason?: string;
  message: string;
}

export interface BridgeExecutionResult {
  executed: boolean;
  success: boolean;
  installed: boolean;
  packageName?: string;
  actionType?: string;
  label?: string;
  requiresConfirmation?: boolean;
  confirmationReason?: string;
  spokenFeedback: string;
}

export interface BridgeInstalledApp {
  label: string;
  packageName: string;
  isSensitive: boolean;
}

export interface CommandResolution {
  mode: RuntimeMode;
  executed: boolean;
  success: boolean;
  installed: boolean | null;
  requiresConfirmation: boolean;
  confirmationReason: string;
  message: string;
  packageHint: string;
}

interface BridgeHostWindow {
  MrxAndroidBridge?: Partial<MrxAndroidNativeBridge>;
  __mrxNativeSpeechCallback?: (event: BridgeSpeechEvent) => void;
  navigator?: { userAgent?: string };
}

declare global {
  interface Window {
    MrxAndroidBridge?: MrxAndroidNativeBridge;
    __mrxNativeSpeechCallback?: (event: BridgeSpeechEvent) => void;
  }
}

function getHostWindow(override?: BridgeHostWindow): BridgeHostWindow | undefined {
  if (override) return override;
  if (typeof window !== "undefined") return window;
  return undefined;
}

function hasValidBridge(host?: BridgeHostWindow): host is { MrxAndroidBridge: MrxAndroidNativeBridge; __mrxNativeSpeechCallback?: (event: BridgeSpeechEvent) => void; navigator?: { userAgent?: string } } {
  const b = host?.MrxAndroidBridge;
  return Boolean(
    b &&
      typeof b.getBridgeInfoJson === "function" &&
      typeof b.isAppInstalled === "function" &&
      typeof b.executeVoiceCommand === "function"
  );
}

function safeParseJson<T>(raw: string | undefined | null): T | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function isAndroidWebViewUserAgent(userAgent: string): boolean {
  if (!userAgent) return false;
  const isAndroid = /android/i.test(userAgent);
  if (!isAndroid) return false;
  return /;\s*wv\)/i.test(userAgent) || /version\/\d+\.\d+/i.test(userAgent);
}

export function detectAppRuntime(winOverride?: BridgeHostWindow): AppRuntimeInfo {
  const host = getHostWindow(winOverride);
  const ua = host?.navigator?.userAgent ?? "";

  if (hasValidBridge(host)) {
    const info = safeParseJson<BridgeInfo>(host.MrxAndroidBridge.getBridgeInfoJson());
    return {
      mode: "android-bridge",
      label: "Нативный Android APK (MrxAndroidBridge)",
      canLaunchNativeApps: true,
      description: info
        ? `Подключён нативный мост v${info.bridgeVersion} (Android API ${info.sdkInt}, пакет ${info.hostPackage}). Запуск приложений и проверка установки выполняются через PackageManager и Intent.`
        : "Подключён нативный Android-мост. Запуск приложений выполняется через PackageManager и Intent.",
      userAgent: ua,
      bridgeInfo: info,
    };
  }

  if (isAndroidWebViewUserAgent(ua)) {
    return {
      mode: "android-webview",
      label: "Android WebView (мост не подключён)",
      canLaunchNativeApps: false,
      description:
        "Приложение открыто внутри Android WebView, но интерфейс window.MrxAndroidBridge не зарегистрирован. Чтобы запускать YouTube, Telegram, Chrome, камеру и настройки, подключите MrxAndroidBridge.kt в APK.",
      userAgent: ua,
      bridgeInfo: null,
    };
  }

  return {
    mode: "web-browser",
    label: "Веб-браузер (изолированная среда)",
    canLaunchNativeApps: false,
    description:
      "Проект работает как веб-приложение в браузере. Браузер не имеет доступа к Android PackageManager и системным Intent — запуск приложений не имитируется. Используйте готовый Android-проект (/android-app) или подключите MrxAndroidBridge.",
    userAgent: ua,
    bridgeInfo: null,
  };
}

export function isPackageInstalledViaBridge(
  packageName: string,
  winOverride?: BridgeHostWindow
): BridgeCheckResult | null {
  const host = getHostWindow(winOverride);
  if (!hasValidBridge(host)) return null;
  const parsed = safeParseJson<BridgeCheckResult>(
    host.MrxAndroidBridge.isAppInstalled(packageName)
  );
  if (!parsed) {
    return {
      installed: false,
      canLaunch: false,
      packageName,
      message: "Ошибка чтения ответа от Android PackageManager.",
    };
  }
  return parsed;
}

export function checkCommandViaBridge(
  commandText: string,
  winOverride?: BridgeHostWindow
): BridgeCheckResult | null {
  const host = getHostWindow(winOverride);
  if (!hasValidBridge(host) || typeof host.MrxAndroidBridge.checkCommand !== "function") {
    return null;
  }
  return safeParseJson<BridgeCheckResult>(
    host.MrxAndroidBridge.checkCommand(commandText)
  );
}

export function executeCommandViaBridge(
  commandText: string,
  userConfirmed: boolean,
  winOverride?: BridgeHostWindow
): BridgeExecutionResult | null {
  const host = getHostWindow(winOverride);
  if (!hasValidBridge(host)) return null;
  const parsed = safeParseJson<BridgeExecutionResult>(
    host.MrxAndroidBridge.executeVoiceCommand(commandText, userConfirmed)
  );
  if (!parsed) {
    return {
      executed: false,
      success: false,
      installed: false,
      spokenFeedback: "Ошибка чтения ответа от нативного Android-моста.",
    };
  }
  return parsed;
}

export function getInstalledAppsViaBridge(
  winOverride?: BridgeHostWindow
): BridgeInstalledApp[] {
  const host = getHostWindow(winOverride);
  if (!hasValidBridge(host) || typeof host.MrxAndroidBridge.getInstalledAppsJson !== "function") {
    return [];
  }
  const list = safeParseJson<BridgeInstalledApp[]>(
    host.MrxAndroidBridge.getInstalledAppsJson()
  );
  return Array.isArray(list) ? list : [];
}

export function launchPackageViaBridge(
  packageName: string,
  displayName: string,
  winOverride?: BridgeHostWindow
): BridgeExecutionResult | null {
  const host = getHostWindow(winOverride);
  if (!hasValidBridge(host) || typeof host.MrxAndroidBridge.launchAppByPackage !== "function") {
    return null;
  }
  return safeParseJson<BridgeExecutionResult>(
    host.MrxAndroidBridge.launchAppByPackage(packageName, displayName)
  );
}

export function resolveCommandExecution(
  command: ParsedWebVoiceCommand,
  rawText: string,
  options: { userConfirmed?: boolean; winOverride?: BridgeHostWindow } = {}
): CommandResolution {
  const runtime = detectAppRuntime(options.winOverride);
  const confirmed = Boolean(options.userConfirmed);

  if (runtime.mode === "android-bridge") {
    // Verify installation and confirmation state strictly through native bridge
    if (command.requiresConfirmation && !confirmed) {
      const check = checkCommandViaBridge(rawText, options.winOverride);
      return {
        mode: runtime.mode,
        executed: false,
        success: false,
        installed: check ? check.installed : null,
        requiresConfirmation: true,
        confirmationReason: command.confirmationReason || check?.confirmationReason || "",
        message: check?.message || `Требуется подтверждение: ${command.label}.`,
        packageHint: check?.packageName || command.androidPackageHint,
      };
    }

    const exec = executeCommandViaBridge(rawText, confirmed, options.winOverride);
    if (!exec) {
      return {
        mode: runtime.mode,
        executed: false,
        success: false,
        installed: null,
        requiresConfirmation: false,
        confirmationReason: "",
        message: "Нативный мост MrxAndroidBridge не вернул ответ.",
        packageHint: command.androidPackageHint,
      };
    }

    return {
      mode: runtime.mode,
      executed: exec.executed,
      success: exec.success,
      installed: exec.installed,
      requiresConfirmation: Boolean(exec.requiresConfirmation),
      confirmationReason: exec.confirmationReason || "",
      message: exec.spokenFeedback,
      packageHint: exec.packageName || command.androidPackageHint,
    };
  }

  // Non-bridge environments: never simulate app launch!
  if (command.requiresConfirmation && !confirmed) {
    return {
      mode: runtime.mode,
      executed: false,
      success: false,
      installed: null,
      requiresConfirmation: true,
      confirmationReason: command.confirmationReason,
      message: command.webExplanation,
      packageHint: command.androidPackageHint,
    };
  }

  const runtimePrefix =
    runtime.mode === "android-webview"
      ? "Обнаружен Android WebView без подключённого MrxAndroidBridge."
      : "Среда выполнения: веб-браузер (без доступа к Android PackageManager и Intent).";

  return {
    mode: runtime.mode,
    executed: false,
    success: false,
    installed: null,
    requiresConfirmation: false,
    confirmationReason: "",
    message: `${runtimePrefix} ${command.webExplanation}`,
    packageHint: command.androidPackageHint,
  };
}

export function isNativeSpeechAvailableViaBridge(
  winOverride?: BridgeHostWindow
): BridgeSpeechAvailability | null {
  const host = getHostWindow(winOverride);
  if (
    !hasValidBridge(host) ||
    typeof host.MrxAndroidBridge.isSpeechRecognitionAvailable !== "function"
  ) {
    return null;
  }
  return safeParseJson<BridgeSpeechAvailability>(
    host.MrxAndroidBridge.isSpeechRecognitionAvailable()
  );
}

export function startNativeSpeechViaBridge(
  onEvent: (event: BridgeSpeechEvent) => void,
  winOverride?: BridgeHostWindow
): { started: boolean; errorCode?: string; message: string } {
  const host = getHostWindow(winOverride);
  if (
    !hasValidBridge(host) ||
    typeof host.MrxAndroidBridge.startSpeechRecognition !== "function"
  ) {
    return {
      started: false,
      errorCode: "not-supported",
      message: "Нативный Android SpeechRecognizer через MrxAndroidBridge недоступен.",
    };
  }

  host.__mrxNativeSpeechCallback = (ev: BridgeSpeechEvent) => {
    onEvent(ev);
  };

  const parsed = safeParseJson<{ started: boolean; errorCode?: string; message: string }>(
    host.MrxAndroidBridge.startSpeechRecognition()
  );
  if (!parsed) {
    return {
      started: false,
      errorCode: "unknown",
      message: "Не удалось прочитать ответ от Android SpeechRecognizer.",
    };
  }
  return parsed;
}

export function stopNativeSpeechViaBridge(
  winOverride?: BridgeHostWindow,
  clearCallback = true
): void {
  const host = getHostWindow(winOverride);
  if (!hasValidBridge(host)) {
    return;
  }
  const b = host.MrxAndroidBridge;
  if (clearCallback) {
    host.__mrxNativeSpeechCallback = undefined;
  }
  try {
    if (clearCallback && typeof b.cancelSpeechRecognition === "function") {
      b.cancelSpeechRecognition();
    } else if (typeof b.stopSpeechRecognition === "function") {
      b.stopSpeechRecognition();
    }
  } catch {
    // ignore
  }
}

export function hasNativeRadarBridge(winOverride?: BridgeHostWindow): boolean {
  const host = getHostWindow(winOverride);
  if (!hasValidBridge(host)) return false;
  const b = host.MrxAndroidBridge;
  return (
    typeof b.getLocalNetworkSnapshotJson === "function" ||
    typeof b.startNetworkScan === "function"
  );
}

export function startNativeRadarScanViaBridge(
  winOverride?: BridgeHostWindow
): { started: boolean; message?: string } {
  const host = getHostWindow(winOverride);
  if (!hasValidBridge(host) || typeof host.MrxAndroidBridge.startNetworkScan !== "function") {
    return { started: false };
  }
  try {
    const parsed = safeParseJson<{ started?: boolean; success?: boolean; message?: string }>(
      host.MrxAndroidBridge.startNetworkScan()
    );
    if (!parsed) return { started: true };
    return {
      started: Boolean(parsed.started ?? parsed.success ?? true),
      message: parsed.message,
    };
  } catch {
    return { started: false };
  }
}

export function stopNativeRadarScanViaBridge(winOverride?: BridgeHostWindow): void {
  const host = getHostWindow(winOverride);
  if (!hasValidBridge(host) || typeof host.MrxAndroidBridge.stopNetworkScan !== "function") {
    return;
  }
  try {
    host.MrxAndroidBridge.stopNetworkScan();
  } catch {
    // ignore
  }
}

export function getNativeNetworkSnapshotViaBridge(
  winOverride?: BridgeHostWindow
): BridgeNetworkSnapshot | null {
  const host = getHostWindow(winOverride);
  if (
    !hasValidBridge(host) ||
    typeof host.MrxAndroidBridge.getLocalNetworkSnapshotJson !== "function"
  ) {
    return null;
  }
  return safeParseJson<BridgeNetworkSnapshot>(
    host.MrxAndroidBridge.getLocalNetworkSnapshotJson()
  );
}


