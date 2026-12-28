import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  Eye,
  Flashlight,
  FlashlightOff,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { CoreState } from "../types";
import {
  captureVideoSnapshot,
  isTorchCapable,
  requestCameraStream,
  setCameraTorch,
  stopCameraStream,
  VISION_PROMPT_PRESETS,
} from "../utils/visionCamera";
import type { CameraFacingMode, CapturedSnapshot } from "../utils/visionCamera";
import { ReactorCore } from "./ReactorCore";

export interface VisionCameraModalProps {
  open: boolean;
  onClose: () => void;
  coreState: CoreState;
  facingMode: CameraFacingMode;
  onFacingModeChange: (next: CameraFacingMode) => void;
  flashEnabled: boolean;
  onFlashChange: (next: boolean) => void;
  captureSeq: number;
  pendingPrompt: string;
  onPendingPromptConsumed: () => void;
  onSnapshotReady?: (snapshot: CapturedSnapshot, prompt: string) => void;
  onAnalyzeSnapshot: (snapshot: CapturedSnapshot, prompt: string) => void;
  isAnalyzing: boolean;
  analysisResult: string;
  analysisProviderLabel: string;
  onRepeatAnswer: () => void;
  canRepeatAnswer: boolean;
  onStatusNotice?: (msg: string) => void;
  onCameraError?: (msg: string) => void;
  preferredProviderLabel: string;
}

