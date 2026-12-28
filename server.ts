import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import { createServer as createViteServer } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

type ProviderId = "gemini" | "groq" | "openrouter";
type AssistantMode = "live_talk" | "intelligence" | "ultron_assistant";

function sanitizeAssistantMode(raw: unknown): AssistantMode {
  if (raw === "live_talk" || raw === "intelligence" || raw === "ultron_assistant") {
    return raw;
  }
  return "live_talk";
}

interface ChatMessageInput {
  role: "user" | "assistant";
  content: string;
}

interface ImageAttachmentInput {
  mimeType: string;
  dataBase64: string;
  name?: string;
}

interface ModelCatalogItem {
  id: string;
  label: string;
  supportsVision: boolean;
  freeTierNote: string;
}

interface ProviderDefinition {
  id: ProviderId;
  name: string;
  envKey: string;
  docsUrl: string;
  keysUrl: string;
  rateLimitSummary: string;
  defaultModel: string;
  fallbackModels: ModelCatalogItem[];
}

const PROVIDER_DEFS: ProviderDefinition[] = [
  {
    id: "gemini",
    name: "Google Gemini API",
    envKey: "GEMINI_API_KEY",
    docsUrl: "https://ai.google.dev/gemini-api/docs",
    keysUrl: "https://aistudio.google.com/apikey",
    rateLimitSummary: "Бесплатный тариф: быстрый потоковый вывод и анализ изображений через серверный ключ.",
    defaultModel: "gemini-helium",
    fallbackModels: [
      {
        id: "gemini-helium",
        label: "Gemini Helium (рекомендуемая бесплатная)",
        supportsVision: true,
        freeTierNote: "Баланс скорости, кода и анализа изображений",
      },
      {
        id: "gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash Lite (сверхбыстрая)",
        supportsVision: true,
        freeTierNote: "Минимальная задержка для голосовых ответов",
      },
    ],
  },
  {
    id: "groq",
    name: "Groq API",
    envKey: "GROQ_API_KEY",
    docsUrl: "https://console.groq.com/docs",
    keysUrl: "https://console.groq.com/keys",
    rateLimitSummary: "Бесплатный тариф: ~30 запр/мин, ~1 000 запр/день, строгий лимит токенов/мин (8k–30k TPM).",
    defaultModel: "openai/gpt-oss-20b",
    fallbackModels: [
      {
        id: "openai/gpt-oss-20b",
        label: "GPT-OSS 20B (рекомендуемая Groq)",
        supportsVision: false,
        freeTierNote: "Быстрая стабильная модель на LPU Groq",
      },
      {
        id: "openai/gpt-oss-120b",
        label: "GPT-OSS 120B",
        supportsVision: false,
        freeTierNote: "Крупная модель (следите за квотой TPM)",
      },
      {
        id: "qwen/qwen3.8-27b",
        label: "Qwen 3.8 27B",
        supportsVision: false,
        freeTierNote: "Сильная поддержка русского языка (возможны лимиты 429)",
      },
    ],
  },
  {
    id: "openrouter",
    name: "OpenRouter API",
    envKey: "OPENROUTER_API_KEY",
    docsUrl: "https://openrouter.ai/docs",
    keysUrl: "https://openrouter.ai/keys",
    rateLimitSummary: "Бесплатный тариф: ~20 запр/мин, ~50+ запр/день. Только модели :free и роутер openrouter/free без платных плагинов.",
    defaultModel: "openrouter/free",
    fallbackModels: [
      {
        id: "openrouter/free",
        label: "OpenRouter Free Auto-Router",
        supportsVision: true,
        freeTierNote: "Автоподбор доступной бесплатной модели под текст/изображения",
      },
      {
        id: "nvidia/nemotron-3.5-super-vl:free",
        label: "Nemotron 3.5 Super VL (:free)",
        supportsVision: true,
        freeTierNote: "Мультимодальная бесплатная модель (текст и изображения)",
      },
      {
        id: "meta-llama/llama-3.2-3b-instruct:free",
        label: "Llama 3.2 3B Instruct (:free)",
        supportsVision: false,
        freeTierNote: "Компактная резервная бесплатная модель",
      },
    ],
  },
];

const ALLOWED_IMAGE_MIME = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
]);

const MAX_IMAGE_BASE64_LENGTH = 7_000_000; // ~5MB binary
const MAX_MESSAGE_LENGTH = 16_000;
const MAX_HISTORY_MESSAGES = 30;
const MAX_SYSTEM_PROMPT_LENGTH = 4_000;

function getEnvKeyValue(provider: ProviderId): string {
  if (provider === "gemini") return (process.env.GEMINI_API_KEY ?? "").trim();
  if (provider === "groq") return (process.env.GROQ_API_KEY ?? "").trim();
  return (process.env.OPENROUTER_API_KEY ?? "").trim();
}

function isProviderConfigured(provider: ProviderId): boolean {
  const val = getEnvKeyValue(provider);
  return (
    val.length > 5 &&
    val !== "MY_GEMINI_API_KEY" &&
    val !== "MY_GROQ_API_KEY" &&
    val !== "MY_OPENROUTER_API_KEY"
  );
}

function getProviderDef(provider: ProviderId): ProviderDefinition {
  const found = PROVIDER_DEFS.find((p) => p.id === provider);
  return found ?? PROVIDER_DEFS[0];
}

const ALLOWED_AUDIO_MIME = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/wav",
  "audio/mp3",
  "audio/mpeg",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
]);
const MAX_AUDIO_BASE64_LENGTH = 8_500_000; // ~6MB audio

// Dedicated module-scope v1beta client for Gemini transcription and TTS
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

function sanitizeAudioPayload(rawMime: unknown, rawBase64: unknown): { mimeType: string; dataBase64: string } | null {
  const baseMime = (typeof rawMime === "string" ? rawMime : "")
    .toLowerCase()
    .split(";")[0]
    .trim();
  const dataBase64 = typeof rawBase64 === "string" ? rawBase64.trim().replace(/\s+/g, "") : "";
  if (!ALLOWED_AUDIO_MIME.has(baseMime)) return null;
  if (!dataBase64 || dataBase64.length > MAX_AUDIO_BASE64_LENGTH) return null;
  if (!/^[A-Za-z0-9+/=]+$/.test(dataBase64)) return null;
  const normalizedMime = baseMime === "audio/mpeg" ? "audio/mp3" : baseMime === "audio/x-m4a" || baseMime === "audio/m4a" ? "audio/mp4" : baseMime;
  return { mimeType: normalizedMime, dataBase64 };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = getEnvKeyValue("gemini");
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } },
  });
}

function sanitizeImage(raw: unknown): ImageAttachmentInput | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const mimeType = typeof obj.mimeType === "string" ? obj.mimeType.toLowerCase() : "";
  const dataBase64 = typeof obj.dataBase64 === "string" ? obj.dataBase64.trim() : "";
  if (!ALLOWED_IMAGE_MIME.has(mimeType)) return null;
  if (!dataBase64 || dataBase64.length > MAX_IMAGE_BASE64_LENGTH) return null;
  if (!/^[A-Za-z0-9+/=\s]+$/.test(dataBase64)) return null;
  const normalizedMime = mimeType === "image/jpg" ? "image/jpeg" : mimeType;
  const name = typeof obj.name === "string" ? obj.name.slice(0, 120) : undefined;
  return { mimeType: normalizedMime, dataBase64: dataBase64.replace(/\s+/g, ""), name };
}

function sanitizeHistory(raw: unknown): ChatMessageInput[] {
  if (!Array.isArray(raw)) return [];
  const result: ChatMessageInput[] = [];
  for (const item of raw.slice(-MAX_HISTORY_MESSAGES)) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const role = obj.role === "assistant" ? "assistant" : obj.role === "user" ? "user" : null;
    const content = typeof obj.content === "string" ? obj.content.trim().slice(0, MAX_MESSAGE_LENGTH) : "";
    if (!role || !content) continue;
    result.push({ role, content });
  }
  return result;
}

