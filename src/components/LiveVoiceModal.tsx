import { Mic, MicOff, Pause, Play, Radio, RotateCcw, Square, X } from "lucide-react";
import type { CoreState, VoiceLoopState } from "../types";
import { VOICE_LOOP_LABELS_RU } from "../utils/autoDialogGuard";
import { WAKE_PHASE_LABELS_RU } from "../utils/wakeWord";
import type { WakeLogEntry, WakePhase } from "../utils/wakeWord";
import { CHROME_MIC_INSTRUCTIONS_RU } from "../utils/micPermission";
import type { MicPermissionState } from "../utils/micPermission";
import { ReactorCore } from "./ReactorCore";

interface LiveVoiceModalProps {
  open: boolean;
  onClose: () => void;
  coreState: CoreState;
  loopState: VoiceLoopState;
  micLevel: number;
  readMicTimeDomain?: (outSamples: number[]) => { available: boolean; rms: number };
  isListening: boolean;
  isTranscribing: boolean;
  isStreaming: boolean;
  isSpeaking: boolean;
  isPaused: boolean;
  continuousDialog: boolean;
  onToggleContinuous: () => void;
  wakeWordEnabled: boolean;
  wakePhase: WakePhase;
  wakeActivationCount: number;
  wakeLog: WakeLogEntry[];
  onToggleWakeWord: () => void;
  activeSttLabel: string;
  transcriptText: string;
  assistantText: string;
  errorText: string;
  onToggleMic: () => void;
  onPauseResume: () => void;
  onStop: () => void;
  onStopListening?: () => void;
  alwaysListeningActive?: boolean;
  onRepeat: () => void;
  canRepeat: boolean;
  micPermissionState: MicPermissionState;
  micSecureContext: boolean;
  isTestingMic: boolean;
  onTestMicrophone: () => void;
}

const STATE_ACCENT: Record<VoiceLoopState, string> = {
  IDLE: "text-zinc-400 border-white/15 bg-white/[0.04]",
  LISTENING: "text-rose-300 border-rose-500/50 bg-rose-500/15",
  PROCESSING: "text-amber-200 border-amber-500/40 bg-amber-500/12",
  SPEAKING: "text-rose-200 border-rose-400/55 bg-rose-500/20",
  PAUSED: "text-zinc-200 border-white/25 bg-white/[0.08]",
  ERROR: "text-red-300 border-red-500/50 bg-red-500/15",
};

