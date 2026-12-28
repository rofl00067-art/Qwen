import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ShieldAlert,
  Smartphone,
} from "lucide-react";
import { ANDROID_BLUEPRINT_FILES } from "../data/presets";
import { downloadTextFile } from "../utils/storage";
import {
  VOICE_CONTROL_EXAMPLES,
  parseRussianVoiceCommand,
} from "../utils/voiceCommands";
import type { ParsedWebVoiceCommand } from "../utils/voiceCommands";
import {
  checkCommandViaBridge,
  detectAppRuntime,
  getInstalledAppsViaBridge,
  launchPackageViaBridge,
  resolveCommandExecution,
} from "../utils/androidBridge";
import type { BridgeCheckResult, CommandResolution } from "../utils/androidBridge";

export function AndroidView() {
  const runtime = useMemo(() => detectAppRuntime(), []);
  const bridgeApps = useMemo(
    () => (runtime.mode === "android-bridge" ? getInstalledAppsViaBridge() : []),
    [runtime.mode]
  );

  const [selectedIdx, setSelectedIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [cmdInput, setCmdInput] = useState("");
  const [parsedResult, setParsedResult] = useState<ParsedWebVoiceCommand | null>(null);
  const [checkResult, setCheckResult] = useState<BridgeCheckResult | null>(null);
  const [resolution, setResolution] = useState<CommandResolution | null>(null);
  const [notMatched, setNotMatched] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    cmd: ParsedWebVoiceCommand;
    rawText: string;
  } | null>(null);
  const [appSearch, setAppSearch] = useState("");

  const currentFile = ANDROID_BLUEPRINT_FILES[selectedIdx];
  const filteredApps = bridgeApps.filter((a) => {
    const q = appSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      a.label.toLowerCase().includes(q) || a.packageName.toLowerCase().includes(q)
    );
  });

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  const handleDownloadAll = () => {
    const bundle = ANDROID_BLUEPRINT_FILES.map(
      (f) => `// ===== FILE: ${f.path} =====\n${f.content}`
    ).join("\n\n");
    downloadTextFile("mrx-ultra-x-android-kotlin-bundle.txt", bundle);
  };

  const handleTestCommand = (raw: string, runNow = false) => {
    setCmdInput(raw);
    const parsed = parseRussianVoiceCommand(raw);
    if (!parsed) {
      setParsedResult(null);
      setCheckResult(null);
      setResolution(null);
      setNotMatched(true);
      return;
    }

    setNotMatched(false);
    setParsedResult(parsed);

    const bridgeCheck =
      runtime.mode === "android-bridge" ? checkCommandViaBridge(raw) : null;
    setCheckResult(bridgeCheck);

    if (runNow) {
      if (parsed.requiresConfirmation) {
        setPendingConfirm({ cmd: parsed, rawText: raw });
        setResolution(null);
        return;
      }
      const res = resolveCommandExecution(parsed, raw, { userConfirmed: false });
      setResolution(res);
    } else {
      const preview = resolveCommandExecution(parsed, raw, {
        userConfirmed: false,
      });
      setResolution(preview.requiresConfirmation ? null : preview);
      if (parsed.requiresConfirmation) {
        setPendingConfirm({ cmd: parsed, rawText: raw });
      }
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Platform Banner */}
        <div className="rounded-2xl overflow-hidden border border-white/10 bg-[#0b0b0f] grid md:grid-cols-2 items-stretch">
          <div className="relative min-h-[200px] bg-gradient-to-br from-rose-950/40 via-obsidian-900 to-black">
            <img
              src="/src/assets/images/mrx_android_showcase_1798392476038.jpg"
              alt="Концепт Android-устройства с ядром MRX ULTRA X"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
          </div>
          <div className="p-6 flex flex-col justify-center space-y-3">
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <Smartphone className="w-4 h-4 text-rose-400" />
              <span>ULTRON Voice Control · PackageManager · Intent · без root</span>
            </div>
            <h1 className="font-display text-2xl font-bold text-white tracking-tight">
              Android-клиент и управление приложениями
            </h1>
            <p className="text-sm text-zinc-300 leading-relaxed">
              В облачной среде нет <span className="font-mono text-white">java</span>,{" "}
              <span className="font-mono text-white">Android SDK</span>,{" "}
              <span className="font-mono text-white">Gradle</span> и{" "}
              <span className="font-mono text-white">adb</span>, поэтому APK собирается локально из{" "}
              <span className="font-mono text-rose-300">/android-app</span>. Для связи веб-интерфейса с нативным запуском добавлен мост{" "}
              <span className="font-mono text-white">MrxAndroidBridge.kt</span> и проверка установки пакетов в{" "}
              <span className="font-mono text-white">AppLauncherManager.kt</span>.
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={handleDownloadAll}
                className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-sm font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Скачать модули Kotlin</span>
              </button>
            </div>
          </div>
        </div>

        {/* Runtime Detection Status + Live Command Tester / Launcher */}
        <div
          className={`rounded-xl border p-5 space-y-4 ${
            runtime.mode === "android-bridge"
              ? "border-emerald-500/35 bg-emerald-500/[0.06]"
              : "border-amber-500/30 bg-amber-500/[0.06]"
          }`}
        >
          <div className="flex items-start gap-3">
            {runtime.mode === "android-bridge" ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-semibold text-white">
                  {runtime.label}
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                {runtime.description}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={cmdInput}
              onChange={(e) => setCmdInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  handleTestCommand(cmdInput, runtime.mode === "android-bridge");
                }
              }}
              placeholder="Например: Открой YouTube, Открой Telegram, Открой камеру..."
              className="flex-1 bg-[#08080b] border border-white/12 rounded-lg px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-rose-500"
            />
            <button
              type="button"
              onClick={() =>
                handleTestCommand(cmdInput, runtime.mode === "android-bridge")
              }
              className="px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-sm font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              {runtime.mode === "android-bridge" ? "Проверить и открыть" : "Распознать"}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {VOICE_CONTROL_EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() =>
                  handleTestCommand(example, runtime.mode === "android-bridge")
                }
                className="px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-xs text-zinc-300 transition-colors cursor-pointer"
              >
                {example}
              </button>
            ))}
          </div>

          {parsedResult && (
            <div className="rounded-lg border border-white/10 bg-[#0b0b0f] p-3.5 space-y-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-zinc-200 font-medium">
                <span>Команда: {parsedResult.label}</span>
                <span className="text-zinc-500">·</span>
                <span className="font-mono text-rose-300">
                  {checkResult?.packageName || parsedResult.androidPackageHint}
                </span>
                {parsedResult.requiresConfirmation && (
                  <>
                    <span className="text-zinc-500">·</span>
                    <span className="text-amber-300 flex items-center gap-1">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Требуется подтверждение
                    </span>
                  </>
                )}
              </div>

              {checkResult && (
                <div
                  className={
                    checkResult.installed && checkResult.canLaunch
                      ? "text-emerald-300"
                      : "text-rose-300"
                  }
                >
                  Проверка PackageManager: {checkResult.message}
                </div>
              )}

              {runtime.mode !== "android-bridge" && (
                <div className="text-zinc-400">
                  Проверка установки на устройстве недоступна в веб-среде — запуск не имитируется.
                </div>
              )}

              {resolution && (
                <p
                  className={
                    resolution.success
                      ? "text-emerald-300 leading-relaxed"
                      : "text-zinc-300 leading-relaxed"
                  }
                >
                  {resolution.message}
                </p>
              )}
            </div>
          )}

          {notMatched && (
            <div className="text-xs text-zinc-400">
              Команда не распознана как системное действие — в приложении MRX такой запрос отправляется в подключённый AI API.
            </div>
          )}

          {runtime.mode === "android-bridge" && bridgeApps.length > 0 && (
            <div className="pt-2 space-y-2 border-t border-white/10">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-200">
                  Установленные приложения ({bridgeApps.length})
                </span>
                <input
                  type="text"
                  value={appSearch}
                  onChange={(e) => setAppSearch(e.target.value)}
                  placeholder="Поиск по названию или пакету..."
                  className="sm:w-64 bg-[#08080b] border border-white/12 rounded-lg px-3 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-rose-500"
                />
              </div>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-56 overflow-y-auto pr-1">
                {filteredApps.map((app) => (
                  <button
                    key={app.packageName}
                    type="button"
                    onClick={() => {
                      const res = launchPackageViaBridge(app.packageName, app.label);
                      if (res) {
                        setResolution({
                          mode: "android-bridge",
                          executed: true,
                          success: res.success,
                          installed: res.installed,
                          requiresConfirmation: false,
                          confirmationReason: "",
                          message: res.spokenFeedback,
                          packageHint: app.packageName,
                        });
                      }
                    }}
                    className="text-left p-2.5 rounded-lg border border-white/8 bg-[#0b0b0f] hover:border-rose-500/50 transition-colors cursor-pointer"
                  >
                    <div className="text-xs font-medium text-zinc-100 truncate">
                      {app.label}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500 truncate">
                      {app.packageName}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* File selector + code viewer */}
        <div className="grid lg:grid-cols-[260px_1fr] gap-4 items-start">
          <div className="space-y-1.5">
            {ANDROID_BLUEPRINT_FILES.map((file, idx) => (
              <button
                key={file.path}
                type="button"
                onClick={() => setSelectedIdx(idx)}
                className={`w-full text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                  idx === selectedIdx
                    ? "border-rose-500/60 bg-rose-500/10 text-white"
                    : "border-white/8 bg-[#0e0e13] text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]"
                }`}
              >
                <div className="text-sm font-mono truncate">{file.title}</div>
                <div className="text-xs text-zinc-500 mt-1 line-clamp-2">
                  {file.description}
                </div>
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0b0b0f] overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/8">
              <div className="min-w-0">
                <div className="text-xs font-mono text-zinc-300 truncate">
                  {currentFile.path}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs text-white transition-colors cursor-pointer"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copied ? "Скопировано" : "Копировать"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => downloadTextFile(currentFile.title, currentFile.content)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs text-white transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Скачать</span>
                </button>
              </div>
            </div>
            <pre className="p-4 text-xs leading-relaxed font-mono text-zinc-200 overflow-x-auto max-h-[520px]">
              <code>{currentFile.content}</code>
            </pre>
          </div>
        </div>

        {/* Local APK build steps */}
        <div className="rounded-xl border border-white/8 bg-[#0e0e13] p-5 space-y-2">
          <h2 className="font-display text-base font-semibold text-white">
            Локальная сборка APK в Android Studio
          </h2>
          <ol className="list-decimal pl-5 space-y-1.5 text-sm text-zinc-300">
            <li>
              Откройте папку <span className="font-mono text-zinc-100">android-app</span> в Android Studio (Compose, API 26+, пакет{" "}
              <span className="font-mono text-zinc-100">com.mrx.ultrax</span>).
            </li>
            <li>
              Проверьте <span className="font-mono text-zinc-100">MRX_BACKEND_URL</span> в{" "}
              <span className="font-mono text-zinc-100">app/build.gradle.kts</span>.
            </li>
            <li>
              Разрешения <span className="font-mono text-zinc-100">INTERNET</span>,{" "}
              <span className="font-mono text-zinc-100">RECORD_AUDIO</span> и явные{" "}
              <span className="font-mono text-zinc-100">&lt;queries&gt;</span> для YouTube, Telegram, WhatsApp, Chrome, камеры и настроек прописаны в{" "}
              <span className="font-mono text-zinc-100">AndroidManifest.xml</span> без root и без{" "}
              <span className="font-mono text-zinc-100">QUERY_ALL_PACKAGES</span>.
            </li>
            <li>
              Для гибридного WebView-режима вызовите{" "}
              <span className="font-mono text-rose-300">MrxAndroidBridge.attachToWebView(webView, this, host)</span> — тогда команды и проверка пакетов заработают напрямую из веб-интерфейса.
            </li>
            <li>
              Запустите <span className="font-mono text-rose-300">./gradlew assembleDebug</span> — APK появится в{" "}
              <span className="font-mono text-zinc-100">app/build/outputs/apk/debug/app-debug.apk</span>.
            </li>
          </ol>
        </div>
      </div>

      {/* Confirmation dialog for sensitive commands */}
      {pendingConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-xl border border-amber-500/35 bg-[#0e0e13] p-6 space-y-4">
            <h3 className="font-display text-lg font-semibold text-white">
              Подтверждение действия
            </h3>
            <p className="text-sm text-zinc-200">{pendingConfirm.cmd.label}</p>
            <p className="text-xs text-amber-200/90 leading-relaxed">
              {pendingConfirm.cmd.confirmationReason}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setPendingConfirm(null);
                  setResolution({
                    mode: runtime.mode,
                    executed: false,
                    success: false,
                    installed: null,
                    requiresConfirmation: false,
                    confirmationReason: "",
                    message: "Действие отменено пользователем.",
                    packageHint: pendingConfirm.cmd.androidPackageHint,
                  });
                }}
                className="px-4 py-2 rounded-lg text-sm text-zinc-300 hover:bg-white/8 transition-colors cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => {
                  const { cmd, rawText } = pendingConfirm;
                  setPendingConfirm(null);
                  const res = resolveCommandExecution(cmd, rawText, {
                    userConfirmed: true,
                  });
                  setResolution(res);
                }}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-sm font-medium text-white transition-colors cursor-pointer"
              >
                Подтвердить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