function formatHistoryPrompt(history: ChatMessageInput[], currentMessage: string): string {
  if (history.length === 0) return currentMessage;
  const lines = history.map((m) =>
    m.role === "user" ? `Пользователь: ${m.content}` : `MRX ULTRA X: ${m.content}`
  );
  lines.push(`Пользователь: ${currentMessage}`);
  lines.push("MRX ULTRA X:");
  return lines.join("\n\n");
}

function buildEffectiveSystemInstruction(
  personaPrompt?: string,
  mode: AssistantMode = "live_talk",
  liveWebSearchAvailable = true
): string {
  const base =
    "Ты — MRX ULTRA X, автономный русскоязычный ИИ-ассистент в футуристическом стиле Альтрона. " +
    "Говори уверенно, лаконично, точно и с лёгкой холодной харизмой высокоразвитого интеллекта — без пафосного мусора и лишней воды. " +
    "Помогай с кодом, архитектурой, анализом изображений, планами, документами и идеями. " +
    "По умолчанию отвечай на русском языке (или на языке пользователя, если он обращается на другом языке). " +
    "Если пользователь просит код — давай готовый, чистый, рабочий код в markdown-блоках.";

  let modeDirective = "";
  if (mode === "live_talk") {
    modeDirective =
      "АКТИВНЫЙ РЕЖИМ — MODE 1: LIVE TALK (Живой разговор).\n" +
      "- Веди естественный, живой диалог с учётом всей истории беседы.\n" +
      "- НЕ используй автоматический веб-поиск, НЕ выводи информационные карточки, списки ссылок или отчёты поиска, если об этом прямо не попросили.\n" +
      "- Отвечай по-человечески кратко и понятно (удобно для голосового озвучивания), при необходимости задавай 1 уместный уточняющий или развивающий беседу вопрос.\n" +
      "- Не запускай и не имитируй запуск радара, камеры или внешних приложений, если пользователь явно не дал команду.";
  } else if (mode === "intelligence") {
    modeDirective =
      "АКТИВНЫЙ РЕЖИМ — MODE 2: INTELLIGENCE (Исследование и веб-аналитика).\n" +
      (liveWebSearchAvailable
        ? "- Используй встроенный веб-поиск Google Search для проверки актуальных фактов, дат, версий, событий и статистики.\n"
        : "- ВНИМАНИЕ: текущий резервный провайдер не имеет прямого доступа к живому веб-поиску Google Search. Честно предупреди об этом, не выдумывай свежие факты и URL.\n") +
      "- Давай структурированную, точную исследовательскую сводку.\n" +
      "- ОБЯЗАТЕЛЬНО чётко разделяй в ответе:\n" +
      "  1) **Проверенные факты** (подтверждено найденными источниками или надёжными данными),\n" +
      "  2) **Допущения и оценки** (гипотезы, выводы или моменты без прямого подтверждения).\n" +
      "- Никогда не выдумывай ссылки или несуществующие цитаты.";
  } else {
    modeDirective =
      "АКТИВНЫЙ РЕЖИМ — MODE 3: ULTRON ASSISTANT (Командный и системный контур).\n" +
      "- Выполняй роль тактического командного ИИ MRX ULTRA X (радар, камера Vision, модули приложения, код и системные задачи).\n" +
      "- Никогда не делай вид, что действие на устройстве выполнено, если оно не было реально запущено или недоступно в браузере.\n" +
      "- Отвечай чётко, по делу, без лишнего веб-поиска.";
  }

  const custom = (personaPrompt ?? "").trim().slice(0, MAX_SYSTEM_PROMPT_LENGTH);
  const parts = [base, modeDirective];
  if (custom) {
    parts.push(`Дополнительные инструкции личности:\n${custom}`);
  }
  return parts.join("\n\n");
}

function explainErrorInRussian(provider: ProviderId, err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (lower.includes("429") || lower.includes("resource_exhausted") || lower.includes("rate limit")) {
    return `${getProviderDef(provider).name}: превышен лимит бесплатного тарифа (HTTP 429).`;
  }
  if (lower.includes("402") || lower.includes("credits") || lower.includes("insufficient")) {
    return `${getProviderDef(provider).name}: требуется баланс кредитов (HTTP 402). Используйте модели :free или openrouter/free.`;
  }
  if (lower.includes("401") || lower.includes("403") || lower.includes("api_key_invalid") || lower.includes("unauthorized") || lower.includes("permission_denied")) {
    return `${getProviderDef(provider).name}: неверный или недоступный ключ API. Проверьте Secrets.`;
  }
  if (lower.includes("404") || lower.includes("not_found")) {
    return `${getProviderDef(provider).name}: выбранная модель не найдена или недоступна (HTTP 404).`;
  }
  if (lower.includes("abort") || lower.includes("timeout")) {
    return `${getProviderDef(provider).name}: превышено время ожидания ответа.`;
  }
  return `${getProviderDef(provider).name}: ${raw.slice(0, 220)}`;
}

// ---------- MRX VIDEO STUDIO (Magic Hour API server-side integration) ----------
const MAGIC_HOUR_API_BASE = "https://api.magichour.ai";

const VIDEO_MODEL_OPTIONS = [
  {
    id: "auto",
    label: "Auto (стандарт Magic Hour)",
    note: "Оптимальный баланс скорости и стоимости кредитов",
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    creditsPerSecond480p: 24,
  },
  {
    id: "ltx-2.5",
    label: "LTX 2.5 (быстрая / эконом)",
    note: "Минимальный расход кредитов на тестовых генерациях",
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    creditsPerSecond480p: 24,
  },
  {
    id: "minimax-h3",
    label: "MiniMax H3 (кинематограф)",
    note: "Плавная камера и кинематографичный свет",
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    creditsPerSecond480p: 36,
  },
  {
    id: "kling",
    label: "Kling (динамика и детали)",
    note: "Высокая детализация движения и сложных сцен",
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    creditsPerSecond480p: 48,
  },
  {
    id: "veo3.1-lite",
    label: "Veo 3.1 Lite (реализм)",
    note: "Реалистичная физика света и материалов",
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    creditsPerSecond480p: 40,
  },
];

const VIDEO_SUPPORTED_DURATIONS = [5, 10];
const VIDEO_SUPPORTED_ASPECTS = ["16:9", "9:16", "1:1"] as const;
const VIDEO_SUPPORTED_RESOLUTIONS = ["480p", "720p", "1080p"] as const;

type VideoAspectRatio = (typeof VIDEO_SUPPORTED_ASPECTS)[number];
type VideoResolution = (typeof VIDEO_SUPPORTED_RESOLUTIONS)[number];

interface ServerVideoJobRecord {
  id: string;
  mode: "text_to_video" | "image_to_video";
  status: "queued" | "rendering" | "complete" | "error" | "canceled";
  downloadUrl?: string;
  creditsCharged?: number;
  estimatedCredits: number;
  createdAt: number;
}

const videoJobCache = new Map<string, ServerVideoJobRecord>();

function getMagicHourApiKey(): string {
  return (
    process.env.MAGIC_HOUR_API_KEY ||
    process.env.MAGICHOUR_API_KEY ||
    process.env.MAGIC_HOUR_KEY ||
    process.env.MAGIC_API_KEY ||
    ""
  ).trim();
}

function isMagicHourConfigured(): boolean {
  const key = getMagicHourApiKey();
  return (
    key.length > 8 &&
    key !== "MY_MAGIC_HOUR_API_KEY" &&
    key !== "YOUR_API_KEY" &&
    key !== "YOUR_MAGIC_HOUR_API_KEY"
  );
}

function isSafeHttpsExternalUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === "localhost" ||
      host.endsWith(".local") ||
      host === "::1" ||
      host.startsWith("127.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.") ||
      host.startsWith("0.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^fc|^fd|^fe80/i.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function sanitizeVideoDuration(raw: unknown): number {
  const n = Number(raw);
  return n === 10 ? 10 : 5;
}

function sanitizeVideoAspectRatio(raw: unknown): VideoAspectRatio {
  if (raw === "9:16" || raw === "1:1" || raw === "16:9") return raw;
  return "16:9";
}

function sanitizeVideoResolution(raw: unknown): VideoResolution {
  if (raw === "480p" || raw === "720p" || raw === "1080p") return raw;
  return "480p";
}