export function LiveVoiceModal({
  open,
  onClose,
  coreState,
  loopState,
  micLevel,
  readMicTimeDomain,
  isListening,
  isTranscribing,
  isStreaming,
  isSpeaking,
  isPaused,
  continuousDialog,
  onToggleContinuous,
  wakeWordEnabled,
  wakePhase,
  wakeActivationCount,
  wakeLog,
  onToggleWakeWord,
  activeSttLabel,
  transcriptText,
  assistantText,
  errorText,
  onToggleMic,
  onPauseResume,
  onStop,
  onStopListening,
  alwaysListeningActive = false,
  onRepeat,
  canRepeat,
  micPermissionState,
  micSecureContext,
  isTestingMic,
  onTestMicrophone,
}: LiveVoiceModalProps) {
  if (!open) return null;

  const statusHeading = wakeWordEnabled
    ? WAKE_PHASE_LABELS_RU[wakePhase]
    : VOICE_LOOP_LABELS_RU[loopState];
  const badgeText = wakeWordEnabled ? wakePhase : loopState;
  const isActiveLoop =
    isListening || isSpeaking || isStreaming || isTranscribing || isPaused || wakeWordEnabled;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#050507]/98 backdrop-blur-xl flex flex-col items-center justify-between p-5 sm:p-8"
      role="dialog"
      aria-label="Живой голосовой режим MRX ULTRA X"
    >
      {/* Top bar */}
      <div className="w-full max-w-4xl flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="font-display text-sm sm:text-base font-bold tracking-wider text-white">
              MRX <span className="text-rose-500">LIVE VOICE</span>
            </span>
            <span
              className={`font-mono text-[10px] tracking-widest px-2 py-0.5 rounded border ${STATE_ACCENT[loopState]}`}
            >
              {badgeText}
            </span>
            {wakeWordEnabled && (
              <span
                className="font-mono text-[10px] tabular-nums tracking-wider px-2 py-0.5 rounded border border-rose-500/40 bg-rose-500/12 text-rose-200"
                data-testid="wake-activation-count"
              >
                Активаций: {wakeActivationCount}
              </span>
            )}
          </div>
          <div className="text-xs text-zinc-500 truncate mt-0.5">
            {activeSttLabel} · {wakeWordEnabled ? "Wake Word «МРХ» / «MRX»" : "автоотправка по тишине (~1.4 с)"} · 0 API на голос
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onToggleWakeWord}
            className={`hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              wakeWordEnabled
                ? "border-rose-500/60 bg-rose-500/20 text-rose-200"
                : "border-white/12 bg-white/[0.04] text-zinc-300 hover:bg-white/[0.08]"
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>Wake Word: {wakeWordEnabled ? "ON" : "OFF"}</span>
          </button>
          <label className="hidden md:flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={continuousDialog}
              onChange={onToggleContinuous}
              className="w-4 h-4 accent-rose-600"
            />
            <span>Непрерывный</span>
          </label>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть голосовой режим"
            className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center bg-white/8 hover:bg-white/14 text-zinc-200 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Center Reactor & Live Transcript */}
      <div className="w-full max-w-2xl flex-1 flex flex-col items-center justify-center gap-6 py-4 overflow-y-auto">
        <ReactorCore
          state={isTranscribing ? "thinking" : isPaused ? "idle" : coreState}
          size="lg"
          audioLevel={micLevel}
          voiceLoopState={loopState}
          readMicTimeDomain={readMicTimeDomain}
          showAudioWave
          onClick={onToggleMic}
          ariaLabel={
            isSpeaking
              ? "Перебить ответ и начать слушать"
              : isListening
              ? "Завершить фразу и отправить"
              : "Начать голосовой диалог"
          }
        />

        <div className="text-center space-y-2 w-full">
          <h2 className="font-display text-xl sm:text-2xl font-semibold text-white">
            {statusHeading}
          </h2>
          <p className="text-[11px] text-zinc-500 max-w-xl mx-auto leading-relaxed">
            {wakeWordEnabled
              ? wakePhase === "WAITING_FOR_WAKE_WORD"
                ? "Произнесите «МРХ» (ответ: «Да, сэр?») или «MRX, стоп» / «MRX, пауза» / «MRX, выключи голосовой режим». В браузере ожидание работает только при открытой вкладке."
                : wakePhase === "ACTIVATED" || wakePhase === "SPEAKING"
                ? "Во время ответа микрофон заглушён от эхо. Нажмите на реактор, чтобы перебить."
                : wakePhase === "RESTARTING"
                ? "Восстанавливаю единственный слушатель ключевого слова «МРХ»..."
                : "Произнесите вопрос или команду — после паузы 1.4 с MRX сам отправит запрос и вернётся к ожиданию «МРХ»."
              : isSpeaking
              ? "Нажмите на реактор или микрофон, чтобы перебить ответ голосом"
              : isListening
              ? "Говорите свободно — после паузы 1.4 с фраза отправится автоматически"
              : isPaused
              ? "Нажмите «Продолжить», чтобы снова включить микрофон"
              : "Настоящий офлайн Wake Word (Vosk + Foreground Service) доступен в нативном Android APK (/android-app)."}
          </p>
          {transcriptText && (
            <p className="text-sm sm:text-base text-rose-200 max-w-xl mx-auto line-clamp-3 pt-1">
              Вы: «{transcriptText}»
            </p>
          )}
          {assistantText && (
            <p className="text-sm text-zinc-300 max-w-xl mx-auto line-clamp-4 leading-relaxed pt-1">
              {assistantText}
            </p>
          )}
          {errorText && (
            <div className="max-w-lg mx-auto text-xs text-amber-200 bg-amber-500/12 border border-amber-500/30 rounded-lg px-3.5 py-2">
              {errorText}
            </div>
          )}
          {(micPermissionState === "denied" || !micSecureContext) && (
            <div className="max-w-lg mx-auto text-left text-[11px] leading-relaxed text-amber-100/95 bg-amber-500/10 border border-amber-500/35 rounded-lg px-3.5 py-2.5">
              {!micSecureContext
                ? "Микрофон требует HTTPS или localhost. Откройте MRX по защищённому адресу."
                : CHROME_MIC_INSTRUCTIONS_RU}
            </div>
          )}
          {(wakeWordEnabled || wakeLog.length > 0) && (
            <div className="max-w-xl mx-auto mt-3 rounded-xl border border-white/10 bg-[#0b0b10]/90 p-3 text-left">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-zinc-400 pb-1.5 border-b border-white/8">
                <span>Журнал состояний Wake Word</span>
                <span className="text-rose-300 tabular-nums">Активаций: {wakeActivationCount}</span>
              </div>
              <div className="mt-1.5 max-h-24 overflow-y-auto space-y-1 font-mono text-[10px]">
                {wakeLog.length === 0 ? (
                  <div className="text-zinc-500">Ожидание первого перехода...</div>
                ) : (
                  wakeLog.slice(0, 10).map((entry) => {
                    const d = new Date(entry.timestamp);
                    const ts = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
                    return (
                      <div key={entry.id} className="flex items-center gap-2 text-zinc-300">
                        <span className="text-zinc-500 shrink-0">{ts}</span>
                        <span
                          className={
                            entry.phase === "ACTIVATED"
                              ? "text-rose-300 font-semibold shrink-0"
                              : entry.phase === "ERROR"
                              ? "text-red-300 shrink-0"
                              : entry.phase === "RESTARTING"
                              ? "text-amber-300 shrink-0"
                              : "text-zinc-200 shrink-0"
                          }
                        >
                          {entry.phase}
                        </span>
                        {entry.note && <span className="text-zinc-500 truncate">{entry.note}</span>}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Controls */}
      <div className="w-full max-w-lg flex flex-col items-center gap-3 pb-safe">
        <div className="flex sm:hidden items-center justify-center gap-2">
          <button
            type="button"
            onClick={onToggleWakeWord}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
              wakeWordEnabled
                ? "border-rose-500/60 bg-rose-500/20 text-rose-200"
                : "border-white/12 bg-white/[0.04] text-zinc-300"
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>Wake Word: {wakeWordEnabled ? "ON" : "OFF"}</span>
          </button>
          <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={continuousDialog}
              onChange={onToggleContinuous}
              className="w-4 h-4 accent-rose-600"
            />
            <span>Автоцикл</span>
          </label>
        </div>

        <div className="flex items-center justify-center gap-2.5 sm:gap-3 w-full">
          <button
            type="button"
            onClick={() => {
              if (!isSpeaking && !isStreaming && alwaysListeningActive && onStopListening) {
                onStopListening();
              } else {
                onStop();
              }
            }}
            disabled={!isActiveLoop}
            data-testid="live-voice-stop-btn"
            className={`flex items-center justify-center gap-1.5 px-3.5 py-3 rounded-xl border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-35 text-xs sm:text-sm font-medium ${
              !isSpeaking && !isStreaming && alwaysListeningActive
                ? "border-rose-500/50 bg-rose-600/20 hover:bg-rose-600/35 text-rose-100"
                : "border-transparent bg-white/8 hover:bg-white/14 text-white"
            }`}
          >
            <Square className="w-4 h-4 fill-current text-rose-400" />
            <span>
              {!isSpeaking && !isStreaming && alwaysListeningActive
                ? "STOP LISTENING"
                : "Стоп"}
            </span>
          </button>

          <button
            type="button"
            onClick={onPauseResume}
            disabled={!isActiveLoop && !isPaused}
            className="flex items-center justify-center gap-1.5 px-3.5 py-3 rounded-xl bg-white/8 hover:bg-white/14 disabled:opacity-35 text-xs sm:text-sm font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            {isPaused ? (
              <>
                <Play className="w-4 h-4 text-emerald-400" />
                <span>Продолжить</span>
              </>
            ) : (
              <>
                <Pause className="w-4 h-4 text-amber-300" />
                <span>Пауза</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleMic}
            disabled={isTranscribing}
            aria-label={isSpeaking ? "Перебить и слушать" : isListening ? "Остановить запись" : "Говорить"}
            className={`min-w-[66px] min-h-[66px] rounded-full flex items-center justify-center transition-all cursor-pointer disabled:opacity-50 ${
              isListening
                ? "bg-rose-600 hover:bg-rose-500 text-white shadow-[0_0_32px_rgba(225,29,72,0.65)] scale-105"
                : "bg-rose-600/90 hover:bg-rose-500 text-white shadow-[0_0_24px_rgba(225,29,72,0.35)]"
            }`}
          >
            {isListening ? <MicOff className="w-7 h-7" /> : <Mic className="w-7 h-7" />}
          </button>

          <button
            type="button"
            onClick={onRepeat}
            disabled={!canRepeat || isTranscribing}
            className="flex items-center justify-center gap-1.5 px-3.5 py-3 rounded-xl bg-white/8 hover:bg-white/14 disabled:opacity-35 text-xs sm:text-sm font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-4 h-4 text-zinc-200" />
            <span>Повтор</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onTestMicrophone}
          disabled={isTestingMic}
          className="flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/18 text-[11px] font-semibold tracking-wider text-rose-200 transition-colors cursor-pointer disabled:opacity-50"
        >
          <Mic className="w-3.5 h-3.5 text-rose-400" />
          <span>{isTestingMic ? "ПРОВЕРЯЮ МИКРОФОН..." : "ПРОВЕРИТЬ МИКРОФОН"}</span>
        </button>
      </div>
    </div>
  );
}
