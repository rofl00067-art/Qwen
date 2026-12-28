import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Film,
  ImagePlus,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type {
  VideoAspectRatio,
  VideoCostEstimate,
  VideoGenerationJob,
  VideoGenerationMode,
  VideoJobStatus,
  VideoProviderStatus,
  VideoResolution,
  VoiceSettings,
} from "../types";
import { speakUltron, stopSpeaking } from "../utils/voice";

interface VideoStudioViewProps {
  voiceSettings: VoiceSettings;
  history: VideoGenerationJob[];
  onHistoryChange: (next: VideoGenerationJob[]) => void;
  initialMode?: VideoGenerationMode;
  initialPrompt?: string;
  modeRequestSeq?: number;
  onStatusNotice?: (message: string) => void;
}

const FALLBACK_STATUS: VideoProviderStatus = {
  id: "magichour",
  name: "Magic Hour API",
  envKey: "MAGIC_HOUR_API_KEY",
  configured: false,
  docsUrl: "https://docs.magichour.ai",
  keysUrl: "https://magichour.ai/developer?tab=api-keys",
  freeTierSummary:
    "Magic Hour выдаёт стартовые бесплатные кредиты при регистрации (без привязки карты; 480p, 5–10 с). Для 720p/1080p нужен платный тариф Creator/Pro или пакет кредитов.",
  setupInstructions: [
    "1. Зарегистрируйтесь на https://magichour.ai и откройте Developer Hub (https://magichour.ai/developer?tab=api-keys).",
    "2. Создайте API-токен (Bearer Key).",
    "3. Добавьте секрет MAGIC_HOUR_API_KEY в Settings → Secrets (на сервере, не во фронтенде) и перезапустите сервер.",
  ],
  supportedDurations: [5, 10],
  supportedAspectRatios: ["16:9", "9:16", "1:1"],
  supportedResolutions: ["480p", "720p", "1080p"],
  models: [
    {
      id: "auto",
      label: "Auto (рекомендуемая модель)",
      note: "Оптимальный баланс цены и качества",
      supportsTextToVideo: true,
      supportsImageToVideo: true,
      creditsPerSecond480p: 15,
    },
    {
      id: "ltx-2.5",
      label: "LTX 2.5 (быстрая)",
      note: "Минимальный расход кредитов, быстрый рендер",
      supportsTextToVideo: true,
      supportsImageToVideo: true,
      creditsPerSecond480p: 12,
    },
    {
      id: "minimax-h3",
      label: "MiniMax Hailuo 3",
      note: "Плавное кинематографичное движение",
      supportsTextToVideo: true,
      supportsImageToVideo: true,
      creditsPerSecond480p: 18,
    },
    {
      id: "kling",
      label: "Kling",
      note: "Детализированная динамика сцен",
      supportsTextToVideo: true,
      supportsImageToVideo: true,
      creditsPerSecond480p: 20,
    },
    {
      id: "veo3.1-lite",
      label: "Veo 3.1 Lite",
      note: "Высокая чёткость и физика света",
      supportsTextToVideo: true,
      supportsImageToVideo: true,
      creditsPerSecond480p: 24,
    },
  ],
};

const PROMPT_PRESETS_TEXT = [
  "Неоновый киберпанк-город ночью под красным проливным дождём, плавный пролёт камеры между небоскрёбами",
  "Голографический красный ИИ-реактор пульсирует в тёмной лаборатории, кинематографичный макро-кадр",
  "Футуристический спутник выходит на низкую орбиту Земли на рассвете, реалистичное 3D-освещение",
];

const PROMPT_PRESETS_IMAGE = [
  "Плавное кинематографичное приближение камеры, лёгкое движение света и частиц в воздухе",
  "Оживи сцену: мягкий ветер, динамичные блики и аккуратный параллакс фона",
];

function statusLabelRu(status: VideoJobStatus): string {
  if (status === "queued") return "В очереди";
  if (status === "rendering") return "Рендеринг";
  if (status === "complete") return "Готово (MP4)";
  if (status === "canceled") return "Отменено";
  return "Ошибка";
}

