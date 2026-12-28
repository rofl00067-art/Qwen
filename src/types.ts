export type ProviderId = "gemini" | "groq" | "openrouter";

export type CoreState = "idle" | "listening" | "thinking" | "speaking" | "error";

export type VoiceLoopState =
  | "IDLE"
  | "LISTENING"
  | "PROCESSING"
  | "SPEAKING"
  | "PAUSED"
  | "ERROR";

export type WorkspaceTab = "core" | "agent" | "providers" | "android" | "radar" | "video";

export type VideoGenerationMode = "text_to_video" | "image_to_video";
export type VideoAspectRatio = "16:9" | "9:16" | "1:1";
export type VideoResolution = "480p" | "720p" | "1080p";
export type VideoJobStatus =
  | "queued"
  | "rendering"
  | "complete"
  | "error"
  | "canceled";

export interface VideoModelOption {
  id: string;
  label: string;
  note: string;
  supportsTextToVideo: boolean;
  supportsImageToVideo: boolean;
  creditsPerSecond480p: number;
}

export interface VideoProviderStatus {
  id: "magichour";
  name: string;
  envKey: string;
  configured: boolean;
  docsUrl: string;
  keysUrl: string;
  freeTierSummary: string;
  setupInstructions: string[];
  supportedDurations: number[];
  supportedAspectRatios: VideoAspectRatio[];
  supportedResolutions: VideoResolution[];
  models: VideoModelOption[];
}

export interface VideoCostEstimate {
  provider: "magichour";
  estimatedCredits: number;
  estimatedUsdApprox: string;
  requiresPaidConfirmation: boolean;
  billingNote: string;
  freeTierNote: string;
}

export interface VideoGenerationJob {
  id: string;
  provider: "magichour";
  mode: VideoGenerationMode;
  prompt: string;
  modelId: string;
  durationSeconds: number;
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
  status: VideoJobStatus;
  progress: number;
  estimatedCredits: number;
  creditsCharged?: number;
  previewImageUrl?: string;
  videoProxyUrl?: string;
  downloadUrl?: string;
  narrationEnabled?: boolean;
  narrationText?: string;
  errorMessage?: string;
  createdAt: number;
  updatedAt: number;
}

export type AssistantMode = "live_talk" | "intelligence" | "ultron_assistant";

export interface GroundingSource {
  url: string;
  title?: string;
}

export interface ModelCatalogItem {
  id: string;
  label: string;
  supportsVision: boolean;
  freeTierNote: string;
}

export interface ProviderStatusInfo {
  id: ProviderId;
  name: string;
  envKey: string;
  configured: boolean;
  docsUrl: string;
  keysUrl: string;
  rateLimitSummary: string;
  defaultModel: string;
  models: ModelCatalogItem[];
}

export interface ProviderTestResult {
  ok: boolean;
  provider: ProviderId;
  modelUsed?: string;
  latencyMs: number;
  sample?: string;
  message: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  mode?: AssistantMode;
  provider?: ProviderId;
  model?: string;
  imagePreview?: string;
  fallbackNotes?: string[];
  sources?: GroundingSource[];
  error?: boolean;
}

export interface Conversation {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface PersonaPreset {
  id: string;
  name: string;
  description: string;
  prompt: string;
}

export type SttEngine = "webspeech" | "auto" | "gemini";
export type TtsEngine = "browser" | "gemini";
export type VoiceProfileId = "ultron_classic" | "ultron_commander" | "ultron_tactical" | "natural";

export interface VoiceSettings {
  autoSpeak: boolean;
  continuousDialog: boolean;
  rate: number;
  pitch: number;
  roboticTone: boolean;
  expressiveIntonation: boolean;
  voiceProfile: VoiceProfileId;
  voiceURI: string;
  sttEngine: SttEngine;
  ttsEngine: TtsEngine;
}

export interface CodeCheckResult {
  passed: boolean;
  summary: string;
  issues: Array<{ severity: "error" | "warn" | "info"; message: string }>;
}

export interface AgentArtifact {
  filename: string;
  content: string;
  check: CodeCheckResult | null;
}

export type AgentActionType =
  | "analyze"
  | "generate_file"
  | "verify_code"
  | "report"
  | "dangerous_action";

export interface AgentStep {
  id: string;
  title: string;
  actionType: AgentActionType;
  description: string;
  targetFile?: string;
  requiresConfirmation: boolean;
  riskNote?: string;
  status: "pending" | "running" | "done" | "skipped" | "error";
  output?: string;
  testNotes?: string;
  artifact?: AgentArtifact | null;
  provider?: ProviderId;
  modelUsed?: string;
}

export interface AgentPlan {
  id: string;
  goal: string;
  title: string;
  summary: string;
  steps: AgentStep[];
  createdAt: number;
  provider?: ProviderId;
  modelUsed?: string;
  fallbackLog?: string[];
}