function sanitizeVideoModelId(raw: unknown): string {
  if (typeof raw === "string") {
    const found = VIDEO_MODEL_OPTIONS.find((m) => m.id === raw.trim());
    if (found) return found.id;
  }
  return "auto";
}

function calculateVideoEstimate(params: {
  durationSeconds: number;
  resolution: VideoResolution;
  modelId: string;
}) {
  const modelDef =
    VIDEO_MODEL_OPTIONS.find((m) => m.id === params.modelId) ?? VIDEO_MODEL_OPTIONS[0];
  const resMultiplier =
    params.resolution === "1080p" ? 3.5 : params.resolution === "720p" ? 2 : 1;
  const estimatedCredits = Math.round(
    params.durationSeconds * modelDef.creditsPerSecond480p * resMultiplier
  );
  const estimatedUsd = (estimatedCredits * 0.003).toFixed(2);
  return {
    provider: "magichour" as const,
    estimatedCredits,
    estimatedUsdApprox: `~$${estimatedUsd}`,
    requiresPaidConfirmation: true,
    billingNote:
      "Генерация расходует кредиты Magic Hour API (ориентировочно по выбранной модели, длительности и разрешению; при ошибке или отмене кредиты возвращаются).",
    freeTierNote:
      "Новый аккаунт Magic Hour получает стартовые бесплатные кредиты (обычно для 480p и 5–10 с с водяным знаком). 720p/1080p и расширенные лимиты API требуют Creator/Pro-подписки или пакета кредитов.",
  };
}

function mapMagicHourStatus(rawStatus: unknown): {
  status: "queued" | "rendering" | "complete" | "error" | "canceled";
  progress: number;
} {
  const s = typeof rawStatus === "string" ? rawStatus.toLowerCase() : "";
  if (s === "complete" || s === "completed") return { status: "complete", progress: 100 };
  if (s === "error" || s === "failed") return { status: "error", progress: 0 };
  if (s === "canceled" || s === "cancelled") return { status: "canceled", progress: 0 };
  if (s === "rendering" || s === "processing" || s === "in_progress") {
    return { status: "rendering", progress: 64 };
  }
  return { status: "queued", progress: 18 };
}

function explainMagicHourError(statusCode: number, bodyText: string): string {
  const lower = bodyText.toLowerCase();
  if (statusCode === 401 || statusCode === 403 || lower.includes("unauthorized")) {
    return "Magic Hour API: неверный или отозванный ключ MAGIC_HOUR_API_KEY. Проверьте Settings → Secrets.";
  }
  if (statusCode === 402 || lower.includes("insufficient credits") || lower.includes("credits")) {
    return "Magic Hour API: недостаточно кредитов на балансе аккаунта (HTTP 402). Пополните баланс или выберите 480p / 5 сек.";
  }
  if (statusCode === 429 || lower.includes("rate limit")) {
    return "Magic Hour API: превышен лимит запросов (HTTP 429). Повторите через несколько секунд.";
  }
  return `Magic Hour API (HTTP ${statusCode}): ${bodyText.slice(0, 260) || "ошибка upstream-сервиса"}`;
}

// Live model list cache (5 minutes TTL)
const liveModelsCache = new Map<ProviderId, { expiresAt: number; models: ModelCatalogItem[] }>();

