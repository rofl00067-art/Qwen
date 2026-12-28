import { useEffect, useState } from "react";
import { AlertTriangle, Mic, ShieldCheck, Volume2, X } from "lucide-react";
import type { VoiceSettings } from "../types";
import { PERSONA_PRESETS } from "../data/presets";
import { getRussianVoices, isSpeechRecognitionSupported, isSpeechSynthesisSupported, speakUltron } from "../utils/voice";
import { CHROME_MIC_INSTRUCTIONS_RU, MIC_STATE_LABELS_RU } from "../utils/micPermission";
import type { MicPermissionState } from "../utils/micPermission";

interface VoicePanelProps {
  open: boolean;
  onClose: () => void;
  voiceSettings: VoiceSettings;
  onVoiceChange: (next: VoiceSettings) => void;
  presetId: string;
  customPersonaPrompt: string;
  onPersonaChange: (presetId: string, customPrompt: string) => void;
  micPermissionState: MicPermissionState;
  micPermissionMessage: string;
  micSecureContext: boolean;
  isTestingMic: boolean;
  onTestMicrophone: () => void;
}

export function VoicePanel({
  open,
  onClose,
  voiceSettings,
  onVoiceChange,
  presetId,
  customPersonaPrompt,
  onPersonaChange,
  micPermissionState,
  micPermissionMessage,
  micSecureContext,
  isTestingMic,
  onTestMicrophone,
}: VoicePanelProps) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  useEffect(() => {
    if (!isSpeechSynthesisSupported()) return;
    const sync = () => setVoices(getRussianVoices());
    sync();
    window.speechSynthesis.addEventListener("voiceschanged", sync);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", sync);
  }, []);

  if (!open) return null;

  const recSupported = isSpeechRecognitionSupported();
  const ttsSupported = isSpeechSynthesisSupported();

  const handleTestVoice = () => {
    speakUltron(
      "Системы MRX ULTRA X активны. Голосовой канал настроен и готов к работе.",
      voiceSettings,
      {}
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm">
      <div
        className="w-full max-w-md bg-[#0b0b0f] border-l border-white/10 h-full overflow-y-auto p-6 flex flex-col gap-6"
        role="dialog"
        aria-label="Настройки голоса и личности"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">Голос и личность</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              {recSupported ? "Распознавание ru-RU доступно" : "Микрофон не поддерживается браузером"}
              {" · "}
              {ttsSupported ? "Синтез речи активен" : "TTS недоступен"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть панель"
            className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Microphone Permissions & Diagnostic */}
        <section className="space-y-3 border-b border-white/8 pb-6">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-200">Микрофон и разрешения</h3>
            <span
              className={`font-mono text-[10px] tracking-wider px-2 py-0.5 rounded border ${
                micPermissionState === "granted"
                  ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-300"
                  : micPermissionState === "denied" || micPermissionState === "insecure"
                  ? "border-amber-500/45 bg-amber-500/12 text-amber-200"
                  : "border-white/15 bg-white/[0.04] text-zinc-300"
              }`}
            >
              {MIC_STATE_LABELS_RU[micPermissionState]}
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs text-zinc-400">
            {micSecureContext ? (
              <>
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Защищённый контекст (HTTPS / localhost) активен</span>
              </>
            ) : (
              <>
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="text-amber-200">
                  Небезопасное соединение: для микрофона нужен HTTPS или localhost
                </span>
              </>
            )}
          </div>

          {micPermissionMessage && (
            <p
              className={`text-xs leading-relaxed ${
                micPermissionState === "granted"
                  ? "text-emerald-300/90"
                  : micPermissionState === "denied" || micPermissionState === "insecure"
                  ? "text-amber-200/95"
                  : "text-zinc-400"
              }`}
            >
              {micPermissionMessage}
            </p>
          )}

          {(micPermissionState === "denied" || !micSecureContext) && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-100/95">
              {!micSecureContext
                ? "Откройте MRX ULTRA X по адресу https://... или http://localhost — браузер блокирует доступ к микрофону на обычном HTTP."
                : CHROME_MIC_INSTRUCTIONS_RU}
            </div>
          )}

          <button
            type="button"
            onClick={onTestMicrophone}
            disabled={isTestingMic}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border border-rose-500/40 bg-rose-500/12 hover:bg-rose-500/20 text-xs font-semibold tracking-wider text-rose-100 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Mic className="w-4 h-4 text-rose-400" />
            <span>{isTestingMic ? "ПРОВЕРЯЮ МИКРОФОН..." : "ПРОВЕРИТЬ МИКРОФОН"}</span>
          </button>
          <p className="text-[11px] text-zinc-500 leading-relaxed">
            После проверки тестовый аудиопоток сразу освобождается, чтобы не блокировать распознавание речи.
          </p>
        </section>

        {/* Voice Toggles */}
        <section className="space-y-3 border-b border-white/8 pb-6">
          <h3 className="text-sm font-semibold text-zinc-200">Режим диалога</h3>
          <label className="flex items-center justify-between gap-4 py-1.5 cursor-pointer">
            <div>
              <div className="text-sm text-zinc-100">Озвучивать ответы</div>
              <div className="text-xs text-zinc-500">Автоматически произносить ответы MRX вслух</div>
            </div>
            <input
              type="checkbox"
              checked={voiceSettings.autoSpeak}
              onChange={(e) => onVoiceChange({ ...voiceSettings, autoSpeak: e.target.checked })}
              className="w-4 h-4 accent-rose-600"
            />
          </label>
          <label className="flex items-center justify-between gap-4 py-1.5 cursor-pointer">
            <div>
              <div className="text-sm text-zinc-100">Непрерывный диалог</div>
              <div className="text-xs text-zinc-500">Снова включать микрофон после завершения речи</div>
            </div>
            <input
              type="checkbox"
              checked={voiceSettings.continuousDialog}
              onChange={(e) =>
                onVoiceChange({ ...voiceSettings, continuousDialog: e.target.checked })
              }
              className="w-4 h-4 accent-rose-600"
            />
          </label>
          <label className="flex items-center justify-between gap-4 py-1.5 cursor-pointer">
            <div>
              <div className="text-sm text-zinc-100">Низкий тембр Альтрона</div>
              <div className="text-xs text-zinc-500">Глубокий мужской регистр и короткий звуковой импульс</div>
            </div>
            <input
              type="checkbox"
              checked={voiceSettings.roboticTone}
              onChange={(e) =>
                onVoiceChange({
                  ...voiceSettings,
                  roboticTone: e.target.checked,
                  pitch: e.target.checked ? Math.min(voiceSettings.pitch, 0.58) : 1.0,
                })
              }
              className="w-4 h-4 accent-rose-600"
            />
          </label>
          <label className="flex items-center justify-between gap-4 py-1.5 cursor-pointer">
            <div>
              <div className="text-sm text-zinc-100">Выразительная интонация</div>
              <div className="text-xs text-zinc-500">Локальная модуляция тона на вопросах, паузах и выводах</div>
            </div>
            <input
              type="checkbox"
              checked={voiceSettings.expressiveIntonation}
              onChange={(e) =>
                onVoiceChange({ ...voiceSettings, expressiveIntonation: e.target.checked })
              }
              className="w-4 h-4 accent-rose-600"
            />
          </label>
        </section>

        {/* ULTRON Voice Profiles */}
        <section className="space-y-3 border-b border-white/8 pb-6">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-200">Профиль голоса ULTRON</h3>
            <span className="text-[11px] font-mono text-zinc-400">
              {voiceSettings.sttEngine !== "gemini" && voiceSettings.ttsEngine === "browser"
                ? "0 API на голос"
                : "Облако включено"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[
              { id: "ultron_classic" as const, name: "ULTRON", desc: "Низкий спокойный", rate: 0.89, pitch: 0.56, robo: true },
              { id: "ultron_commander" as const, name: "Командир", desc: "Грубый властный", rate: 0.94, pitch: 0.48, robo: true },
              { id: "ultron_tactical" as const, name: "Тактик", desc: "Быстрый ровный", rate: 1.06, pitch: 0.68, robo: true },
              { id: "natural" as const, name: "Естественный", desc: "Без занижения", rate: 0.98, pitch: 1.0, robo: false },
            ].map((prof) => {
              const active = voiceSettings.voiceProfile === prof.id;
              return (
                <button
                  key={prof.id}
                  type="button"
                  onClick={() =>
                    onVoiceChange({
                      ...voiceSettings,
                      voiceProfile: prof.id,
                      rate: prof.rate,
                      pitch: prof.pitch,
                      roboticTone: prof.robo,
                    })
                  }
                  className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? "border-rose-500/70 bg-rose-500/12"
                      : "border-white/8 bg-white/[0.02] hover:bg-white/[0.06]"
                  }`}
                >
                  <div className="text-xs font-semibold text-white">{prof.name}</div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">{prof.desc}</div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Engine Selection */}
        <section className="space-y-3 border-b border-white/8 pb-6">
          <h3 className="text-sm font-semibold text-zinc-200">Движки распознавания и синтеза</h3>
          <div>
            <label className="block text-xs text-zinc-300 mb-1.5" htmlFor="mrx-stt-engine">
              Распознавание речи (ввод)
            </label>
            <select
              id="mrx-stt-engine"
              value={voiceSettings.sttEngine}
              onChange={(e) =>
                onVoiceChange({
                  ...voiceSettings,
                  sttEngine: e.target.value as VoiceSettings["sttEngine"],
                })
              }
              className="w-full bg-[#131319] border border-white/12 rounded-lg px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-rose-500"
            >
              <option value="webspeech">Локально: Web Speech / Android SpeechRecognizer (ru-RU, 0 API)</option>
              <option value="auto">Авто (локально): Android SpeechRecognizer → Web Speech API (0 API)</option>
              <option value="gemini">Вручную: Gemini 3.5 Transcribe (отправляет аудио в API)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-zinc-300 mb-1.5" htmlFor="mrx-tts-engine">
              Синтез речи (вывод)
            </label>
            <select
              id="mrx-tts-engine"
              value={voiceSettings.ttsEngine}
              onChange={(e) =>
                onVoiceChange({
                  ...voiceSettings,
                  ttsEngine: e.target.value as VoiceSettings["ttsEngine"],
                })
              }
              className="w-full bg-[#131319] border border-white/12 rounded-lg px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-rose-500"
            >
              <option value="browser">Локальный TTS устройства (0 API-запросов, по умолчанию)</option>
              <option value="gemini">Облако: Gemini Neural TTS Charon (тратит квоту Gemini)</option>
            </select>
          </div>
          <p className="text-[11px] text-zinc-500 leading-relaxed">
            Аудио не отправляется в Gemini, Groq или OpenRouter по умолчанию. Текстовые ответы ИИ по-прежнему используют бесплатные лимиты выбранного провайдера с авторезервом.
          </p>
        </section>

        {/* Speed & Pitch */}
        <section className="space-y-4 border-b border-white/8 pb-6">
          <h3 className="text-sm font-semibold text-zinc-200">Параметры синтеза</h3>

          <div>
            <div className="flex items-center justify-between text-xs text-zinc-300 mb-2">
              <span>Скорость речи</span>
              <span className="font-mono tabular-nums text-zinc-100">
                {voiceSettings.rate.toFixed(2)}×
              </span>
            </div>
            <input
              type="range"
              min="0.65"
              max="1.4"
              step="0.01"
              value={voiceSettings.rate}
              onChange={(e) =>
                onVoiceChange({ ...voiceSettings, rate: Number(e.target.value) })
              }
              className="w-full accent-rose-600"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-xs text-zinc-300 mb-2">
              <span>Высота (тон) голоса</span>
              <span className="font-mono tabular-nums text-zinc-100">
                {voiceSettings.pitch.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              min="0.4"
              max="1.25"
              step="0.01"
              value={voiceSettings.pitch}
              onChange={(e) =>
                onVoiceChange({ ...voiceSettings, pitch: Number(e.target.value) })
              }
              className="w-full accent-rose-600"
            />
          </div>

          {voices.length > 0 && (
            <div>
              <label className="block text-xs text-zinc-300 mb-1.5" htmlFor="mrx-voice-select">
                Голос устройства (бесплатный локальный TTS)
              </label>
              <select
                id="mrx-voice-select"
                value={voiceSettings.voiceURI}
                onChange={(e) => onVoiceChange({ ...voiceSettings, voiceURI: e.target.value })}
                className="w-full bg-[#131319] border border-white/12 rounded-lg px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-rose-500"
              >
                <option value="">Автовыбор русского голоса</option>
                {voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={handleTestVoice}
            disabled={!ttsSupported && voiceSettings.ttsEngine !== "gemini"}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-white/8 hover:bg-white/14 text-sm font-medium text-white transition-colors disabled:opacity-40 cursor-pointer"
          >
            <Volume2 className="w-4 h-4 text-rose-400" />
            <span>Проверить голос</span>
          </button>
        </section>

        {/* Persona Selection */}
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-zinc-200">Личность ассистента</h3>
          <div className="grid grid-cols-1 gap-2">
            {PERSONA_PRESETS.map((preset) => {
              const active = preset.id === presetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onPersonaChange(preset.id, customPersonaPrompt)}
                  className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? "border-rose-500/70 bg-rose-500/10"
                      : "border-white/8 bg-white/[0.02] hover:bg-white/[0.05]"
                  }`}
                >
                  <div className="text-sm font-medium text-white">{preset.name}</div>
                  <div className="text-xs text-zinc-400 mt-0.5">{preset.description}</div>
                </button>
              );
            })}
          </div>

          <div className="pt-2">
            <label className="block text-xs text-zinc-300 mb-1.5" htmlFor="mrx-custom-persona">
              Дополнительные инструкции (необязательно)
            </label>
            <textarea
              id="mrx-custom-persona"
              rows={3}
              value={customPersonaPrompt}
              onChange={(e) => onPersonaChange(presetId, e.target.value)}
              placeholder="Например: Всегда предлагай сначала бесплатные инструменты и пиши комментарии в коде на русском."
              className="w-full bg-[#131319] border border-white/12 rounded-lg px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-rose-500 resize-none"
            />
          </div>
        </section>
      </div>
    </div>
  );
}