function formatDateTimeRu(ts: number): string {
  try {
    return new Date(ts).toLocaleString("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function VideoStudioView({
  voiceSettings,
  history,
  onHistoryChange,
  initialMode,
  initialPrompt,
  modeRequestSeq = 0,
  onStatusNotice,
}: VideoStudioViewProps) {
  const [providerStatus, setProviderStatus] = useState<VideoProviderStatus>(FALLBACK_STATUS);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [mode, setMode] = useState<VideoGenerationMode>(initialMode ?? "text_to_video");
  const [prompt, setPrompt] = useState(initialPrompt ?? "");
  const [modelId, setModelId] = useState("auto");
  const [durationSeconds, setDurationSeconds] = useState<number>(5);
  const [aspectRatio, setAspectRatio] = useState<VideoAspectRatio>("16:9");
  const [resolution, setResolution] = useState<VideoResolution>("480p");

  const [imageData, setImageData] = useState<{
    mimeType: string;
    dataBase64: string;
    previewUrl: string;
    name: string;
  } | null>(null);

  const [narrationEnabled, setNarrationEnabled] = useState(false);
  const [narrationText, setNarrationText] = useState("");
  const [isSpeakingNarration, setIsSpeakingNarration] = useState(false);

  const [estimate, setEstimate] = useState<VideoCostEstimate | null>(null);
  const [loadingEstimate, setLoadingEstimate] = useState(false);

  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState("");
  const [selectedJobId, setSelectedJobId] = useState<string | null>(() => history[0]?.id ?? null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoPlayerRef = useRef<HTMLVideoElement | null>(null);
  const historyRef = useRef(history);
  historyRef.current = history;

  // Apply voice-command mode/prompt navigation updates immediately
  useEffect(() => {
    if (modeRequestSeq <= 0) return;
    if (initialMode) setMode(initialMode);
    if (typeof initialPrompt === "string" && initialPrompt.trim()) {
      setPrompt(initialPrompt.trim());
    }
  }, [initialMode, initialPrompt, modeRequestSeq]);

  // Stop speech synthesis on unmount
  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, []);

  const fetchProviderStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const resp = await fetch("/api/video/status");
      if (resp.ok) {
        const data = (await resp.json()) as { provider?: VideoProviderStatus };
        if (data.provider) {
          setProviderStatus(data.provider);
        }
      }
    } catch {
      // Keep fallback metadata gracefully
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void fetchProviderStatus();
  }, [fetchProviderStatus]);

  // Fetch cost estimate whenever generation parameters change
  useEffect(() => {
    let active = true;
    setLoadingEstimate(true);
    fetch("/api/video/estimate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ durationSeconds, resolution, modelId }),
    })
      .then(async (resp) => {
        if (!resp.ok) return null;
        return (await resp.json()) as VideoCostEstimate;
      })
      .then((data) => {
        if (active && data) setEstimate(data);
      })
      .catch(() => {
        // Ignore transient network errors
      })
      .finally(() => {
        if (active) setLoadingEstimate(false);
      });
    return () => {
      active = false;
    };
  }, [durationSeconds, resolution, modelId]);

  const availableModels = useMemo(() => {
    return providerStatus.models.filter((m) =>
      mode === "image_to_video" ? m.supportsImageToVideo : m.supportsTextToVideo
    );
  }, [mode, providerStatus.models]);

  useEffect(() => {
    if (!availableModels.some((m) => m.id === modelId)) {
      setModelId(availableModels[0]?.id || "auto");
    }
  }, [availableModels, modelId]);

  const selectedJob = useMemo(() => {
    if (selectedJobId) {
      const found = history.find((j) => j.id === selectedJobId);
      if (found) return found;
    }
    return history[0] ?? null;
  }, [history, selectedJobId]);

  const currentGenStatus: "IDLE" | "GENERATING" | "COMPLETED" | "ERROR" = useMemo(() => {
    if (isSubmitting) return "GENERATING";
    if (!selectedJob) return "IDLE";
    if (selectedJob.status === "queued" || selectedJob.status === "rendering") {
      return "GENERATING";
    }
    if (selectedJob.status === "complete") {
      return "COMPLETED";
    }
    if (selectedJob.status === "error" || selectedJob.status === "canceled") {
      return "ERROR";
    }
    return "IDLE";
  }, [isSubmitting, selectedJob]);

  const updateJobInHistory = useCallback(
    (jobId: string, patch: Partial<VideoGenerationJob>) => {
      const updated = historyRef.current.map((job) =>
        job.id === jobId ? { ...job, ...patch, updatedAt: Date.now() } : job
      );
      onHistoryChange(updated);
    },
    [onHistoryChange]
  );

  const pollJobStatus = useCallback(
    async (jobId: string) => {
      try {
        const resp = await fetch(`/api/video/jobs/${encodeURIComponent(jobId)}`);
        const data = (await resp.json().catch(() => ({}))) as {
          status?: VideoJobStatus;
          progress?: number;
          creditsCharged?: number;
          videoProxyUrl?: string;
          errorMessage?: string;
          error?: string;
        };

        if (!resp.ok) {
          if (data.error) {
            setErrorBanner(data.error);
          }
          return;
        }

        updateJobInHistory(jobId, {
          status: data.status ?? "rendering",
          progress: typeof data.progress === "number" ? data.progress : undefined,
          creditsCharged:
            typeof data.creditsCharged === "number" ? data.creditsCharged : undefined,
          videoProxyUrl: data.videoProxyUrl || undefined,
          errorMessage: data.errorMessage || undefined,
        });
      } catch {
        // Retry next interval
      }
    },
    [updateJobInHistory]
  );

  // Poll active queued/rendering jobs every 3.5 seconds
  const activePollingJobId =
    selectedJob && (selectedJob.status === "queued" || selectedJob.status === "rendering")
      ? selectedJob.id
      : history.find((j) => j.status === "queued" || j.status === "rendering")?.id ?? null;

  useEffect(() => {
    if (!activePollingJobId || !providerStatus.configured) return;
    void pollJobStatus(activePollingJobId);
    const timer = window.setInterval(() => {
      void pollJobStatus(activePollingJobId);
    }, 3500);
    return () => {
      window.clearInterval(timer);
    };
  }, [activePollingJobId, pollJobStatus, providerStatus.configured]);

  const handleImageUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setErrorBanner("Поддерживаются только изображения PNG, JPEG и WebP.");
      return;
    }
    if (file.size > 4.5 * 1024 * 1024) {
      setErrorBanner("Размер исходного изображения не должен превышать 4.5 МБ.");
      return;
    }
    setErrorBanner("");
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      const comma = dataUrl.indexOf(",");
      if (comma < 0) return;
      setImageData({
        mimeType: file.type,
        dataBase64: dataUrl.slice(comma + 1),
        previewUrl: dataUrl,
        name: file.name,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleRequestGenerate = () => {
    setErrorBanner("");
    if (!providerStatus.configured) {
      setErrorBanner(
        "Провайдер Magic Hour API не настроен: добавьте MAGIC_HOUR_API_KEY в Settings → Secrets на сервере и перезапустите сервер. Симуляция видео отключена."
      );
      return;
    }
    if (mode === "text_to_video" && !prompt.trim()) {
      setErrorBanner("Введите текстовое описание (промпт) для создания видео.");
      return;
    }
    if (mode === "image_to_video" && !imageData) {
      setErrorBanner("Загрузите фотографию или изображение для режима Фото → Видео.");
      return;
    }
    setConfirmModalOpen(true);
  };

  const handleConfirmGenerate = async () => {
    setConfirmModalOpen(false);
    setIsSubmitting(true);
    setErrorBanner("");

    try {
      const resp = await fetch("/api/video/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userConfirmedPaidRequest: true,
          mode,
          prompt: prompt.trim(),
          modelId,
          durationSeconds,
          aspectRatio,
          resolution,
          ...(mode === "image_to_video" && imageData
            ? {
                image: {
                  mimeType: imageData.mimeType,
                  dataBase64: imageData.dataBase64,
                  name: imageData.name,
                },
              }
            : {}),
        }),
      });

      const data = (await resp.json().catch(() => ({}))) as {
        jobId?: string;
        status?: VideoJobStatus;
        progress?: number;
        estimatedCredits?: number;
        creditsCharged?: number;
        createdAt?: number;
        error?: string;
      };

      if (!resp.ok || !data.jobId) {
        const msg = data.error || "Не удалось запустить генерацию видео через Magic Hour API.";
        setErrorBanner(msg);
        onStatusNotice?.(msg);
        return;
      }

      const effectiveNarration = narrationEnabled
        ? (narrationText.trim() || prompt.trim() || "Визуальная сцена сформирована системой MRX ULTRA X.")
        : undefined;

      const newJob: VideoGenerationJob = {
        id: data.jobId,
        provider: "magichour",
        mode,
        prompt: prompt.trim() || (imageData ? `Анимация: ${imageData.name}` : "Видео из фото"),
        modelId,
        durationSeconds,
        aspectRatio,
        resolution,
        status: data.status ?? "queued",
        progress: typeof data.progress === "number" ? data.progress : 12,
        estimatedCredits: data.estimatedCredits ?? estimate?.estimatedCredits ?? 75,
        creditsCharged: data.creditsCharged,
        previewImageUrl: mode === "image_to_video" ? imageData?.previewUrl : undefined,
        narrationEnabled,
        narrationText: effectiveNarration,
        createdAt: data.createdAt ?? Date.now(),
        updatedAt: Date.now(),
      };

      onHistoryChange([newJob, ...historyRef.current].slice(0, 20));
      setSelectedJobId(newJob.id);
    } catch (err) {
      setErrorBanner(
        `Сетевая ошибка при запуске генерации: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSpeakNarration = (textToSpeak: string) => {
    const clean = textToSpeak.trim();
    if (!clean) return;
    stopSpeaking();
    speakUltron(clean, voiceSettings, {
      onStart: () => setIsSpeakingNarration(true),
      onEnd: () => setIsSpeakingNarration(false),
      onError: () => setIsSpeakingNarration(false),
    });
  };

  const handleStopNarration = () => {
    stopSpeaking();
    setIsSpeakingNarration(false);
  };

  const handleDeleteHistoryItem = (id: string) => {
    const next = history.filter((j) => j.id !== id);
    onHistoryChange(next);
    if (selectedJobId === id) {
      setSelectedJobId(next[0]?.id ?? null);
    }
  };

  const handleClearHistory = () => {
    stopSpeaking();
    setIsSpeakingNarration(false);
    onHistoryChange([]);
    setSelectedJobId(null);
  };

  const handleReuseJobPrompt = (job: VideoGenerationJob) => {
    setMode(job.mode);
    setPrompt(job.prompt);
    setModelId(job.modelId);
    setDurationSeconds(job.durationSeconds);
    setAspectRatio(job.aspectRatio);
    setResolution(job.resolution);
    if (job.narrationEnabled) {
      setNarrationEnabled(true);
      if (job.narrationText) setNarrationText(job.narrationText);
    }
  };

  const activeNarrationScript =
    selectedJob?.narrationText?.trim() ||
    narrationText.trim() ||
    selectedJob?.prompt?.trim() ||
    prompt.trim();

  return (
    <div className="flex-1 overflow-y-auto px-3 sm:px-6 pt-3 pb-20 lg:pb-8">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Header bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#07070b] p-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg border border-[#FF1010]/45 bg-[#FF1010]/12 flex items-center justify-center shrink-0">
              <Film className="w-5 h-5 text-[#FF3535]" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold tracking-wider text-white truncate">
                MRX VIDEO STUDIO
              </h2>
              <p className="text-xs text-zinc-400 truncate">
                Реальная генерация MP4 через Magic Hour API · Text-to-Video & Image-to-Video
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap ${
                providerStatus.configured
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  : "border-[#FF1010]/45 bg-red-950/35 text-red-200"
              }`}
            >
              {providerStatus.configured ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-[#FF3535]" />
              )}
              <span>
                {providerStatus.configured
                  ? "Magic Hour: подключён"
                  : "Magic Hour: не настроен"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void fetchProviderStatus()}
              disabled={loadingStatus}
              title="Обновить статус видеопровайдера"
              className="min-h-[34px] px-3 py-1.5 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingStatus ? "animate-spin" : ""}`} />
              <span>Обновить</span>
            </button>
          </div>
        </div>

        {/* Unconfigured setup guide (strictly honest, no key inputs in UI) */}
        {!providerStatus.configured && (
          <div className="rounded-xl border border-[#FF1010]/40 bg-[#0b0709] p-4 space-y-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#FF3535] shrink-0 mt-0.5" />
              <div className="space-y-1.5 min-w-0">
                <h3 className="text-sm font-semibold text-white">
                  Требуется серверный ключ MAGIC_HOUR_API_KEY
                </h3>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  {providerStatus.freeTierSummary}
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.08] bg-[#060609] p-3 space-y-1">
              {providerStatus.setupInstructions.map((line, i) => (
                <p key={i} className="text-xs text-zinc-300 leading-relaxed">
                  {line}
                </p>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={providerStatus.keysUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#FF1010]/45 bg-[#FF1010]/15 hover:bg-[#FF1010]/25 text-xs font-medium text-red-100 transition-colors whitespace-nowrap"
              >
                <span>Получить ключ Magic Hour</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href={providerStatus.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-xs text-zinc-300 transition-colors whitespace-nowrap"
              >
                <span>Документация API</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}

        {errorBanner && (
          <div className="flex items-start justify-between gap-3 rounded-xl border border-[#FF1010]/50 bg-red-950/35 px-4 py-3 text-xs text-red-100">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner("")}
              aria-label="Скрыть ошибку"
              className="text-red-300 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Main 2-column Studio Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Video Generator Controls */}
          <section className="lg:col-span-6 rounded-xl border border-white/[0.08] bg-[#07070b] p-4 sm:p-5 space-y-4">
            {/* Mode Switcher */}
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl border border-white/[0.08] bg-[#040406]">
              <button
                type="button"
                onClick={() => setMode("text_to_video")}
                className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-display font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                  mode === "text_to_video"
                    ? "border border-[#FF1010]/65 bg-gradient-to-b from-[#FF1010]/25 to-[#990000]/30 text-white"
                    : "text-zinc-400 hover:text-white hover:bg-white/[0.04]"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 text-[#FF3535]" />
                <span>Текст → Видео</span>
              </button>
              <button
                type="button"
                onClick={() => setMode("image_to_video")}
                className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-display font-semibold tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
                  mode === "image_to_video"
                    ? "border border-[#FF1010]/65 bg-gradient-to-b from-[#FF1010]/25 to-[#990000]/30 text-white"
                    : "text-zinc-400 hover:text-white hover:bg-white/[0.04]"
                }`}
              >
                <ImagePlus className="w-3.5 h-3.5 text-[#FF3535]" />
                <span>Фото → Видео</span>
              </button>
            </div>

            {/* Image Upload (Image-to-Video) */}
            {mode === "image_to_video" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-300">
                    Исходное изображение (PNG, JPEG, WebP · до 4.5 МБ)
                  </label>
                  {imageData && (
                    <button
                      type="button"
                      onClick={() => setImageData(null)}
                      className="text-[11px] text-red-400 hover:text-red-300 cursor-pointer"
                    >
                      Убрать фото
                    </button>
                  )}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={handleImageUpload}
                />
                {imageData ? (
                  <div className="flex items-center gap-3 p-2.5 rounded-lg border border-[#FF1010]/35 bg-[#0a0a0f]">
                    <img
                      src={imageData.previewUrl}
                      alt={imageData.name}
                      className="w-20 h-14 rounded object-cover border border-white/10 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-white truncate">{imageData.name}</p>
                      <p className="text-[11px] text-zinc-400">{imageData.mimeType}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/[0.05] hover:bg-white/[0.1] text-xs text-zinc-200 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Заменить
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full py-6 px-4 rounded-xl border border-dashed border-[#FF1010]/40 bg-[#050508] hover:bg-red-950/15 hover:border-[#FF1010]/70 flex flex-col items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Upload className="w-5 h-5 text-[#FF3535]" />
                    <span className="text-xs font-medium text-zinc-200">
                      Загрузить фотографию для генерации видео
                    </span>
                    <span className="text-[11px] text-zinc-500">
                      Загрузка идёт через сервер на pre-signed URL Magic Hour
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* Prompt Input */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="mrx-video-prompt" className="text-xs font-medium text-zinc-300">
                  {mode === "text_to_video"
                    ? "Сценарий и визуальный промпт *"
                    : "Пожелания к движению камеры (необязательно)"}
                </label>
                <span className="text-[11px] font-mono tabular-nums text-zinc-500">
                  {prompt.length}/2000
                </span>
              </div>
              <textarea
                id="mrx-video-prompt"
                rows={4}
                maxLength={2000}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  mode === "text_to_video"
                    ? "Describe your video... (Опишите сцену, освещение, стиль и движение камеры)"
                    : "Describe your video... (Пожелания к анимации, динамике света, приближению)"
                }
                className="w-full rounded-lg border border-white/[0.1] bg-[#040406] px-3 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-[#FF1010]/70 resize-y"
              />
              <div className="flex flex-wrap gap-1.5">
                {(mode === "text_to_video" ? PROMPT_PRESETS_TEXT : PROMPT_PRESETS_IMAGE).map(
                  (preset, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setPrompt(preset)}
                      className="text-left px-2.5 py-1 rounded-md border border-white/[0.08] bg-white/[0.03] hover:border-[#FF1010]/45 hover:bg-red-950/20 text-[11px] text-zinc-300 transition-colors cursor-pointer line-clamp-1 max-w-full"
                    >
                      {preset}
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Technical Controls Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Model */}
              <div className="space-y-1.5">
                <label htmlFor="mrx-video-model" className="text-xs font-medium text-zinc-300">
                  Модель Magic Hour
                </label>
                <select
                  id="mrx-video-model"
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#040406] px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#FF1010]/70"
                >
                  {availableModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-zinc-500">
                  {availableModels.find((m) => m.id === modelId)?.note || ""}
                </p>
              </div>

              {/* Duration */}
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-zinc-300 block">
                  Длительность ролика
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {providerStatus.supportedDurations.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setDurationSeconds(sec)}
                      className={`py-2 px-3 rounded-lg border text-xs font-mono tabular-nums transition-colors cursor-pointer ${
                        durationSeconds === sec
                          ? "border-[#FF1010]/70 bg-[#FF1010]/18 text-white"
                          : "border-white/[0.08] bg-[#040406] text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {sec} сек
                    </button>
                  ))}
                </div>
              </div>

              {/* Aspect Ratio */}
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-zinc-300 block">
                  Соотношение сторон
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {providerStatus.supportedAspectRatios.map((ratio) => {
                    const disabled = mode === "image_to_video";
                    return (
                      <button
                        key={ratio}
                        type="button"
                        disabled={disabled}
                        onClick={() => setAspectRatio(ratio)}
                        className={`py-2 px-2 rounded-lg border text-xs font-mono tabular-nums transition-colors ${
                          disabled
                            ? "border-white/[0.05] bg-[#040406]/50 text-zinc-600 cursor-not-allowed"
                            : aspectRatio === ratio
                            ? "border-[#FF1010]/70 bg-[#FF1010]/18 text-white cursor-pointer"
                            : "border-white/[0.08] bg-[#040406] text-zinc-400 hover:text-zinc-200 cursor-pointer"
                        }`}
                      >
                        {ratio}
                      </button>
                    );
                  })}
                </div>
                {mode === "image_to_video" && (
                  <p className="text-[11px] text-zinc-500">
                    В режиме «Фото → Видео» пропорции задаются самим изображением.
                  </p>
                )}
              </div>

              {/* Resolution */}
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-zinc-300 block">
                  Разрешение (Free: 480p)
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {providerStatus.supportedResolutions.map((resOpt) => (
                    <button
                      key={resOpt}
                      type="button"
                      onClick={() => setResolution(resOpt)}
                      className={`py-2 px-2 rounded-lg border text-xs font-mono tabular-nums transition-colors cursor-pointer ${
                        resolution === resOpt
                          ? "border-[#FF1010]/70 bg-[#FF1010]/18 text-white"
                          : "border-white/[0.08] bg-[#040406] text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {resOpt}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Optional MRX Voice Narration */}
            <div className="rounded-xl border border-white/[0.08] bg-[#040406] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-[#FF3535] shrink-0" />
                  <span className="text-xs font-medium text-zinc-200">
                    Голосовое сопровождение MRX (опционально)
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={narrationEnabled}
                  onClick={() => setNarrationEnabled((v) => !v)}
                  className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    narrationEnabled
                      ? "border-[#FF1010]/70 bg-[#FF1010]/20 text-white"
                      : "border-white/10 bg-white/[0.04] text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {narrationEnabled ? "Включено" : "Выключено"}
                </button>
              </div>
              {narrationEnabled && (
                <div className="space-y-2">
                  <input
                    type="text"
                    maxLength={500}
                    value={narrationText}
                    onChange={(e) => setNarrationText(e.target.value)}
                    placeholder="Текст диктора MRX (если пусто — используется текст промпта)"
                    className="w-full rounded-lg border border-white/[0.1] bg-[#09090e] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-[#FF1010]/70"
                  />
                  <p className="text-[11px] text-zinc-500">
                    Синхронная локальная озвучка голосом MRX запускается при воспроизведении готового MP4 в плеере.
                  </p>
                </div>
              )}
            </div>

            {/* Cost Estimate Box */}
            <div className="rounded-xl border border-[#FF1010]/30 bg-[#0b0608] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-300">
                  Предварительная оценка стоимости
                </span>
                <span className="text-xs font-mono tabular-nums font-semibold text-[#FF3535]">
                  {loadingEstimate || !estimate
                    ? "расчёт..."
                    : `${estimate.estimatedCredits} кредитов (${estimate.estimatedUsdApprox})`}
                </span>
              </div>
              {estimate && (
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  {estimate.billingNote}
                </p>
              )}
            </div>

            {/* Primary Generate Action */}
            <button
              type="button"
              onClick={handleRequestGenerate}
              disabled={isSubmitting}
              className="w-full min-h-[48px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#b30000] via-[#e60000] to-[#FF1010] hover:from-[#cc0000] hover:to-[#FF3535] text-sm font-display font-bold tracking-wider text-white shadow-[0_0_24px_rgba(255,16,16,0.32)] flex items-center justify-center gap-2.5 transition-all duration-300 cursor-pointer disabled:opacity-50 active:scale-[0.99]"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4.5 h-4.5 animate-spin text-white" />
                  <span>GENERATING VIDEO... (Отправка задачи в Magic Hour)</span>
                </>
              ) : (
                <>
                  <Video className="w-4.5 h-4.5 text-white" />
                  <span>GENERATE VIDEO · СОЗДАТЬ ВИДЕО</span>
                </>
              )}
            </button>
          </section>

          {/* Right Column: Active Preview Player + History */}
          <section className="lg:col-span-6 space-y-5">
            {/* Active Job Status & MP4 Player */}
            <div className="rounded-xl border border-white/[0.08] bg-[#07070b] p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="font-display text-sm font-semibold tracking-wider text-white">
                    ПРЕДПРОСМОТР И СТАТУС
                  </h3>
                  {/* Explicit Generation Status Token */}
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold tracking-wider border ${
                      currentGenStatus === "GENERATING"
                        ? "bg-red-950/60 text-[#FF3535] border-[#FF1010]/70 animate-pulse shadow-[0_0_12px_rgba(255,16,16,0.3)]"
                        : currentGenStatus === "COMPLETED"
                        ? "bg-emerald-950/50 text-emerald-300 border-emerald-500/50 shadow-[0_0_10px_rgba(16,185,129,0.2)]"
                        : currentGenStatus === "ERROR"
                        ? "bg-red-950/70 text-red-200 border-red-600/70"
                        : "bg-white/[0.04] text-zinc-400 border-white/10"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        currentGenStatus === "GENERATING"
                          ? "bg-[#FF3535] animate-ping"
                          : currentGenStatus === "COMPLETED"
                          ? "bg-emerald-400"
                          : currentGenStatus === "ERROR"
                          ? "bg-red-500"
                          : "bg-zinc-500"
                      }`}
                    />
                    STATUS: {currentGenStatus}
                  </span>
                </div>
                {selectedJob && (
                  <button
                    type="button"
                    onClick={() => void pollJobStatus(selectedJob.id)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-[11px] text-zinc-300 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Проверить статус</span>
                  </button>
                )}
              </div>

              {!selectedJob ? (
                <div className="aspect-video rounded-xl border border-dashed border-white/10 bg-[#040406] flex flex-col items-center justify-center gap-2.5 p-6 text-center">
                  <div className="w-12 h-12 rounded-xl border border-white/10 bg-white/[0.03] flex items-center justify-center">
                    <Film className="w-6 h-6 text-zinc-500" />
                  </div>
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono tracking-wider text-zinc-400 border border-white/10 bg-white/[0.02]">
                      СТАТУС: IDLE (ГОТОВ К ГЕНЕРАЦИИ)
                    </div>
                    <p className="text-xs text-zinc-300">
                      Здесь появится реальный MP4-результат и индикатор прогресса.
                    </p>
                    <p className="text-[11px] text-zinc-500 max-w-sm mx-auto">
                      Задайте промпт или загрузите фото слева и нажмите «GENERATE VIDEO».
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-3.5">
                  {/* Status & Progress Bar */}
                  <div className="rounded-lg border border-white/[0.08] bg-[#040406] p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-white flex items-center gap-2">
                        <span>Статус: {statusLabelRu(selectedJob.status)}</span>
                        <span className="font-mono text-[10px] px-1.5 py-0.2 rounded border border-white/10 text-zinc-400">
                          {currentGenStatus}
                        </span>
                      </span>
                      <span className="font-mono tabular-nums text-zinc-400">
                        {selectedJob.progress}% · {selectedJob.durationSeconds}с · {selectedJob.resolution}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-white/[0.07] overflow-hidden">
                      <div
                        className={`h-full transition-all duration-500 ${
                          selectedJob.status === "error" || selectedJob.status === "canceled"
                            ? "bg-red-700"
                            : selectedJob.status === "complete"
                            ? "bg-emerald-500"
                            : "bg-gradient-to-r from-[#990000] via-[#cc0000] to-[#FF3535]"
                        }`}
                        style={{ width: `${Math.max(5, Math.min(100, selectedJob.progress))}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                      <span className="font-mono truncate max-w-[230px]">ID: {selectedJob.id}</span>
                      <span className="font-mono tabular-nums">
                        Кредиты:{" "}
                        {typeof selectedJob.creditsCharged === "number"
                          ? `${selectedJob.creditsCharged} списано`
                          : `~${selectedJob.estimatedCredits} оценка`}
                      </span>
                    </div>
                  </div>

                  {/* Error display */}
                  {selectedJob.status === "error" && (
                    <div className="rounded-lg border border-[#FF1010]/45 bg-red-950/30 p-3 text-xs text-red-100">
                      {selectedJob.errorMessage ||
                        "Magic Hour API сообщил об ошибке рендеринга. Потраченные кредиты автоматически возвращаются провайдером."}
                    </div>
                  )}

                  {/* Active rendering placeholder */}
                  {(selectedJob.status === "queued" || selectedJob.status === "rendering") && (
                    <div className="aspect-video rounded-xl border border-[#FF1010]/30 bg-[#040406] flex flex-col items-center justify-center gap-3 p-6 text-center">
                      <Loader2 className="w-7 h-7 text-[#FF3535] animate-spin" />
                      <div className="space-y-1">
                        <p className="text-xs font-medium text-white">
                          {selectedJob.status === "queued"
                            ? "Задача поставлена в очередь Magic Hour..."
                            : "Идёт рендеринг видеопотока..."}
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          Статус проверяется автоматически каждые 3.5 секунды
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Completed MP4 Video Player */}
                  {selectedJob.status === "complete" && selectedJob.videoProxyUrl && (
                    <div className="space-y-3">
                      <div className="rounded-xl overflow-hidden border border-[#FF1010]/40 bg-black">
                        <video
                          ref={videoPlayerRef}
                          key={selectedJob.id}
                          src={selectedJob.videoProxyUrl}
                          controls
                          playsInline
                          preload="metadata"
                          onPlay={() => {
                            if (
                              (selectedJob.narrationEnabled || narrationEnabled) &&
                              activeNarrationScript
                            ) {
                              handleSpeakNarration(activeNarrationScript);
                            }
                          }}
                          onPause={handleStopNarration}
                          onEnded={handleStopNarration}
                          className="w-full max-h-[380px] bg-black"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={`${selectedJob.videoProxyUrl}?download=1`}
                          download={`mrx-video-${selectedJob.id}.mp4`}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#990000] via-[#cc0000] to-[#FF1010] hover:from-[#cc0000] hover:to-[#FF3535] text-xs font-display font-bold tracking-wider text-white shadow-[0_0_20px_rgba(255,16,16,0.35)] transition-all whitespace-nowrap cursor-pointer"
                        >
                          <Download className="w-4 h-4" />
                          <span>DOWNLOAD MP4 · СКАЧАТЬ MP4</span>
                        </a>

                        {activeNarrationScript && (
                          <button
                            type="button"
                            onClick={() =>
                              isSpeakingNarration
                                ? handleStopNarration()
                                : handleSpeakNarration(activeNarrationScript)
                            }
                            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-white/12 bg-white/[0.04] hover:bg-white/[0.09] text-xs text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            {isSpeakingNarration ? (
                              <>
                                <VolumeX className="w-3.5 h-3.5 text-[#FF3535]" />
                                <span>Стоп озвучки</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="w-3.5 h-3.5 text-[#FF3535]" />
                                <span>Озвучить голосом MRX</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Saved Generation History */}
            <div className="rounded-xl border border-white/[0.08] bg-[#07070b] p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#FF3535]" />
                  <h3 className="font-display text-sm font-semibold tracking-wider text-white">
                    ИСТОРИЯ ГЕНЕРАЦИЙ ({history.length})
                  </h3>
                </div>
                {history.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="text-[11px] text-zinc-400 hover:text-[#FF3535] transition-colors cursor-pointer"
                  >
                    Очистить всё
                  </button>
                )}
              </div>

              {history.length === 0 ? (
                <p className="text-xs text-zinc-500 py-3">
                  История пуста. Все запущенные и готовые видеопроекты сохраняются здесь локально.
                </p>
              ) : (
                <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                  {history.map((job) => {
                    const isSelected = selectedJob?.id === job.id;
                    return (
                      <div
                        key={job.id}
                        className={`rounded-lg border p-3 transition-colors ${
                          isSelected
                            ? "border-[#FF1010]/60 bg-[#FF1010]/10"
                            : "border-white/[0.07] bg-[#040406] hover:border-white/15"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedJobId(job.id)}
                            className="flex-1 min-w-0 text-left space-y-1 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-semibold text-white">
                                {job.mode === "image_to_video" ? "Фото → Видео" : "Текст → Видео"}
                              </span>
                              <span className="text-zinc-500">·</span>
                              <span
                                className={
                                  job.status === "complete"
                                    ? "text-emerald-400"
                                    : job.status === "error" || job.status === "canceled"
                                    ? "text-[#FF3535]"
                                    : "text-amber-300"
                                }
                              >
                                {statusLabelRu(job.status)}
                              </span>
                              <span className="ml-auto text-[11px] font-mono tabular-nums text-zinc-500 shrink-0">
                                {formatDateTimeRu(job.createdAt)}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-300 line-clamp-2">{job.prompt}</p>
                            <p className="text-[11px] font-mono tabular-nums text-zinc-500">
                              {job.modelId} · {job.durationSeconds}с · {job.resolution}
                            </p>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleReuseJobPrompt(job)}
                              title="Повторить параметры в редакторе"
                              className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteHistoryItem(job.id)}
                              title="Удалить запись"
                              className="p-1.5 rounded-md text-zinc-500 hover:text-[#FF3535] hover:bg-white/[0.08] cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Explicit Paid Request Confirmation Modal */}
      {confirmModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-xl border border-[#FF1010]/55 bg-[#0a0a0f] p-5 space-y-4 shadow-[0_0_50px_rgba(255,16,16,0.2)]">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#FF3535] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 className="font-display text-base font-bold text-white">
                  Подтверждение платного / кредитного запроса
                </h3>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Запрос отправит реальную задачу в Magic Hour API и спишет расчётное количество кредитов.
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.08] bg-[#040406] p-3 space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400">Режим:</span>
                <span className="text-white font-medium">
                  {mode === "image_to_video" ? "Фото → Видео" : "Текст → Видео"}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400">Модель:</span>
                <span className="text-white font-mono">{modelId}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-400">Параметры:</span>
                <span className="text-white font-mono tabular-nums">
                  {durationSeconds}с · {resolution}
                  {mode === "text_to_video" ? ` · ${aspectRatio}` : ""}
                </span>
              </div>
              {estimate && (
                <div className="flex justify-between gap-2 pt-1.5 border-t border-white/[0.08]">
                  <span className="text-zinc-300 font-medium">Оценка расхода:</span>
                  <span className="text-[#FF3535] font-mono tabular-nums font-semibold">
                    {estimate.estimatedCredits} кредитов ({estimate.estimatedUsdApprox})
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-white/10 text-xs font-medium text-zinc-300 hover:bg-white/[0.06] cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmGenerate()}
                className="px-4 py-2 rounded-lg bg-[#FF1010] hover:bg-[#FF3535] text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                Подтвердить и создать
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