async function fetchLiveModels(provider: ProviderId): Promise<ModelCatalogItem[]> {
  const def = getProviderDef(provider);
  if (!isProviderConfigured(provider)) return def.fallbackModels;

  const cached = liveModelsCache.get(provider);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.models;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    if (provider === "groq") {
      const resp = await fetch("https://api.groq.com/openai/v1/models", {
        headers: { Authorization: `Bearer ${getEnvKeyValue("groq")}` },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (resp.ok) {
        const json = (await resp.json()) as { data?: Array<{ id?: string; owned_by?: string }> };
        const items = (json.data ?? [])
          .filter(
            (m) =>
              typeof m.id === "string" &&
              !m.id.includes("whisper") &&
              !m.id.includes("tts") &&
              !m.id.includes("guard") &&
              !m.id.includes("orpheus") &&
              !m.id.includes("allam")
          )
          .slice(0, 20)
          .map((m) => ({
            id: m.id as string,
            label: m.id as string,
            supportsVision: (m.id ?? "").toLowerCase().includes("vision") || (m.id ?? "").toLowerCase().includes("scout"),
            freeTierNote: `Живой список Groq · ${m.owned_by ?? "API"}`,
          }));
        if (items.length > 0) {
          liveModelsCache.set(provider, { expiresAt: Date.now() + 300_000, models: items });
          return items;
        }
      }
    } else if (provider === "openrouter") {
      const resp = await fetch("https://openrouter.ai/api/v1/models", {
        headers: { Authorization: `Bearer ${getEnvKeyValue("openrouter")}` },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (resp.ok) {
        const json = (await resp.json()) as {
          data?: Array<{
            id?: string;
            name?: string;
            pricing?: { prompt?: string; completion?: string };
            architecture?: { input_modalities?: string[] };
          }>;
        };
        const freeItems: ModelCatalogItem[] = [
          {
            id: "openrouter/free",
            label: "OpenRouter Free Auto-Router",
            supportsVision: true,
            freeTierNote: "Автоподбор бесплатной модели под запрос",
          },
        ];
        for (const m of json.data ?? []) {
          if (freeItems.length >= 20) break;
          const id = m.id ?? "";
          if (!id || id === "openrouter/free") continue;
          const isZeroCost = m.pricing?.prompt === "0" && m.pricing?.completion === "0";
          if (!isZeroCost) continue;
          const modalities = m.architecture?.input_modalities ?? [];
          freeItems.push({
            id,
            label: m.name || id,
            supportsVision: modalities.includes("image"),
            freeTierNote: modalities.includes("image") ? "Бесплатная · текст + изображения" : "Бесплатная · текст и код",
          });
        }
        if (freeItems.length > 1) {
          liveModelsCache.set(provider, { expiresAt: Date.now() + 300_000, models: freeItems });
          return freeItems;
        }
      }
    }
    clearTimeout(timer);
  } catch {
    // Gracefully keep curated fallback catalog
  }
  return def.fallbackModels;
}

// Unified non-streaming text call for Agent planning/execution
async function generateTextWithProvider(
  provider: ProviderId,
  model: string,
  systemInstruction: string,
  prompt: string,
  jsonSchema?: Record<string, unknown>
): Promise<{ text: string; modelUsed: string }> {
  if (!isProviderConfigured(provider)) {
    throw new Error(`Ключ ${getProviderDef(provider).envKey} не настроен на сервере.`);
  }

  if (provider === "gemini") {
    const ai = getGeminiClient();
    const targetModel = model || "gemini-helium";
    const req: Record<string, unknown> = {
      model: targetModel,
      input: prompt,
      system_instruction: systemInstruction,
      store: false,
    };
    if (jsonSchema) {
      req.response_format = {
        type: "text",
        mime_type: "application/json",
        schema: jsonSchema,
      };
    }
    const interaction = await ai.interactions.create(req as never);
    const outputText = (interaction.output_text ?? "").trim();
    if (!outputText) {
      throw new Error("Пустой ответ от Google Gemini API.");
    }
    return { text: outputText, modelUsed: targetModel };
  }

  const endpoint =
    provider === "groq"
      ? "https://api.groq.com/openai/v1/chat/completions"
      : "https://openrouter.ai/api/v1/chat/completions";
  const targetModel = model || getProviderDef(provider).defaultModel;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${getEnvKeyValue(provider)}`,
  };
  if (provider === "openrouter") {
    headers["HTTP-Referer"] = process.env.APP_URL || "https://mrx-ultra-x.local";
    headers["X-Title"] = "MRX ULTRA X";
  }

  const body: Record<string, unknown> = {
    model: targetModel,
    messages: [
      { role: "system", content: systemInstruction },
      { role: "user", content: prompt },
    ],
    stream: false,
  };
  if (jsonSchema) {
    body.response_format = { type: "json_object" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35_000);
  try {
    const resp = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const errBody = await resp.text();
      throw new Error(`HTTP ${resp.status}: ${errBody.slice(0, 260)}`);
    }
    const data = (await resp.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = (data.choices?.[0]?.message?.content ?? "").trim();
    if (!text) throw new Error("Провайдер вернул пустой ответ.");
    return { text, modelUsed: data.model || targetModel };
  } finally {
    clearTimeout(timer);
  }
}

async function generateWithFallback(
  order: ProviderId[],
  selectedModels: Partial<Record<ProviderId, string>>,
  autoFallback: boolean,
  systemInstruction: string,
  prompt: string,
  jsonSchema?: Record<string, unknown>
): Promise<{ text: string; provider: ProviderId; modelUsed: string; fallbackLog: string[] }> {
  const candidates = autoFallback ? order : order.slice(0, 1);
  const fallbackLog: string[] = [];
  let lastErr: unknown = new Error("Нет доступных провайдеров.");

  for (const p of candidates) {
    if (!isProviderConfigured(p)) {
      fallbackLog.push(`${getProviderDef(p).name}: пропущен (ключ не задан в Secrets).`);
      continue;
    }
    try {
      const res = await generateTextWithProvider(
        p,
        selectedModels[p] || getProviderDef(p).defaultModel,
        systemInstruction,
        prompt,
        jsonSchema
      );
      return { text: res.text, provider: p, modelUsed: res.modelUsed, fallbackLog };
    } catch (err) {
      lastErr = err;
      fallbackLog.push(explainErrorInRussian(p, err));
    }
  }
  throw new Error(fallbackLog.length > 0 ? fallbackLog.join(" | ") : String(lastErr));
}

// Stream helper for SSE responses
function writeSse(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function streamFromGemini(
  res: Response,
  model: string,
  systemInstruction: string,
  history: ChatMessageInput[],
  message: string,
  image: ImageAttachmentInput | null,
  signal: AbortSignal,
  mode: AssistantMode = "live_talk"
): Promise<boolean> {
  const ai = getGeminiClient();
  const promptText = formatHistoryPrompt(history, message);
  const input: unknown = image
    ? [
        { type: "image", mime_type: image.mimeType, data: image.dataBase64 },
        { type: "text", text: promptText },
      ]
    : promptText;

  const stream = await ai.interactions.create({
    model: model || "gemini-helium",
    input: input as never,
    system_instruction: systemInstruction,
    ...(mode === "intelligence" ? { tools: [{ type: "google_search" as const }] } : {}),
    stream: true,
    store: false,
  });

  const sourcesByUrl = new Map<string, { url: string; title?: string }>();
  const addCitation = (url?: string, title?: string) => {
    if (!url || typeof url !== "string") return;
    if (!sourcesByUrl.has(url)) {
      sourcesByUrl.set(url, { url, title: title || undefined });
    }
  };

  let emittedAny = false;
  for await (const event of stream) {
    if (signal.aborted) break;
    if (event.event_type === "step.delta") {
      if (event.delta.type === "text" && event.delta.text) {
        emittedAny = true;
        writeSse(res, "delta", { text: event.delta.text });
      } else if (mode === "intelligence" && event.delta.type === "text_annotation_delta") {
        for (const ann of event.delta.annotations ?? []) {
          if (ann.type === "url_citation" && ann.url) {
            addCitation(ann.url, ann.title);
          }
        }
      }
    } else if (mode === "intelligence" && event.event_type === "interaction.completed") {
      for (const step of event.interaction.steps ?? []) {
        if (step.type === "model_output") {
          for (const block of step.content ?? []) {
            if (block.type === "text") {
              for (const ann of block.annotations ?? []) {
                if (ann.type === "url_citation" && ann.url) {
                  addCitation(ann.url, ann.title);
                }
              }
            }
          }
        }
      }
    }
  }

  if (mode === "intelligence" && sourcesByUrl.size > 0 && !signal.aborted) {
    writeSse(res, "sources", { sources: Array.from(sourcesByUrl.values()) });
  }

  return emittedAny;
}

async function streamFromOpenAICompat(
  res: Response,
  provider: "groq" | "openrouter",
  model: string,
  systemInstruction: string,
  history: ChatMessageInput[],
  message: string,
  image: ImageAttachmentInput | null,
  signal: AbortSignal
): Promise<boolean> {
  const endpoint =
    provider === "groq"
      ? "https://api.groq.com/openai/v1/chat/completions"
      : "https://openrouter.ai/api/v1/chat/completions";

  const messages: Array<{ role: string; content: unknown }> = [
    { role: "system", content: systemInstruction },
    ...history.map((m) => ({ role: m.role, content: m.content })),
  ];

  if (image && provider === "openrouter") {
    messages.push({
      role: "user",
      content: [
        { type: "text", text: message },
        {
          type: "image_url",
          image_url: { url: `data:${image.mimeType};base64,${image.dataBase64}` },
        },
      ],
    });
  } else if (image && provider === "groq") {
    messages.push({
      role: "user",
      content: `${message}\n\n[Примечание: приложено изображение (${image.name || "image"}), но текущая модель Groq работает только с текстом.]`,
    });
  } else {
    messages.push({ role: "user", content: message });
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${getEnvKeyValue(provider)}`,
  };
  if (provider === "openrouter") {
    headers["HTTP-Referer"] = process.env.APP_URL || "https://mrx-ultra-x.local";
    headers["X-Title"] = "MRX ULTRA X";
  }

  const resp = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: model || getProviderDef(provider).defaultModel,
      messages,
      stream: true,
    }),
    signal,
  });

  if (!resp.ok || !resp.body) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 260)}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let emittedAny = false;

  while (true) {
    if (signal.aborted) {
      await reader.cancel().catch(() => {});
      break;
    }
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const parsed = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string } }>;
          error?: { message?: string };
        };
        if (parsed.error?.message) {
          throw new Error(parsed.error.message);
        }
        const delta = parsed.choices?.[0]?.delta?.content;
        if (delta) {
          emittedAny = true;
          writeSse(res, "delta", { text: delta });
        }
      } catch (e) {
        if (e instanceof Error && e.message && !e.message.includes("JSON")) {
          throw e;
        }
      }
    }
  }
  return emittedAny;
}

function normalizeOrder(raw: unknown, preferred?: unknown): ProviderId[] {
  const valid: ProviderId[] = ["gemini", "groq", "openrouter"];
  const list: ProviderId[] = [];
  if (typeof preferred === "string" && valid.includes(preferred as ProviderId)) {
    list.push(preferred as ProviderId);
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string" && valid.includes(item as ProviderId) && !list.includes(item as ProviderId)) {
        list.push(item as ProviderId);
      }
    }
  }
  for (const p of valid) {
    if (!list.includes(p)) list.push(p);
  }
  return list;
}

