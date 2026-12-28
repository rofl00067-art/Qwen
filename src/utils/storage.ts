import type {
  AgentPlan,
  AssistantMode,
  Conversation,
  ProviderId,
  VideoGenerationJob,
  VoiceSettings,
} from "../types";

const KEYS = {
  conversations: "mrx_ultra_x_conversations_v1",
  activeConv: "mrx_ultra_x_active_conv_v1",
  assistantMode: "mrx_ultra_x_assistant_mode_v1",
  voice: "mrx_ultra_x_voice_v1",
  persona: "mrx_ultra_x_persona_v1",
  providerOrder: "mrx_ultra_x_provider_order_v1",
  selectedModels: "mrx_ultra_x_selected_models_v1",
  autoFallback: "mrx_ultra_x_auto_fallback_v1",
  agentPlans: "mrx_ultra_x_agent_plans_v1",
  videoHistory: "mrx_ultra_x_video_history_v1",
};

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  autoSpeak: true,
  continuousDialog: false,
  rate: 0.89,
  pitch: 0.56,
  roboticTone: true,
  expressiveIntonation: true,
  voiceProfile: "ultron_classic",
  voiceURI: "",
  sttEngine: "webspeech", // По умолчанию 0 API-запросов: не отправляет аудио в облако без согласия
  ttsEngine: "browser",   // Локальный бесплатный TTS устройства
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadConversations(): Conversation[] {
  return readJson<Conversation[]>(KEYS.conversations, []);
}

export function saveConversations(convs: Conversation[]): void {
  writeJson(KEYS.conversations, convs.slice(0, 25));
}

export function loadActiveConvId(): string | null {
  try {
    return localStorage.getItem(KEYS.activeConv);
  } catch {
    return null;
  }
}

export function saveActiveConvId(id: string): void {
  try {
    localStorage.setItem(KEYS.activeConv, id);
  } catch {
    // ignore
  }
}

export function loadVoiceSettings(): VoiceSettings {
  return { ...DEFAULT_VOICE_SETTINGS, ...readJson<Partial<VoiceSettings>>(KEYS.voice, {}) };
}

export function saveVoiceSettings(settings: VoiceSettings): void {
  writeJson(KEYS.voice, settings);
}

export function loadPersonaState(): { presetId: string; customPrompt: string } {
  return readJson(KEYS.persona, { presetId: "ultron", customPrompt: "" });
}

export function savePersonaState(state: { presetId: string; customPrompt: string }): void {
  writeJson(KEYS.persona, state);
}

export function loadProviderOrder(): ProviderId[] {
  const loaded = readJson<ProviderId[]>(KEYS.providerOrder, ["gemini", "groq", "openrouter"]);
  const valid: ProviderId[] = ["gemini", "groq", "openrouter"];
  const out = loaded.filter((x) => valid.includes(x));
  for (const v of valid) {
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

export function saveProviderOrder(order: ProviderId[]): void {
  writeJson(KEYS.providerOrder, order);
}

export function loadSelectedModels(): Partial<Record<ProviderId, string>> {
  const loaded = readJson<Partial<Record<ProviderId, string>>>(KEYS.selectedModels, {
    gemini: "gemini-helium",
    groq: "openai/gpt-oss-20b",
    openrouter: "openrouter/free",
  });
  // Migrate retired Groq model ID gracefully
  if (loaded.groq === "llama-3.1-8b-instant") {
    loaded.groq = "openai/gpt-oss-20b";
  }
  return loaded;
}

export function saveSelectedModels(models: Partial<Record<ProviderId, string>>): void {
  writeJson(KEYS.selectedModels, models);
}

export function loadAutoFallback(): boolean {
  return readJson<boolean>(KEYS.autoFallback, true);
}

export function saveAutoFallback(val: boolean): void {
  writeJson(KEYS.autoFallback, val);
}

export function loadAgentPlans(): AgentPlan[] {
  return readJson<AgentPlan[]>(KEYS.agentPlans, []);
}

export function saveAgentPlans(plans: AgentPlan[]): void {
  writeJson(KEYS.agentPlans, plans.slice(0, 12));
}

export function loadAssistantMode(): AssistantMode {
  try {
    const raw = localStorage.getItem(KEYS.assistantMode);
    if (raw === "live_talk" || raw === "intelligence" || raw === "ultron_assistant") {
      return raw;
    }
    return "live_talk";
  } catch {
    return "live_talk";
  }
}

export function saveAssistantMode(mode: AssistantMode): void {
  try {
    localStorage.setItem(KEYS.assistantMode, mode);
  } catch {
    // ignore
  }
}

export function loadVideoHistory(): VideoGenerationJob[] {
  return readJson<VideoGenerationJob[]>(KEYS.videoHistory, []);
}

export function saveVideoHistory(jobs: VideoGenerationJob[]): void {
  // Strip bulky base64 thumbnails beyond recent 12 items to prevent quota exhaustion
  const sanitized = jobs.slice(0, 20).map((j, idx) =>
    idx < 10 ? j : { ...j, previewImageUrl: undefined }
  );
  writeJson(KEYS.videoHistory, sanitized);
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