export function VisionCameraModal({
  open,
  onClose,
  coreState,
  facingMode,
  onFacingModeChange,
  flashEnabled,
  onFlashChange,
  captureSeq,
  pendingPrompt,
  onPendingPromptConsumed,
  onSnapshotReady,
  onAnalyzeSnapshot,
  isAnalyzing,
  analysisResult,
  analysisProviderLabel,
  onRepeatAnswer,
  canRepeatAnswer,
  onStatusNotice,
  onCameraError,
  preferredProviderLabel,
}: VisionCameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastCaptureSeqRef = useRef<number>(captureSeq);
  const pendingPromptRef = useRef<string>(pendingPrompt);

  const [cameraActive, setCameraActive] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [cameraInstructions, setCameraInstructions] = useState("");
  const [flashNote, setFlashNote] = useState("");
  const [snapshot, setSnapshot] = useState<CapturedSnapshot | null>(null);
  const [question, setQuestion] = useState<string>(VISION_PROMPT_PRESETS.whatSee);
  const [consentChecked, setConsentChecked] = useState(false);
  const [shutterFlash, setShutterFlash] = useState(false);

  useEffect(() => {
    pendingPromptRef.current = pendingPrompt;
    if (pendingPrompt.trim()) {
      setQuestion(pendingPrompt.trim());
    }
  }, [pendingPrompt]);

  const releaseStream = useCallback(() => {
    if (streamRef.current) {
      stopCameraStream(streamRef.current);
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setTorchSupported(false);
  }, []);

  const startStream = useCallback(
    async (targetFacing: CameraFacingMode) => {
      releaseStream();
      setStartingCamera(true);
      setCameraError("");
      setCameraInstructions("");
      setFlashNote("");

      const res = await requestCameraStream(targetFacing);
      setStartingCamera(false);

      if (!res.stream) {
        setCameraError(res.error || "Не удалось получить доступ к камере.");
        setCameraInstructions(res.instructions || "");
        onCameraError?.(res.error || "Не удалось получить доступ к камере.");
        return;
      }

      if (videoRef.current) {
        const videoEl = videoRef.current;
        videoEl.srcObject = res.stream;
        try {
          await videoEl.play();
        } catch {
          // autoplay may need user click on strict browsers
        }
        // Wait briefly for first decoded frame so voice-triggered "Что ты видишь?" never gets 0x0
        if (videoEl.videoWidth < 2) {
          await new Promise<void>((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              videoEl.removeEventListener("loadeddata", finish);
              videoEl.removeEventListener("loadedmetadata", finish);
              resolve();
            };
            videoEl.addEventListener("loadeddata", finish, { once: true });
            videoEl.addEventListener("loadedmetadata", finish, { once: true });
            setTimeout(finish, 900);
          });
        }
      }

      streamRef.current = res.stream;
      setCameraActive(true);
      setTorchSupported(isTorchCapable(res.stream));

      // If voice command requested a snapshot immediately after opening camera
      if (pendingPromptRef.current.trim() && lastCaptureSeqRef.current !== captureSeq) {
        setTimeout(() => {
          const video = videoRef.current;
          if (!video || !streamRef.current) return;
          const snap = captureVideoSnapshot(video, {
            mirrorHorizontal: targetFacing === "user",
          });
          if (snap) {
            lastCaptureSeqRef.current = captureSeq;
            const q = pendingPromptRef.current.trim() || VISION_PROMPT_PRESETS.whatSee;
            setSnapshot(snap);
            setQuestion(q);
            setConsentChecked(false);
            setShutterFlash(true);
            setTimeout(() => setShutterFlash(false), 180);
            onPendingPromptConsumed();
            onSnapshotReady?.(snap, q);
          }
        }, 480);
      }
    },
    [captureSeq, onCameraError, onPendingPromptConsumed, onSnapshotReady, releaseStream]
  );

  // Start stream only when modal opens or facingMode changes; ALWAYS stop tracks on close/unmount
  useEffect(() => {
    if (!open) {
      releaseStream();
      setSnapshot(null);
      setCameraError("");
      setCameraInstructions("");
      setFlashNote("");
      setConsentChecked(false);
      return;
    }

    void startStream(facingMode);

    return () => {
      releaseStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, facingMode]);

  // Sync flash / torch when toggled by UI or voice command
  useEffect(() => {
    if (!open || !cameraActive || !streamRef.current) return;
    let cancelled = false;
    void (async () => {
      if (!torchSupported) {
        if (flashEnabled && !cancelled) {
          setFlashNote("Вспышка не поддерживается этой камерой или браузером.");
          onStatusNotice?.("Вспышка не поддерживается этой камерой или браузером.");
          onFlashChange(false);
        }
        return;
      }
      const res = await setCameraTorch(streamRef.current, flashEnabled);
      if (!cancelled) {
        setFlashNote(res.message);
        onStatusNotice?.(res.message);
        if (!res.ok && flashEnabled) {
          onFlashChange(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cameraActive, flashEnabled, onFlashChange, onStatusNotice, open, torchSupported]);

  const handleTakeSnapshot = useCallback(
    (promptOverride?: string) => {
      const video = videoRef.current;
      if (!video || !cameraActive) {
        setCameraError("Камера ещё не готова. Подождите секунду и повторите снимок.");
        return;
      }
      const snap = captureVideoSnapshot(video, {
        mirrorHorizontal: facingMode === "user",
      });
      if (!snap) {
        setCameraError("Не удалось захватить кадр с камеры.");
        return;
      }
      const effectivePrompt = (promptOverride || question || VISION_PROMPT_PRESETS.whatSee).trim();
      setSnapshot(snap);
      setQuestion(effectivePrompt);
      setConsentChecked(false);
      setShutterFlash(true);
      setTimeout(() => setShutterFlash(false), 180);
      onSnapshotReady?.(snap, effectivePrompt);
    },
    [cameraActive, facingMode, onSnapshotReady, question]
  );

  // Trigger capture when voice command increments captureSeq while camera is already active
  useEffect(() => {
    if (!open || !cameraActive) return;
    if (captureSeq === lastCaptureSeqRef.current) return;
    lastCaptureSeqRef.current = captureSeq;
    const q = pendingPromptRef.current.trim() || VISION_PROMPT_PRESETS.whatSee;
    handleTakeSnapshot(q);
    if (pendingPromptRef.current.trim()) {
      onPendingPromptConsumed();
    }
  }, [cameraActive, captureSeq, handleTakeSnapshot, onPendingPromptConsumed, open]);

  const handleCloseCamera = () => {
    releaseStream();
    setSnapshot(null);
    setConsentChecked(false);
    onClose();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-[#050507]/98 backdrop-blur-xl flex flex-col justify-between p-3.5 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-label="MRX ULTRA X — ULTRON Vision"
    >
      {/* Top HUD Bar */}
      <div className="w-full max-w-5xl mx-auto flex items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          <Eye className="w-5 h-5 text-rose-500 shrink-0" />
          <span className="font-display text-sm sm:text-base font-bold tracking-wider text-white">
            MRX <span className="text-rose-500">VISION</span>
          </span>

          <span
            data-testid="camera-active-indicator"
            className={`inline-flex items-center gap-1.5 font-mono text-[10px] tracking-widest px-2.5 py-0.5 rounded border ${
              cameraActive
                ? "border-rose-500/60 bg-rose-500/20 text-rose-200"
                : "border-white/15 bg-white/[0.04] text-zinc-400"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                cameraActive ? "bg-rose-400 animate-pulse" : "bg-zinc-500"
              }`}
            />
            {cameraActive ? "CAMERA ACTIVE" : startingCamera ? "CONNECTING..." : "CAMERA OFF"}
          </span>

          {isAnalyzing && (
            <span
              data-testid="vision-analysis-indicator"
              className="inline-flex items-center gap-1.5 font-mono text-[10px] tracking-widest px-2.5 py-0.5 rounded border border-amber-400/60 bg-amber-500/20 text-amber-200"
            >
              <Sparkles className="w-3 h-3 animate-pulse" />
              VISION ANALYSIS
            </span>
          )}

          <span className="hidden sm:inline font-mono text-[10px] tracking-wider text-zinc-400">
            {facingMode === "environment" ? "ОСНОВНАЯ (REAR)" : "ФРОНТАЛЬНАЯ (FRONT)"}
          </span>
        </div>

        <button
          type="button"
          onClick={handleCloseCamera}
          aria-label="CLOSE CAMERA"
          className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/12 hover:bg-rose-500/24 text-[11px] font-semibold tracking-wider text-rose-100 transition-colors cursor-pointer whitespace-nowrap"
        >
          <X className="w-4 h-4" />
          <span>CLOSE CAMERA</span>
        </button>
      </div>

      {/* Main Viewport + Reactor HUD */}
      <div className="w-full max-w-5xl mx-auto flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 py-4 min-h-0">
        {/* Camera Feed / Snapshot Frame */}
        <div className="lg:col-span-8 relative rounded-2xl overflow-hidden border border-rose-500/35 bg-[#09090d] min-h-[290px] sm:min-h-[380px] flex items-center justify-center">
          {/* Corner ULTRON scan brackets */}
          <div className="pointer-events-none absolute top-3 left-3 w-7 h-7 border-t-2 border-l-2 border-rose-500/80 z-20" />
          <div className="pointer-events-none absolute top-3 right-3 w-7 h-7 border-t-2 border-r-2 border-rose-500/80 z-20" />
          <div className="pointer-events-none absolute bottom-3 left-3 w-7 h-7 border-b-2 border-l-2 border-rose-500/80 z-20" />
          <div className="pointer-events-none absolute bottom-3 right-3 w-7 h-7 border-b-2 border-r-2 border-rose-500/80 z-20" />

          {/* Shutter flash feedback */}
          {shutterFlash && (
            <div className="pointer-events-none absolute inset-0 bg-white/75 z-30 transition-opacity" />
          )}

          {/* Live Video Element */}
          <video
            ref={videoRef}
            muted
            playsInline
            autoPlay
            className={`w-full h-full object-cover ${
              snapshot ? "hidden" : "block"
            } ${facingMode === "user" ? "scale-x-[-1]" : ""}`}
          />

          {/* Frozen Snapshot Preview */}
          {snapshot && (
            <img
              src={snapshot.previewUrl}
              alt="Снимок камеры MRX Vision"
              className="w-full h-full object-contain bg-black"
            />
          )}

          {/* Scanning animation overlay while analyzing */}
          {isAnalyzing && (
            <div className="pointer-events-none absolute inset-0 z-20 bg-rose-950/25 flex items-center justify-center">
              <div className="flex flex-col items-center gap-3 px-5 py-4 rounded-xl border border-rose-500/50 bg-[#060608]/85">
                <ReactorCore state="thinking" size="sm" />
                <span className="font-mono text-xs tracking-widest text-rose-200 animate-pulse">
                  АНАЛИЗ ИЗОБРАЖЕНИЯ...
                </span>
              </div>
            </div>
          )}

          {/* Active Camera subtle reactor badge */}
          {cameraActive && !snapshot && !isAnalyzing && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1 rounded-full border border-rose-500/35 bg-[#060608]/75 backdrop-blur-sm text-[10px] font-mono tracking-wider text-rose-200">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-ping" />
              <span>ULTRON OPTICS LIVE · 0 API ДО СНИМКА</span>
            </div>
          )}

          {/* Error / Permission Denied State */}
          {cameraError && !snapshot && (
            <div className="absolute inset-0 z-20 bg-[#08080c]/95 p-6 flex flex-col items-center justify-center text-center gap-3">
              <Camera className="w-10 h-10 text-amber-400" />
              <h3 className="font-display text-base font-semibold text-white">
                {cameraError}
              </h3>
              {cameraInstructions && (
                <p className="text-xs text-amber-100/90 max-w-md leading-relaxed bg-amber-500/12 border border-amber-500/35 rounded-lg p-3 text-left">
                  {cameraInstructions}
                </p>
              )}
              <button
                type="button"
                onClick={() => void startStream(facingMode)}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold tracking-wider text-white cursor-pointer"
              >
                ПОВТОРИТЬ ЗАПУСК КАМЕРЫ
              </button>
            </div>
          )}
        </div>

        {/* Right HUD: Reactor + Consent + Vision Answer */}
        <div className="lg:col-span-4 flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0b0b10]/95 p-4">
          <div className="flex items-center gap-3 pb-3 border-b border-white/8">
            <ReactorCore state={isAnalyzing ? "thinking" : cameraActive ? "listening" : coreState} size="sm" />
            <div className="min-w-0">
              <div className="font-display text-xs font-bold tracking-wider text-white">
                ULTRON VISION AI
              </div>
              <div className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                {isAnalyzing
                  ? "Идёт анализ снимка..."
                  : snapshot
                  ? "Снимок готов — требуется согласие на отправку"
                  : cameraActive
                  ? "Скажите «Что ты видишь?» или нажмите SNAPSHOT"
                  : "Инициализация оптики"}
              </div>
            </div>
          </div>

          {flashNote && (
            <div className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2">
              {flashNote}
            </div>
          )}

          {/* Consent & Question Panel when snapshot is captured */}
          {snapshot ? (
            <div className="space-y-3">
              <div className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 p-2.5 text-[11px] text-rose-100 leading-relaxed">
                <ShieldCheck className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>
                  Изображение <strong>не отправляется автоматически</strong>. Подтвердите отправку
                  этого снимка ({snapshot.width}×{snapshot.height} JPEG) в облачный ИИ (
                  {preferredProviderLabel}).
                </span>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="mrx-vision-question"
                  className="block text-[11px] font-medium text-zinc-300"
                >
                  Вопрос к снимку:
                </label>
                <textarea
                  id="mrx-vision-question"
                  rows={2}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  className="w-full rounded-lg border border-white/15 bg-[#12121a] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-rose-500 resize-none"
                  placeholder="Что ты видишь? Прочитай текст..."
                />
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setQuestion(VISION_PROMPT_PRESETS.whatSee)}
                    className="px-2 py-1 rounded bg-white/6 hover:bg-white/12 text-[10px] text-zinc-300 cursor-pointer"
                  >
                    Что ты видишь?
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuestion(VISION_PROMPT_PRESETS.lookAtThis)}
                    className="px-2 py-1 rounded bg-white/6 hover:bg-white/12 text-[10px] text-zinc-300 cursor-pointer"
                  >
                    Прочитай текст
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuestion(VISION_PROMPT_PRESETS.describeScene)}
                    className="px-2 py-1 rounded bg-white/6 hover:bg-white/12 text-[10px] text-zinc-300 cursor-pointer"
                  >
                    Обстановка
                  </button>
                </div>
              </div>

              <label className="flex items-start gap-2 text-[11px] text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-rose-600 shrink-0"
                />
                <span>Я согласен отправить этот снимок выбранному ИИ-провайдеру для анализа.</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!consentChecked || isAnalyzing}
                  onClick={() => onAnalyzeSnapshot(snapshot, question.trim() || VISION_PROMPT_PRESETS.whatSee)}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-xs font-semibold text-white transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{isAnalyzing ? "АНАЛИЗ..." : "ОТПРАВИТЬ НА АНАЛИЗ"}</span>
                </button>
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={() => {
                    setSnapshot(null);
                    setConsentChecked(false);
                  }}
                  className="px-3 py-2.5 rounded-lg bg-white/8 hover:bg-white/14 text-xs text-zinc-200 cursor-pointer"
                >
                  СБРОС
                </button>
              </div>
            </div>
          ) : (
            <div className="text-xs text-zinc-400 leading-relaxed space-y-2">
              <p>
                Видеопоток остаётся локально в браузере и не уходит в облако. Нажмите{" "}
                <strong className="text-zinc-200">SNAPSHOT</strong> или скажите:
              </p>
              <ul className="text-[11px] text-zinc-300 space-y-1 font-mono">
                <li>• «Что ты видишь?»</li>
                <li>• «Посмотри на это»</li>
                <li>• «Опиши окружающую обстановку»</li>
                <li>• «Сделай фото» / «Переключи камеру»</li>
              </ul>
            </div>
          )}

          {/* Vision AI Result */}
          {analysisResult && (
            <div className="mt-auto pt-3 border-t border-white/10 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] tracking-wider text-rose-300 uppercase">
                  {analysisProviderLabel || "MRX VISION RESPONSE"}
                </span>
                {canRepeatAnswer && (
                  <button
                    type="button"
                    onClick={onRepeatAnswer}
                    className="inline-flex items-center gap-1 text-[10px] text-zinc-300 hover:text-white cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Озвучить</span>
                  </button>
                )}
              </div>
              <div className="max-h-40 overflow-y-auto text-xs text-zinc-200 leading-relaxed whitespace-pre-wrap">
                {analysisResult}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Camera Controls */}
      <div className="w-full max-w-5xl mx-auto pt-3 border-t border-white/10 flex items-center justify-center gap-2.5 sm:gap-4 flex-wrap pb-safe">
        <button
          type="button"
          onClick={() => onFacingModeChange(facingMode === "environment" ? "user" : "environment")}
          disabled={startingCamera || isAnalyzing}
          className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/8 hover:bg-white/14 disabled:opacity-40 text-xs font-semibold tracking-wider text-white transition-colors cursor-pointer"
        >
          <RefreshCw className="w-4 h-4 text-zinc-200" />
          <span>{facingMode === "environment" ? "ФРОНТ" : "ТЫЛ"}</span>
        </button>

        <button
          type="button"
          data-testid="vision-snapshot-btn"
          onClick={() => handleTakeSnapshot()}
          disabled={!cameraActive || isAnalyzing}
          className="flex items-center gap-2 px-6 py-3 rounded-full bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-xs sm:text-sm font-bold tracking-wider text-white shadow-[0_0_24px_rgba(225,29,72,0.45)] transition-all cursor-pointer"
        >
          <Camera className="w-5 h-5" />
          <span>SNAPSHOT</span>
        </button>

        <button
          type="button"
          onClick={() => onFlashChange(!flashEnabled)}
          disabled={!cameraActive || isAnalyzing}
          className={`flex items-center gap-1.5 px-4 py-2.5 rounded-xl border text-xs font-semibold tracking-wider transition-colors cursor-pointer disabled:opacity-40 ${
            flashEnabled
              ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
              : "border-white/10 bg-white/8 hover:bg-white/14 text-zinc-200"
          }`}
        >
          {flashEnabled ? (
            <Flashlight className="w-4 h-4 text-amber-300" />
          ) : (
            <FlashlightOff className="w-4 h-4 text-zinc-400" />
          )}
          <span>{torchSupported ? (flashEnabled ? "ВСПЫШКА ON" : "ВСПЫШКА OFF") : "ВСПЫШКА (N/A)"}</span>
        </button>

        <button
          type="button"
          onClick={handleCloseCamera}
          className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-white/12 bg-white/6 hover:bg-white/12 text-xs font-semibold tracking-wider text-zinc-200 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4 text-rose-400" />
          <span>CLOSE CAMERA</span>
        </button>
      </div>
    </div>
  );
}