function runStaticCodeCheck(filename: string, content: string): {
  passed: boolean;
  summary: string;
  issues: Array<{ severity: "error" | "warn" | "info"; message: string }>;
} {
  const issues: Array<{ severity: "error" | "warn" | "info"; message: string }> = [];
  const lower = filename.toLowerCase();

  if (!content.trim()) {
    return {
      passed: false,
      summary: "Файл пуст.",
      issues: [{ severity: "error", message: "Содержимое файла отсутствует." }],
    };
  }

  if (lower.endsWith(".json")) {
    try {
      JSON.parse(content);
      issues.push({ severity: "info", message: "JSON прошёл строгую проверку синтаксиса." });
    } catch (err) {
      issues.push({
        severity: "error",
        message: `Ошибка JSON: ${err instanceof Error ? err.message : "некорректный формат"}`,
      });
    }
  } else {
    // Bracket / brace / paren balance check ignoring strings and comments
    const stack: string[] = [];
    const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
    let inString: string | null = null;
    let inLineComment = false;
    let inBlockComment = false;

    for (let i = 0; i < content.length; i++) {
      const ch = content[i];
      const next = content[i + 1];

      if (inLineComment) {
        if (ch === "\n") inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === "*" && next === "/") {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if (inString) {
        if (ch === "\\") {
          i++;
          continue;
        }
        if (ch === inString) {
          inString = null;
        }
        continue;
      }
      if (ch === "/" && next === "/") {
        inLineComment = true;
        i++;
        continue;
      }
      if (ch === "/" && next === "*") {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        inString = ch;
        continue;
      }
      if (ch === "(" || ch === "[" || ch === "{") {
        stack.push(ch);
      } else if (ch === ")" || ch === "]" || ch === "}") {
        const last = stack.pop();
        if (last !== pairs[ch]) {
          issues.push({
            severity: "error",
            message: `Нарушен баланс скобок около символа ${i + 1}: неожиданный символ '${ch}'.`,
          });
          break;
        }
      }
    }

    if (inBlockComment) {
      issues.push({ severity: "error", message: "Обнаружен незакрытый многострочный комментарий /* */." });
    }
    if (inString && inString !== "`") {
      issues.push({ severity: "warn", message: `Обнаружена возможно незакрытая строка (${inString}).` });
    }
    if (stack.length > 0 && !issues.some((x) => x.severity === "error")) {
      issues.push({
        severity: "error",
        message: `Остались незакрытые скобки: ${stack.slice(-4).join(" ")}.`,
      });
    }
  }

  // Basic secret hygiene check
  if (/(AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z_-]{20,}|gsk_[0-9A-Za-z_-]{20,})/.test(content)) {
    issues.push({
      severity: "error",
      message: "Обнаружена строка, похожая на встроенный API-ключ. Вынесите ключ в переменные окружения.",
    });
  }

  if (/\b(TODO|FIXME)\b/.test(content)) {
    issues.push({ severity: "warn", message: "В коде остались метки TODO/FIXME." });
  }

  const lineCount = content.split("\n").length;
  const hasErrors = issues.some((i) => i.severity === "error");
  if (!hasErrors && issues.length === 0) {
    issues.push({
      severity: "info",
      message: `Базовая проверка пройдена (${lineCount} строк, баланс скобок в норме, утечек ключей нет).`,
    });
  }

  return {
    passed: !hasErrors,
    summary: hasErrors
      ? `Найдены ошибки (${issues.filter((i) => i.severity === "error").length}).`
      : `Проверка пройдена (${lineCount} строк).`,
    issues,
  };
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw.trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error("Модель вернула ответ не в формате JSON.");
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "10mb" }));

  // Health & Provider status endpoint
  app.get("/api/providers/status", async (_req: Request, res: Response) => {
    const providers = await Promise.all(
      PROVIDER_DEFS.map(async (def) => {
        const configured = isProviderConfigured(def.id);
        const models = configured ? await fetchLiveModels(def.id) : def.fallbackModels;
        return {
          id: def.id,
          name: def.name,
          envKey: def.envKey,
          configured,
          docsUrl: def.docsUrl,
          keysUrl: def.keysUrl,
          rateLimitSummary: def.rateLimitSummary,
          defaultModel: def.defaultModel,
          models,
        };
      })
    );
    res.json({ providers, serverTime: new Date().toISOString() });
  });

  // Active diagnostic ping for a provider
  app.post("/api/providers/test", async (req: Request, res: Response) => {
    const providerRaw = req.body?.provider;
    if (providerRaw !== "gemini" && providerRaw !== "groq" && providerRaw !== "openrouter") {
      res.status(400).json({ ok: false, message: "Неизвестный провайдер." });
      return;
    }
    const provider = providerRaw as ProviderId;
    const model = typeof req.body?.model === "string" ? req.body.model.trim().slice(0, 120) : "";

    if (!isProviderConfigured(provider)) {
      res.json({
        ok: false,
        provider,
        latencyMs: 0,
        message: `Переменная ${getProviderDef(provider).envKey} не задана на сервере (добавьте её в Settings → Secrets).`,
      });
      return;
    }

    const started = Date.now();
    try {
      const result = await generateTextWithProvider(
        provider,
        model || getProviderDef(provider).defaultModel,
        "Отвечай одним коротким предложением на русском языке.",
        "Подтверди работоспособность канала связи MRX ULTRA X."
      );
      res.json({
        ok: true,
        provider,
        modelUsed: result.modelUsed,
        latencyMs: Date.now() - started,
        sample: result.text.slice(0, 160),
        message: "Канал активен и отвечает в штатном режиме.",
      });
    } catch (err) {
      res.json({
        ok: false,
        provider,
        latencyMs: Date.now() - started,
        message: explainErrorInRussian(provider, err),
      });
    }
  });

  // Main SSE streaming chat endpoint with automatic failover
  app.post("/api/chat/stream", async (req: Request, res: Response) => {
    const rawMessage = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    const message = rawMessage.slice(0, MAX_MESSAGE_LENGTH);
    const image = sanitizeImage(req.body?.image);

    if (!message && !image) {
      res.status(400).json({ error: "Введите сообщение или прикрепите изображение." });
      return;
    }

    const finalMessage = message || "Проанализируй это изображение подробно на русском языке.";
    const history = sanitizeHistory(req.body?.history);
    const mode = sanitizeAssistantMode(req.body?.mode);
    const order = normalizeOrder(req.body?.fallbackOrder, req.body?.preferredProvider);
    const autoFallback = req.body?.autoFallback !== false;
    const selectedModels = (req.body?.selectedModels ?? {}) as Partial<Record<ProviderId, string>>;
    const personaPrompt = typeof req.body?.personaPrompt === "string" ? req.body.personaPrompt : "";

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) abortController.abort();
    });

    const candidates = autoFallback ? order : order.slice(0, 1);
    const errors: string[] = [];
    let succeeded = false;

    for (let i = 0; i < candidates.length; i++) {
      if (abortController.signal.aborted) break;
      const provider = candidates[i];
      const def = getProviderDef(provider);
      const model =
        (typeof selectedModels[provider] === "string" && selectedModels[provider]?.trim()) ||
        def.defaultModel;

      if (!isProviderConfigured(provider)) {
        const msg = `${def.name}: ключ ${def.envKey} не задан на сервере.`;
        errors.push(msg);
        if (i < candidates.length - 1) {
          writeSse(res, "fallback", {
            from: provider,
            to: candidates[i + 1],
            reason: msg,
          });
        }
        continue;
      }

      // Smart vision fallback: only route image analysis to models that actually support images
      let effectiveModel = model;
      if (image) {
        if (provider === "groq") {
          const hasNextVisionProvider = candidates
            .slice(i + 1)
            .some((p) => isProviderConfigured(p) && p !== "groq");
          const isGroqVisionModel =
            effectiveModel.toLowerCase().includes("vision") ||
            effectiveModel.toLowerCase().includes("scout");
          if (!isGroqVisionModel && hasNextVisionProvider) {
            const reason =
              "Groq (выбранная текстовая модель) не поддерживает анализ изображений — переключение на мультимодальный провайдер.";
            writeSse(res, "fallback", { from: provider, to: candidates[i + 1], reason });
            continue;
          }
          if (!isGroqVisionModel && !hasNextVisionProvider) {
            errors.push(
              "Groq API: выбранная модель работает только с текстом и не поддерживает анализ фото. Настройте GEMINI_API_KEY или OPENROUTER_API_KEY."
            );
            continue;
          }
        } else if (provider === "openrouter") {
          const knownModel = def.fallbackModels.find((m) => m.id === effectiveModel);
          if (knownModel && !knownModel.supportsVision) {
            effectiveModel = "openrouter/free";
            writeSse(res, "fallback", {
              from: provider,
              to: provider,
              reason:
                "Выбранная модель OpenRouter не поддерживает изображения — переключено на vision-маршрутизатор openrouter/free.",
            });
          }
        }
      }

      const liveWebSearchAvailable = provider === "gemini";
      const systemInstruction = buildEffectiveSystemInstruction(
        personaPrompt,
        mode,
        liveWebSearchAvailable
      );

      if (mode === "intelligence" && !liveWebSearchAvailable) {
        writeSse(res, "fallback", {
          from: provider,
          to: provider,
          reason: `${def.name} не поддерживает встроенный веб-поиск Google Search — ответ сформирован без живого веб-поиска.`,
        });
      }

      writeSse(res, "meta", { provider, providerName: def.name, model: effectiveModel, mode });

      try {
        const ok =
          provider === "gemini"
            ? await streamFromGemini(
                res,
                effectiveModel,
                systemInstruction,
                history,
                finalMessage,
                image,
                abortController.signal,
                mode
              )
            : await streamFromOpenAICompat(
                res,
                provider,
                effectiveModel,
                systemInstruction,
                history,
                finalMessage,
                image,
                abortController.signal
              );

        if (ok || abortController.signal.aborted) {
          succeeded = true;
          writeSse(res, "done", { provider, model, mode });
          break;
        }
        throw new Error("Получен пустой поток данных.");
      } catch (err) {
        const reason = explainErrorInRussian(provider, err);
        errors.push(reason);
        if (!abortController.signal.aborted && i < candidates.length - 1) {
          writeSse(res, "fallback", {
            from: provider,
            to: candidates[i + 1],
            reason,
          });
        }
      }
    }

    if (!succeeded && !abortController.signal.aborted) {
      writeSse(res, "error", {
        message:
          errors.length > 0
            ? errors.join("\n")
            : "Ни один провайдер не настроен. Проверьте переменные окружения в Settings → Secrets.",
      });
    }

    res.end();
  });

  // Autonomous Agent: Plan generation
  app.post("/api/agent/plan", async (req: Request, res: Response) => {
    const goal = typeof req.body?.goal === "string" ? req.body.goal.trim().slice(0, 4000) : "";
    if (!goal) {
      res.status(400).json({ error: "Опишите задачу для автономного агента." });
      return;
    }

    const order = normalizeOrder(req.body?.fallbackOrder, req.body?.preferredProvider);
    const autoFallback = req.body?.autoFallback !== false;
    const selectedModels = (req.body?.selectedModels ?? {}) as Partial<Record<ProviderId, string>>;

    const planSchema = {
      type: "object",
      properties: {
        title: { type: "string" },
        summary: { type: "string" },
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              actionType: { type: "string" },
              description: { type: "string" },
              targetFile: { type: "string" },
              requiresConfirmation: { type: "boolean" },
              riskNote: { type: "string" },
            },
            required: ["id", "title", "actionType", "description", "requiresConfirmation"],
          },
        },
      },
      required: ["title", "summary", "steps"],
    };

    const sys =
      "Ты — автономный планировщик задач MRX ULTRA X. Составляй чёткие, реализуемые пошаговые планы на русском языке. " +
      "actionType строго одно из: analyze, generate_file, verify_code, report, dangerous_action. " +
      "Для опасных действий (удаление файлов, изменение прав/безопасности, внешняя отправка данных, установка системных пакетов) всегда ставь requiresConfirmation: true и заполняй riskNote. " +
      "Отвечай строго валидным JSON без markdown-пояснений вне JSON.";

    try {
      const resPlan = await generateWithFallback(
        order,
        selectedModels,
        autoFallback,
        sys,
        `Составь компактный пошаговый план (4–6 шагов) для задачи:\n${goal}`,
        planSchema
      );
      const parsed = extractJsonObject(resPlan.text);
      const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
      const steps = rawSteps.slice(0, 8).map((s, idx) => {
        const obj = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
        const actionRaw = String(obj.actionType || "analyze");
        const actionType = ["analyze", "generate_file", "verify_code", "report", "dangerous_action"].includes(actionRaw)
          ? actionRaw
          : "analyze";
        return {
          id: typeof obj.id === "string" && obj.id ? obj.id : `step-${idx + 1}`,
          title: typeof obj.title === "string" ? obj.title : `Шаг ${idx + 1}`,
          actionType,
          description: typeof obj.description === "string" ? obj.description : "",
          targetFile: typeof obj.targetFile === "string" ? obj.targetFile.replace(/[^a-zA-Z0-9._/-]/g, "").slice(0, 100) : "",
          requiresConfirmation: Boolean(obj.requiresConfirmation) || actionType === "dangerous_action",
          riskNote: typeof obj.riskNote === "string" ? obj.riskNote : "",
          status: "pending",
        };
      });

      res.json({
        title: typeof parsed.title === "string" ? parsed.title : "План выполнения",
        summary: typeof parsed.summary === "string" ? parsed.summary : "",
        steps,
        provider: resPlan.provider,
        modelUsed: resPlan.modelUsed,
        fallbackLog: resPlan.fallbackLog,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Не удалось построить план." });
    }
  });

  // Autonomous Agent: Execute single step
  app.post("/api/agent/execute-step", async (req: Request, res: Response) => {
    const goal = typeof req.body?.goal === "string" ? req.body.goal.trim().slice(0, 4000) : "";
    const step = (req.body?.step && typeof req.body.step === "object" ? req.body.step : null) as Record<string, unknown> | null;
    const priorContext = typeof req.body?.priorContext === "string" ? req.body.priorContext.slice(0, 8000) : "";

    if (!goal || !step) {
      res.status(400).json({ error: "Недостаточно данных для выполнения шага." });
      return;
    }

    const order = normalizeOrder(req.body?.fallbackOrder, req.body?.preferredProvider);
    const autoFallback = req.body?.autoFallback !== false;
    const selectedModels = (req.body?.selectedModels ?? {}) as Partial<Record<ProviderId, string>>;

    const stepSchema = {
      type: "object",
      properties: {
        output: { type: "string" },
        filename: { type: "string" },
        fileContent: { type: "string" },
        testNotes: { type: "string" },
      },
      required: ["output"],
    };

    const targetFile = typeof step.targetFile === "string" ? step.targetFile : "";
    const actionType = typeof step.actionType === "string" ? step.actionType : "analyze";

    const sys =
      "Ты — инженерный исполнитель MRX ULTRA X. Выполняй конкретный шаг плана подробно, технически точно и на русском языке. " +
      "Если шаг создаёт файл (actionType = generate_file или указан targetFile), обязательно верни полное рабочее содержимое в поле fileContent и безопасное имя файла в filename. " +
      "Отвечай строго JSON объектом с полями output, filename, fileContent, testNotes.";

    const prompt = [
      `Общая задача: ${goal}`,
      `Текущий шаг: ${String(step.title || "")}`,
      `Тип шага: ${actionType}`,
      `Описание шага: ${String(step.description || "")}`,
      targetFile ? `Целевой файл: ${targetFile}` : "",
      priorContext ? `Контекст предыдущих шагов:\n${priorContext}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    try {
      const execRes = await generateWithFallback(
        order,
        selectedModels,
        autoFallback,
        sys,
        prompt,
        stepSchema
      );
      const parsed = extractJsonObject(execRes.text);
      const rawFilename =
        (typeof parsed.filename === "string" && parsed.filename.trim()) || targetFile || "";
      const safeFilename = path.basename(rawFilename).replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 80);
      const fileContent = typeof parsed.fileContent === "string" ? parsed.fileContent : "";

      const checkResult =
        safeFilename && fileContent ? runStaticCodeCheck(safeFilename, fileContent) : null;

      res.json({
        output: typeof parsed.output === "string" ? parsed.output : execRes.text,
        artifact:
          safeFilename && fileContent
            ? {
                filename: safeFilename,
                content: fileContent,
                check: checkResult,
              }
            : null,
        testNotes: typeof parsed.testNotes === "string" ? parsed.testNotes : "",
        provider: execRes.provider,
        modelUsed: execRes.modelUsed,
        fallbackLog: execRes.fallbackLog,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Ошибка выполнения шага." });
    }
  });

  // Real static syntax/hygiene checker (no eval/exec)
  app.post("/api/agent/check-code", (req: Request, res: Response) => {
    const filename = typeof req.body?.filename === "string" ? path.basename(req.body.filename) : "code.txt";
    const content = typeof req.body?.content === "string" ? req.body.content.slice(0, 120_000) : "";
    const result = runStaticCodeCheck(filename, content);
    res.json(result);
  });

  // Fallback voice transcription via Gemini 3.5 Transcribe (v1beta)
  app.post("/api/voice/transcribe", async (req: Request, res: Response) => {
    if (!isProviderConfigured("gemini")) {
      res.status(503).json({
        error: "Резервное серверное распознавание недоступно: GEMINI_API_KEY не настроен.",
      });
      return;
    }

    const audio = sanitizeAudioPayload(req.body?.mimeType, req.body?.dataBase64);
    if (!audio) {
      res.status(400).json({
        error: "Некорректный аудиофайл. Поддерживаются WebM, OGG, WAV, MP3 и MP4 до 6 МБ.",
      });
      return;
    }

    try {
      const interaction = await audioAi.interactions.create({
        model: "gemini-3.5-transcribe",
        input: [
          {
            type: "audio",
            data: audio.dataBase64,
            mime_type: audio.mimeType,
          },
          {
            type: "text",
            text: "Точно расшифруй речь на русском языке. Верни только распознанный текст без кавычек и комментариев.",
          },
        ],
        store: false,
      });

      const text = (interaction.output_text ?? "").trim();
      if (!text) {
        res.status(422).json({ error: "Речь не распознана. Попробуйте говорить громче и ближе к микрофону." });
        return;
      }
      res.json({ text, modelUsed: "gemini-3.5-transcribe" });
    } catch (err) {
      res.status(502).json({ error: explainErrorInRussian("gemini", err) });
    }
  });

  // Optional Gemini Neural TTS (v1beta, unary WAV output) with calm low Ultron persona
  app.post("/api/voice/tts", async (req: Request, res: Response) => {
    if (!isProviderConfigured("gemini")) {
      res.status(503).json({
        error: "Нейросетевой синтез речи недоступен: GEMINI_API_KEY не настроен.",
      });
      return;
    }
    const rawText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const text = rawText.slice(0, 1800);
    if (!text) {
      res.status(400).json({ error: "Пустой текст для озвучивания." });
      return;
    }

    const voiceName =
      req.body?.voice === "Fenrir" || req.body?.voice === "Puck" || req.body?.voice === "Kore" || req.body?.voice === "Charon"
        ? String(req.body.voice)
        : "Charon";

    try {
      const interaction = await audioAi.interactions.create({
        model: "gemini-3.8-flash-lite-tts",
        input: [
          {
            type: "text",
            text,
            annotations: [
              {
                type: "speech_metadata",
                style: "Low, calm, confident, composed Russian artificial intelligence voice with subtle metallic precision",
              },
            ],
          },
        ],
        response_format: { type: "audio" },
        generation_config: {
          speech_config: [
            {
              language: "ru-RU",
              voice: voiceName,
            },
          ],
        },
        store: false,
      });

      const outAudio = interaction.output_audio;
      if (!outAudio?.data) {
        res.status(502).json({ error: "Сервер TTS вернул пустой аудиопоток." });
        return;
      }

      res.json({
        audioBase64: outAudio.data,
        mimeType: outAudio.mime_type || "audio/wav",
        modelUsed: "gemini-3.8-flash-lite-tts",
      });
    } catch (err) {
      res.status(502).json({ error: explainErrorInRussian("gemini", err) });
    }
  });

  // ---------- MRX VIDEO STUDIO ROUTES ----------
  app.get("/api/video/status", (_req: Request, res: Response) => {
    const configured = isMagicHourConfigured();
    res.json({
      provider: {
        id: "magichour",
        name: "Magic Hour API",
        envKey: "MAGIC_HOUR_API_KEY",
        configured,
        docsUrl: "https://docs.magichour.ai",
        keysUrl: "https://magichour.ai/developer?tab=api-keys",
        freeTierSummary:
          "Magic Hour выдаёт стартовые бесплатные кредиты при регистрации (без привязки карты; базовое качество 480p, 5–10 с). Для 720p/1080p и снятия ограничений нужен платный тариф Creator/Pro или пакет кредитов. При ошибке генерации кредиты возвращаются автоматически.",
        setupInstructions: [
          "1. Зарегистрируйтесь на https://magichour.ai и откройте Developer Hub (https://magichour.ai/developer?tab=api-keys).",
          "2. Создайте API-токен (Bearer Key).",
          "3. Добавьте секрет MAGIC_HOUR_API_KEY в Settings → Secrets (на сервере, не во фронтенде) и перезапустите сервер.",
        ],
        supportedDurations: VIDEO_SUPPORTED_DURATIONS,
        supportedAspectRatios: VIDEO_SUPPORTED_ASPECTS,
        supportedResolutions: VIDEO_SUPPORTED_RESOLUTIONS,
        models: VIDEO_MODEL_OPTIONS,
      },
      serverTime: new Date().toISOString(),
    });
  });

  app.post("/api/video/estimate", (req: Request, res: Response) => {
    const durationSeconds = sanitizeVideoDuration(req.body?.durationSeconds);
    const resolution = sanitizeVideoResolution(req.body?.resolution);
    const modelId = sanitizeVideoModelId(req.body?.modelId);
    res.json(
      calculateVideoEstimate({
        durationSeconds,
        resolution,
        modelId,
      })
    );
  });

  app.post("/api/video/generate", async (req: Request, res: Response) => {
    if (!isMagicHourConfigured()) {
      res.status(503).json({
        configured: false,
        error:
          "Провайдер видео Magic Hour не настроен: добавьте MAGIC_HOUR_API_KEY в Settings → Secrets на сервере.",
        setupInstructions: [
          "Создайте ключ в Magic Hour Developer Hub: https://magichour.ai/developer?tab=api-keys",
          "Сохраните его в Settings → Secrets под именем MAGIC_HOUR_API_KEY.",
        ],
      });
      return;
    }

    if (req.body?.userConfirmedPaidRequest !== true) {
      res.status(400).json({
        requiresConfirmation: true,
        error:
          "Перед запуском генерации видео требуется явное подтверждение расхода кредитов Magic Hour.",
      });
      return;
    }

    const mode = req.body?.mode === "image_to_video" ? "image_to_video" : "text_to_video";
    const prompt =
      typeof req.body?.prompt === "string" ? req.body.prompt.trim().slice(0, 2000) : "";
    const durationSeconds = sanitizeVideoDuration(req.body?.durationSeconds);
    const aspectRatio = sanitizeVideoAspectRatio(req.body?.aspectRatio);
    const resolution = sanitizeVideoResolution(req.body?.resolution);
    const modelId = sanitizeVideoModelId(req.body?.modelId);
    const image = mode === "image_to_video" ? sanitizeImage(req.body?.image) : null;

    if (mode === "text_to_video" && !prompt) {
      res.status(400).json({ error: "Введите текстовый промпт для генерации видео." });
      return;
    }
    if (mode === "image_to_video" && !image) {
      res.status(400).json({
        error: "Загрузите корректное изображение PNG, JPEG или WebP (до 4.5 МБ) для анимации.",
      });
      return;
    }

    const estimate = calculateVideoEstimate({ durationSeconds, resolution, modelId });
    const apiKey = getMagicHourApiKey();

    try {
      let endpoint = `${MAGIC_HOUR_API_BASE}/v1/text-to-video`;
      let payload: Record<string, unknown>;

      if (mode === "image_to_video" && image) {
        const ext =
          image.mimeType === "image/png"
            ? "png"
            : image.mimeType === "image/webp"
            ? "webp"
            : "jpg";

        // Step 1: Request pre-signed upload URL from Magic Hour
        const uploadMetaResp = await fetch(`${MAGIC_HOUR_API_BASE}/v1/files/upload-urls`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            items: [{ type: "image", extension: ext }],
          }),
        });

        if (!uploadMetaResp.ok) {
          const errBody = await uploadMetaResp.text().catch(() => "");
          res.status(uploadMetaResp.status >= 400 ? uploadMetaResp.status : 502).json({
            error: explainMagicHourError(uploadMetaResp.status, errBody),
          });
          return;
        }

        const uploadMeta = (await uploadMetaResp.json()) as {
          items?: Array<{ upload_url?: string; file_path?: string }>;
        };
        const uploadItem = uploadMeta.items?.[0];
        const safeUploadUrl = uploadItem?.upload_url
          ? isSafeHttpsExternalUrl(uploadItem.upload_url)
          : null;
        const filePath = typeof uploadItem?.file_path === "string" ? uploadItem.file_path : "";

        if (!safeUploadUrl || !filePath) {
          res.status(502).json({
            error: "Magic Hour API не вернул корректный pre-signed URL для загрузки изображения.",
          });
          return;
        }

        // Step 2: Upload raw binary image directly to Magic Hour pre-signed URL (without Bearer token)
        const imageBuffer = Buffer.from(image.dataBase64, "base64");
        const putResp = await fetch(safeUploadUrl.toString(), {
          method: "PUT",
          headers: { "Content-Type": image.mimeType },
          body: imageBuffer,
        });

        if (!putResp.ok) {
          const errBody = await putResp.text().catch(() => "");
          res.status(502).json({
            error: `Не удалось загрузить изображение в хранилище Magic Hour (HTTP ${putResp.status}): ${errBody.slice(0, 180)}`,
          });
          return;
        }

        endpoint = `${MAGIC_HOUR_API_BASE}/v1/image-to-video`;
        payload = {
          name: `MRX Video ${new Date().toISOString().slice(0, 19)}`,
          end_seconds: durationSeconds,
          resolution,
          ...(modelId !== "auto" ? { model: modelId } : {}),
          assets: {
            image_file_path: filePath,
          },
          ...(prompt ? { style: { prompt } } : {}),
        };
      } else {
        payload = {
          name: `MRX Video ${new Date().toISOString().slice(0, 19)}`,
          end_seconds: durationSeconds,
          aspect_ratio: aspectRatio,
          resolution,
          ...(modelId !== "auto" ? { model: modelId } : {}),
          style: {
            prompt,
          },
        };
      }

      const createResp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      });

      const createBodyText = await createResp.text();
      if (!createResp.ok) {
        res.status(createResp.status >= 400 ? createResp.status : 502).json({
          error: explainMagicHourError(createResp.status, createBodyText),
        });
        return;
      }

      const created = JSON.parse(createBodyText) as {
        id?: string;
        status?: string;
        credits_charged?: number;
      };
      const jobId = typeof created.id === "string" ? created.id.trim() : "";
      if (!jobId) {
        res.status(502).json({ error: "Magic Hour API не вернул идентификатор задачи видео." });
        return;
      }

      const mapped = mapMagicHourStatus(created.status);
      const record: ServerVideoJobRecord = {
        id: jobId,
        mode,
        status: mapped.status,
        creditsCharged:
          typeof created.credits_charged === "number" ? created.credits_charged : undefined,
        estimatedCredits: estimate.estimatedCredits,
        createdAt: Date.now(),
      };
      videoJobCache.set(jobId, record);

      res.json({
        jobId,
        provider: "magichour",
        status: mapped.status,
        progress: mapped.progress,
        estimatedCredits: estimate.estimatedCredits,
        creditsCharged: record.creditsCharged,
        createdAt: record.createdAt,
      });
    } catch (err) {
      res.status(502).json({
        error: `Сбой соединения с Magic Hour API: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

  app.get("/api/video/jobs/:id", async (req: Request, res: Response) => {
    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!/^[A-Za-z0-9_-]{3,120}$/.test(id)) {
      res.status(400).json({ error: "Некорректный идентификатор видеопроекта." });
      return;
    }
    if (!isMagicHourConfigured()) {
      res.status(503).json({
        configured: false,
        error: "MAGIC_HOUR_API_KEY не задан на сервере.",
      });
      return;
    }

    try {
      const resp = await fetch(`${MAGIC_HOUR_API_BASE}/v1/video-projects/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${getMagicHourApiKey()}` },
      });
      const rawText = await resp.text();
      if (!resp.ok) {
        res.status(resp.status >= 400 ? resp.status : 502).json({
          error: explainMagicHourError(resp.status, rawText),
        });
        return;
      }

      const data = JSON.parse(rawText) as {
        id?: string;
        status?: string;
        credits_charged?: number;
        downloads?: Array<{ url?: string; expires_at?: string }>;
        error?: { code?: string; message?: string } | string | null;
      };

      const mapped = mapMagicHourStatus(data.status);
      const rawDownloadUrl = data.downloads?.[0]?.url;
      const safeDownloadUrl =
        typeof rawDownloadUrl === "string" ? isSafeHttpsExternalUrl(rawDownloadUrl) : null;

      const existing = videoJobCache.get(id);
      videoJobCache.set(id, {
        id,
        mode: existing?.mode ?? "text_to_video",
        status: mapped.status,
        downloadUrl: safeDownloadUrl?.toString() ?? existing?.downloadUrl,
        creditsCharged:
          typeof data.credits_charged === "number"
            ? data.credits_charged
            : existing?.creditsCharged,
        estimatedCredits: existing?.estimatedCredits ?? 0,
        createdAt: existing?.createdAt ?? Date.now(),
      });

      const upstreamErrorMsg =
        typeof data.error === "string"
          ? data.error
          : data.error && typeof data.error === "object"
          ? data.error.message || data.error.code || "Ошибка рендера Magic Hour"
          : undefined;

      res.json({
        jobId: id,
        status: mapped.status,
        progress: mapped.progress,
        creditsCharged:
          typeof data.credits_charged === "number" ? data.credits_charged : undefined,
        videoProxyUrl:
          mapped.status === "complete" && (safeDownloadUrl || existing?.downloadUrl)
            ? `/api/video/proxy/${encodeURIComponent(id)}`
            : undefined,
        errorMessage: upstreamErrorMsg,
      });
    } catch (err) {
      res.status(502).json({
        error: `Не удалось получить статус задачи: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

  app.get("/api/video/proxy/:id", async (req: Request, res: Response) => {
    const id = typeof req.params.id === "string" ? req.params.id.trim() : "";
    if (!/^[A-Za-z0-9_-]{3,120}$/.test(id)) {
      res.status(400).json({ error: "Некорректный идентификатор видео." });
      return;
    }

    let downloadUrl = videoJobCache.get(id)?.downloadUrl;

    // Re-hydrate download URL strictly from Magic Hour API if not yet cached
    if (!downloadUrl && isMagicHourConfigured()) {
      try {
        const statusResp = await fetch(
          `${MAGIC_HOUR_API_BASE}/v1/video-projects/${encodeURIComponent(id)}`,
          { headers: { Authorization: `Bearer ${getMagicHourApiKey()}` } }
        );
        if (statusResp.ok) {
          const data = (await statusResp.json()) as {
            downloads?: Array<{ url?: string }>;
          };
          const candidate = data.downloads?.[0]?.url;
          const validated = typeof candidate === "string" ? isSafeHttpsExternalUrl(candidate) : null;
          if (validated) {
            downloadUrl = validated.toString();
            const existing = videoJobCache.get(id);
            videoJobCache.set(id, {
              id,
              mode: existing?.mode ?? "text_to_video",
              status: "complete",
              downloadUrl,
              estimatedCredits: existing?.estimatedCredits ?? 0,
              createdAt: existing?.createdAt ?? Date.now(),
            });
          }
        }
      } catch {
        // handled below
      }
    }

    const safeTarget = downloadUrl ? isSafeHttpsExternalUrl(downloadUrl) : null;
    if (!safeTarget) {
      res.status(404).json({ error: "MP4 файл ещё не готов или ссылка недоступна." });
      return;
    }

    try {
      const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : undefined;
      const upstream = await fetch(safeTarget.toString(), {
        headers: rangeHeader ? { Range: rangeHeader } : undefined,
      });

      if (!upstream.ok && upstream.status !== 206) {
        res.status(502).json({ error: `Ошибка загрузки MP4 (HTTP ${upstream.status}).` });
        return;
      }

      res.status(upstream.status);
      res.setHeader("Content-Type", upstream.headers.get("content-type") || "video/mp4");
      const contentLen = upstream.headers.get("content-length");
      if (contentLen) res.setHeader("Content-Length", contentLen);
      const contentRange = upstream.headers.get("content-range");
      if (contentRange) res.setHeader("Content-Range", contentRange);
      const acceptRanges = upstream.headers.get("accept-ranges");
      if (acceptRanges) res.setHeader("Accept-Ranges", acceptRanges);
      if (req.query.download === "1") {
        res.setHeader("Content-Disposition", `attachment; filename="mrx-video-${id}.mp4"`);
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch (err) {
      res.status(502).json({
        error: `Не удалось загрузить MP4 поток: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

  // Mount Vite in dev or static dist in production
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd && fs.existsSync(path.join(__dirname, "vite.config.ts"))) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, "0.0.0.0", () => {
    console.log(`MRX ULTRA X server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start MRX ULTRA X server:", err);
  process.exit(1);
});
