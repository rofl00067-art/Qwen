import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent, KeyboardEvent } from "react";
import {
  Bot,
  Camera,
  Compass,
  Cpu,
  Film,
  Globe,
  History,
  ImagePlus,
  Menu,
  MessageCircle,
  Mic,
  MicOff,
  Plus,
  Radio,
  RotateCcw,
  Send,
  Settings2,
  SlidersHorizontal,
  Smartphone,
  Square,
  Terminal,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type {
  AgentPlan,
  AssistantMode,
  ChatMessage,
  Conversation,
  CoreState,
  GroundingSource,
  ProviderId,
  ProviderStatusInfo,
  VideoGenerationJob,
  VideoGenerationMode,
  VoiceSettings,
  WorkspaceTab,
} from "./types";
import { PERSONA_PRESETS } from "./data/presets";
import {
  loadActiveConvId,
  loadAgentPlans,
  loadAssistantMode,
  loadAutoFallback,
  loadConversations,
  loadPersonaState,
  loadProviderOrder,
  loadSelectedModels,
  loadVideoHistory,
  loadVoiceSettings,
  saveActiveConvId,
  saveAgentPlans,
  saveAssistantMode,
  saveAutoFallback,
  saveConversations,
  savePersonaState,
  saveProviderOrder,
  saveSelectedModels,
  saveVideoHistory,
  saveVoiceSettings,
} from "./utils/storage";
import {
  createRussianRecognizer,
  isMediaRecorderSupported,
  isSpeechRecognitionSupported,
  pickSupportedRecorderMime,
  playCorePulseTone,
  requestMicrophoneStream,
  speakUltron,
  stopSpeaking,
  transcribeAudioBlob,
} from "./utils/voice";
import {
  isVideoStudioCommandId,
  isVisionCameraCommandId,
  parseRussianVoiceCommand,
} from "./utils/voiceCommands";
import type { ParsedWebVoiceCommand } from "./utils/voiceCommands";
import {
  ASSISTANT_MODES,
  getAssistantModeConfig,
  shouldExecuteCommandInMode,
} from "./utils/assistantModes";
import {
  detectAppRuntime,
  isNativeSpeechAvailableViaBridge,
  resolveCommandExecution,
  startNativeSpeechViaBridge,
  stopNativeSpeechViaBridge,
} from "./utils/androidBridge";
import { AutoDialogGuard, computeVoiceLoopState } from "./utils/autoDialogGuard";
import {
  WAKE_ACK_PHRASE,
  WAKE_ECHO_GUARD_MS,
  WAKE_MAX_LOG_ENTRIES,
  WAKE_PHASE_LABELS_RU,
  WAKE_WEB_RESTART_DELAY_MS,
  WakeSessionGuard,
  parseWakeUtterance,
} from "./utils/wakeWord";
import type { WakeLogEntry, WakePhase } from "./utils/wakeWord";
import {
  BARGE_IN_INITIAL_ECHO_GUARD_MS,
  BARGE_IN_MAX_CONSECUTIVE_ERRORS,
  BARGE_IN_RESTART_DELAY_MS,
  BARGE_IN_RESUME_LISTEN_MS,
  canRunFullDuplexBargeIn,
  matchBargeInCommand,
} from "./utils/bargeIn";
import type { BargeInMode } from "./utils/bargeIn";
import {
  CHROME_MIC_INSTRUCTIONS_RU,
  checkSecureContext,
  clearSavedMicPermission,
  getInitialPassiveMicState,
  queryBrowserMicPermission,
  requestOrVerifyMicPermission,
  saveMicPermission,
} from "./utils/micPermission";
import type { MicPermissionState } from "./utils/micPermission";
import { VisionCameraModal } from "./components/VisionCameraModal";
import { buildVisionPromptForCommand } from "./utils/visionCamera";
import type { CameraFacingMode, CapturedSnapshot } from "./utils/visionCamera";
import { ReactorCore } from "./components/ReactorCore";
import { MessageContent } from "./components/MessageContent";
import { VoicePanel } from "./components/VoicePanel";
import { LiveVoiceModal } from "./components/LiveVoiceModal";
import { AgentView } from "./components/AgentView";
import { ProvidersView } from "./components/ProvidersView";
import { AndroidView } from "./components/AndroidView";
import { MrxRadarView } from "./components/MrxRadarView";
import { VideoStudioView } from "./components/VideoStudioView";

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function createEmptyConversation(): Conversation {
  return {
    id: makeId("conv"),
    title: "Новый диалог",
    updatedAt: Date.now(),
    messages: [],
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("core");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [voicePanelOpen, setVoicePanelOpen] = useState(false);
  const [liveVoiceOpen, setLiveVoiceOpen] = useState(false);
  const [radarScanning, setRadarScanning] = useState(false);
  const radarScanningRef = useRef(false);
  const [assistantMode, setAssistantMode] = useState<AssistantMode>(() => loadAssistantMode());
  const assistantModeRef = useRef<AssistantMode>(assistantMode);
  const voiceTriggeredSendRef = useRef(false);
  const voiceDialogActiveRef = useRef(false);
  const [pendingVoiceCmd, setPendingVoiceCmd] = useState<{
    cmd: ParsedWebVoiceCommand;
    rawText: string;
  } | null>(null);

  // Conversations state
  const [conversations, setConversations] = useState<Conversation[]>(() => {
    const loaded = loadConversations();
    return loaded.length > 0 ? loaded : [createEmptyConversation()];
  });
  const [activeConvId, setActiveConvId] = useState<string>(() => {
    const loaded = loadConversations();
    const savedId = loadActiveConvId();
    if (savedId && loaded.some((c) => c.id === savedId)) return savedId;
    return loaded[0]?.id ?? "";
  });

  // Providers state
  const [providers, setProviders] = useState<ProviderStatusInfo[]>([]);
  const [loadingProviders, setLoadingProviders] = useState(false);
  const [providerOrder, setProviderOrder] = useState<ProviderId[]>(() => loadProviderOrder());
  const [selectedModels, setSelectedModels] = useState<Partial<Record<ProviderId, string>>>(() =>
    loadSelectedModels()
  );
  const [autoFallback, setAutoFallback] = useState<boolean>(() => loadAutoFallback());

  // Voice & Persona state
  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(() => loadVoiceSettings());
  const [personaState, setPersonaState] = useState<{ presetId: string; customPrompt: string }>(() =>
    loadPersonaState()
  );

  // Agent plans state
  const [agentPlans, setAgentPlans] = useState<AgentPlan[]>(() => loadAgentPlans());

  // MRX Video Studio state
  const [videoHistory, setVideoHistory] = useState<VideoGenerationJob[]>(() => loadVideoHistory());
  const [videoStudioInitialMode, setVideoStudioInitialMode] =
    useState<VideoGenerationMode>("text_to_video");
  const [videoStudioInitialPrompt, setVideoStudioInitialPrompt] = useState("");
  const [videoStudioSeq, setVideoStudioSeq] = useState(0);

  // Chat composer & live state
  const [input, setInput] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [lastRecognizedText, setLastRecognizedText] = useState("");
  const [activeSttLabel, setActiveSttLabel] = useState("Web Speech (ru-RU)");
  const [imageAttachment, setImageAttachment] = useState<{
    mimeType: string;
    dataBase64: string;
    previewUrl: string;
    name: string;
  } | null>(null);
  const [coreState, setCoreState] = useState<CoreState>("idle");
  const [isStreaming, setIsStreaming] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isVoicePaused, setIsVoicePaused] = useState(false);
  const [wakeWordEnabled, setWakeWordEnabled] = useState(false);
  const [wakePhase, setWakePhase] = useState<WakePhase>("OFF");
  const [wakeActivationCount, setWakeActivationCount] = useState(0);
  const [wakeLog, setWakeLog] = useState<WakeLogEntry[]>([]);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [voiceError, setVoiceError] = useState("");
  const [micPermissionState, setMicPermissionState] = useState<MicPermissionState>(() =>
    getInitialPassiveMicState()
  );
  const [micPermissionMessage, setMicPermissionMessage] = useState("");
  const [micSecureContext, setMicSecureContext] = useState<boolean>(
    () => checkSecureContext().secure
  );
  const [isTestingMic, setIsTestingMic] = useState(false);

  // ULTRON Vision Camera state
  const [visionCameraOpen, setVisionCameraOpen] = useState(false);
  const [visionFacingMode, setVisionFacingMode] = useState<CameraFacingMode>("environment");
  const [visionFlashEnabled, setVisionFlashEnabled] = useState(false);
  const [visionCaptureSeq, setVisionCaptureSeq] = useState(0);
  const [visionPendingPrompt, setVisionPendingPrompt] = useState("");
  const [visionIsAnalyzing, setVisionIsAnalyzing] = useState(false);
  const [visionAnalysisResult, setVisionAnalysisResult] = useState("");
  const [visionAnalysisProviderLabel, setVisionAnalysisProviderLabel] = useState("");
  const visionLastAnswerIdRef = useRef<string>("");

  const activeConv =
    conversations.find((c) => c.id === activeConvId) ?? conversations[0] ?? null;

  const lastAssistantMessage = (() => {
    const msgs = activeConv?.messages ?? [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role === "assistant" && msgs[i].content.trim()) return msgs[i];
    }
    return null;
  })();

  // Refs for cancellation, audio visualizer, MediaRecorder fallback, and single-speak guard
  const streamAbortRef = useRef<AbortController | null>(null);
  const recognizerRef = useRef<ReturnType<typeof createRussianRecognizer>>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordStopReasonRef = useRef<"send" | "cancel">("send");
  const micStreamRef = useRef<MediaStream | null>(null);
  const micRafRef = useRef<number>(0);
  const micAudioCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micTimeBytesRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const voiceSettingsRef = useRef<VoiceSettings>(voiceSettings);
  const liveVoiceOpenRef = useRef<boolean>(liveVoiceOpen);
  const isVoicePausedRef = useRef<boolean>(isVoicePaused);
  const isSpeakingRef = useRef<boolean>(isSpeaking);
  const wakeWordEnabledRef = useRef<boolean>(wakeWordEnabled);
  const wakePhaseRef = useRef<WakePhase>(wakePhase);
  const wakeListeningModeRef = useRef<"wake" | "command">("wake");
  const wakeAckPendingRef = useRef<boolean>(false);
  const wakeReturnAfterSpeakRef = useRef<boolean>(false);
  const wakeGuardRef = useRef<WakeSessionGuard>(new WakeSessionGuard());
  const wakeRestartTimerRef = useRef<number | null>(null);
  const autoDialogGuardRef = useRef<AutoDialogGuard>(new AutoDialogGuard());
  const autoRestartTimerRef = useRef<number | null>(null);
  const spokenMessageIdsRef = useRef<Set<string>>(new Set());
  const sendMessageRef = useRef<(textOverride?: string) => Promise<void>>(async () => {});
  const startListeningRef = useRef<(autoSendOverride?: boolean) => Promise<void>>(async () => {});
  const startWakeListeningRef = useRef<() => void>(() => {});
  const micPermissionStateRef = useRef<MicPermissionState>(micPermissionState);
  const bargeInTimerRef = useRef<number | null>(null);
  const bargeInActiveRef = useRef<boolean>(false);
  const bargeInInterruptedRef = useRef<boolean>(false);
  const bargeInErrorsRef = useRef<number>(0);
  const bargeInModeRef = useRef<BargeInMode>("off");
  const ttsStartedAtRef = useRef<number>(0);
  const ttsSpokenTextRef = useRef<string>("");
  const lastVadSpeechAtRef = useRef<number>(0);

  useEffect(() => {
    voiceSettingsRef.current = voiceSettings;
  }, [voiceSettings]);

  useEffect(() => {
    liveVoiceOpenRef.current = liveVoiceOpen;
  }, [liveVoiceOpen]);

  useEffect(() => {
    isVoicePausedRef.current = isVoicePaused;
  }, [isVoicePaused]);

  useEffect(() => {
    isSpeakingRef.current = isSpeaking;
  }, [isSpeaking]);

  useEffect(() => {
    wakeWordEnabledRef.current = wakeWordEnabled;
  }, [wakeWordEnabled]);

  useEffect(() => {
    wakePhaseRef.current = wakePhase;
  }, [wakePhase]);

  useEffect(() => {
    micPermissionStateRef.current = micPermissionState;
  }, [micPermissionState]);

  useEffect(() => {
    assistantModeRef.current = assistantMode;
    saveAssistantMode(assistantMode);
    if (assistantMode !== "live_talk") {
      voiceDialogActiveRef.current = false;
    }
  }, [assistantMode]);

  const setWakePhaseSync = useCallback((next: WakePhase, note = "") => {
    wakeGuardRef.current.setPhase(next);
    wakePhaseRef.current = next;
    setWakePhase(next);
    setWakeLog((prev) =>
      [
        {
          id: makeId("wl"),
          phase: next,
          note,
          timestamp: Date.now(),
        },
        ...prev,
      ].slice(0, WAKE_MAX_LOG_ENTRIES)
    );
  }, []);

  const clearAutoRestartTimer = useCallback(() => {
    if (autoRestartTimerRef.current !== null) {
      window.clearTimeout(autoRestartTimerRef.current);
      autoRestartTimerRef.current = null;
    }
  }, []);

  const clearWakeRestartTimer = useCallback(() => {
    if (wakeRestartTimerRef.current !== null) {
      window.clearTimeout(wakeRestartTimerRef.current);
      wakeRestartTimerRef.current = null;
    }
  }, []);

  const clearBargeInTimer = useCallback(() => {
    if (bargeInTimerRef.current !== null) {
      window.clearTimeout(bargeInTimerRef.current);
      bargeInTimerRef.current = null;
    }
  }, []);

  const scheduleWakeListenRestart = useCallback(
    (delayMs = WAKE_WEB_RESTART_DELAY_MS, reason = "возврат к ожиданию «МРХ»") => {
      clearWakeRestartTimer();
      if (!wakeWordEnabledRef.current || isVoicePausedRef.current) return;
      if (wakeAckPendingRef.current || isSpeakingRef.current) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        setIsVoicePaused(true);
        isVoicePausedRef.current = true;
        setWakePhaseSync("PAUSED", "вкладка скрыта");
        setVoiceError("Wake Word на паузе: вкладка браузера ушла в фон.");
        return;
      }
      setWakePhaseSync("RESTARTING", reason);
      wakeRestartTimerRef.current = window.setTimeout(() => {
        wakeRestartTimerRef.current = null;
        if (!wakeWordEnabledRef.current || isVoicePausedRef.current) return;
        if (wakeAckPendingRef.current || isSpeakingRef.current) return;
        wakeListeningModeRef.current = "wake";
        startWakeListeningRef.current();
      }, delayMs);
    },
    [clearWakeRestartTimer, setWakePhaseSync]
  );

  const scheduleAutoListenRestart = useCallback(
    (delayMs = 450) => {
      clearAutoRestartTimer();
      if (isVoicePausedRef.current) return;
      const keepLiveTalk =
        assistantModeRef.current === "live_talk" && voiceDialogActiveRef.current;
      if (!voiceSettingsRef.current.continuousDialog && !liveVoiceOpenRef.current && !keepLiveTalk) {
        return;
      }
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        setIsVoicePaused(true);
        setVoiceError("Голосовой диалог приостановлен: вкладка скрыта.");
        return;
      }
      autoRestartTimerRef.current = window.setTimeout(() => {
        autoRestartTimerRef.current = null;
        if (isVoicePausedRef.current) return;
        const stillKeepLiveTalk =
          assistantModeRef.current === "live_talk" && voiceDialogActiveRef.current;
        if (
          !voiceSettingsRef.current.continuousDialog &&
          !liveVoiceOpenRef.current &&
          !stillKeepLiveTalk
        ) {
          return;
        }
        if (!autoDialogGuardRef.current.canRestartNow()) return;
        void startListeningRef.current(true);
      }, delayMs);
    },
    [clearAutoRestartTimer]
  );

  const voiceLoopState = computeVoiceLoopState({
    isPaused: isVoicePaused,
    isListening,
    isTranscribing,
    isStreaming,
    isSpeaking,
    hasError: coreState === "error",
  });

  // Ensure activeConvId stays valid
  useEffect(() => {
    if (!activeConv && conversations[0]) {
      setActiveConvId(conversations[0].id);
    }
  }, [activeConv, conversations]);

  // Persist to localStorage
  useEffect(() => {
    saveConversations(conversations);
  }, [conversations]);

  useEffect(() => {
    if (activeConv?.id) saveActiveConvId(activeConv.id);
  }, [activeConv?.id]);

  useEffect(() => {
    saveVoiceSettings(voiceSettings);
  }, [voiceSettings]);

  useEffect(() => {
    savePersonaState(personaState);
  }, [personaState]);

  useEffect(() => {
    saveProviderOrder(providerOrder);
  }, [providerOrder]);

  useEffect(() => {
    saveSelectedModels(selectedModels);
  }, [selectedModels]);

  useEffect(() => {
    saveAutoFallback(autoFallback);
  }, [autoFallback]);

  useEffect(() => {
    saveAgentPlans(agentPlans);
  }, [agentPlans]);

  useEffect(() => {
    saveVideoHistory(videoHistory);
  }, [videoHistory]);

  // Auto-scroll messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeConv?.messages.length, isStreaming]);

  // Fetch provider statuses
  const fetchProviderStatus = useCallback(async () => {
    setLoadingProviders(true);
    try {
      const resp = await fetch("/api/providers/status");
      if (resp.ok) {
        const data = (await resp.json()) as { providers?: ProviderStatusInfo[] };
        if (Array.isArray(data.providers)) {
          setProviders(data.providers);
        }
      }
    } catch {
      // Silent retry later
    } finally {
      setLoadingProviders(false);
    }
  }, []);

  useEffect(() => {
    void fetchProviderStatus();
  }, [fetchProviderStatus]);

  // Clean up mic stream + Web Audio meter
  const releaseMicResources = useCallback(() => {
    if (micRafRef.current) {
      cancelAnimationFrame(micRafRef.current);
      micRafRef.current = 0;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (micSourceRef.current) {
      try {
        micSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      micSourceRef.current = null;
    }
    if (micAudioCtxRef.current) {
      micAudioCtxRef.current.close().catch(() => {});
      micAudioCtxRef.current = null;
    }
    micAnalyserRef.current = null;
    micTimeBytesRef.current = null;
    setMicLevel(0);
  }, []);

  const attachMicMeter = useCallback((stream: MediaStream) => {
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      micAudioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      src.connect(analyser);
      const data = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      micSourceRef.current = src;
      micAnalyserRef.current = analyser;
      micTimeBytesRef.current = data;

      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const norm = (data[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / data.length);
        // Noise threshold gate prevents background mic hiss from triggering waves
        const gated = rms < 0.015 ? 0 : Math.min(1, (rms - 0.015) * 4.5);
        setMicLevel(gated);
        micRafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      // gracefully run without level meter
    }
  }, []);

  const readMicTimeDomain = useCallback(
    (outSamples: number[]): { available: boolean; rms: number } => {
      const analyser = micAnalyserRef.current;
      const data = micTimeBytesRef.current;
      const stream = micStreamRef.current;
      const hasLiveTrack = Boolean(
        stream?.getAudioTracks?.().some((t) => t.readyState === "live")
      );
      if (!analyser || !data || data.length === 0 || !hasLiveTrack) {
        return { available: false, rms: 0 };
      }
      try {
        analyser.getByteTimeDomainData(data);
        const len = data.length;
        let sumSq = 0;
        for (let i = 0; i < len; i++) {
          const norm = (data[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rawRms = Math.sqrt(sumSq / len);
        const NOISE_FLOOR = 0.015;
        if (rawRms < NOISE_FLOOR) {
          outSamples.fill(0);
          return { available: true, rms: 0 };
        }
        for (let i = 0; i < outSamples.length; i++) {
          const idx = Math.min(len - 1, Math.floor((i / outSamples.length) * len));
          outSamples[i] = (data[idx] - 128) / 128;
        }
        return { available: true, rms: rawRms };
      } catch {
        return { available: false, rms: 0 };
      }
    },
    []
  );

  const stopSpeechPlayback = useCallback(() => {
    clearBargeInTimer();
    bargeInActiveRef.current = false;
    bargeInModeRef.current = "off";
    ttsSpokenTextRef.current = "";
    stopSpeaking();
    setIsSpeaking(false);
    isSpeakingRef.current = false;
    setSpeakingMessageId(null);
    setCoreState((prev) => (prev === "speaking" ? "idle" : prev));
  }, [clearBargeInTimer]);

  const stopListening = useCallback(
    (cancelPendingRecorder = false) => {
      // Invalidate active session BEFORE aborting so async onEnd/onError cannot corrupt the next listener!
      wakeGuardRef.current.invalidateSession();
      bargeInActiveRef.current = false;
      stopNativeSpeechViaBridge(undefined, true);

      if (recognizerRef.current) {
        try {
          if (cancelPendingRecorder) recognizerRef.current.abort();
          else recognizerRef.current.stop();
        } catch {
          // ignore
        }
        recognizerRef.current = null;
      }

      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        recordStopReasonRef.current = cancelPendingRecorder ? "cancel" : "send";
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
        setIsListening(false);
        setInterimTranscript("");
        return;
      }

      releaseMicResources();
      setIsListening(false);
      setInterimTranscript("");
      setCoreState((prev) => (prev === "listening" ? "idle" : prev));
    },
    [releaseMicResources]
  );

  // Voice Interrupt / Barge-In: stops ONLY TTS playback & immediately resumes listening for next question.
  // Never deletes chat text and never stops radar, camera, or other active modules.
  const handleVoiceBargeInInterrupt = useCallback(
    (matchedPhrase = "стоп") => {
      if (!isSpeakingRef.current && !bargeInActiveRef.current) return;
      bargeInInterruptedRef.current = true;
      clearBargeInTimer();
      clearWakeRestartTimer();
      clearAutoRestartTimer();
      bargeInActiveRef.current = false;
      bargeInModeRef.current = "off";
      ttsSpokenTextRef.current = "";

      stopListening(true);
      stopSpeaking();
      setIsSpeaking(false);
      isSpeakingRef.current = false;
      setSpeakingMessageId(null);

      wakeAckPendingRef.current = false;
      wakeReturnAfterSpeakRef.current = false;
      setIsVoicePaused(false);
      isVoicePausedRef.current = false;
      autoDialogGuardRef.current.resetRetries();
      setVoiceError("");

      if (wakeWordEnabledRef.current) {
        wakeListeningModeRef.current = "command";
        setWakePhaseSync(
          "LISTENING_FOR_QUESTION",
          `перебивание («${matchedPhrase}») — слушаю вопрос`
        );
      }
      setCoreState("listening");

      bargeInTimerRef.current = window.setTimeout(() => {
        bargeInTimerRef.current = null;
        bargeInInterruptedRef.current = false;
        if (isVoicePausedRef.current) return;
        void startListeningRef.current(true);
      }, BARGE_IN_RESUME_LISTEN_MS);
    },
    [
      clearAutoRestartTimer,
      clearBargeInTimer,
      clearWakeRestartTimer,
      setWakePhaseSync,
      stopListening,
    ]
  );

  // Short-command barge-in recognizer during TTS playback (singleton recognizer + strict echo guard)
  const startBargeInListening = useCallback(() => {
    clearBargeInTimer();
    if (
      !isSpeakingRef.current ||
      isVoicePausedRef.current ||
      wakeAckPendingRef.current ||
      bargeInInterruptedRef.current
    ) {
      return;
    }
    if (typeof document !== "undefined" && document.visibilityState !== "visible") {
      return;
    }
    if (recognizerRef.current || mediaRecorderRef.current) {
      return;
    }

    const cap = canRunFullDuplexBargeIn({
      hasNativeAndroidSpeech: Boolean(isNativeSpeechAvailableViaBridge()),
      hasWebSpeechApi: isSpeechRecognitionSupported(),
      sttEngine: voiceSettingsRef.current.sttEngine,
    });

    if (!cap.supported) {
      bargeInModeRef.current = "half-duplex";
      bargeInActiveRef.current = false;
      setActiveSttLabel("Полудуплекс во время TTS (нажмите ядро для перебивания)");
      return;
    }

    if (bargeInErrorsRef.current >= BARGE_IN_MAX_CONSECUTIVE_ERRORS) {
      bargeInModeRef.current = "half-duplex";
      bargeInActiveRef.current = false;
      setActiveSttLabel("Полудуплекс во время TTS (микрофон занят на устройстве)");
      return;
    }

    bargeInModeRef.current = "full-duplex";
    bargeInActiveRef.current = true;
    setActiveSttLabel("Barge-In (ru-RU): скажите «Стоп» для перебивания");

    const sid = wakeGuardRef.current.beginSession();
    const rec = createRussianRecognizer({
      silenceTimeoutMs: 0,
      onSpeechStart: () => {
        if (!wakeGuardRef.current.isCurrentSession(sid)) return;
        lastVadSpeechAtRef.current = Date.now();
      },
      onInterim: (interim) => {
        if (!wakeGuardRef.current.isCurrentSession(sid)) return;
        if (!isSpeakingRef.current || !bargeInActiveRef.current) return;
        const match = matchBargeInCommand(interim, {
          currentlySpokenText: ttsSpokenTextRef.current,
          elapsedSinceTtsStartMs: Date.now() - ttsStartedAtRef.current,
        });
        if (match.matched) {
          handleVoiceBargeInInterrupt(match.matchedPhrase);
        }
      },
      onFinal: (finalText) => {
        if (!wakeGuardRef.current.isCurrentSession(sid)) return;
        recognizerRef.current = null;
        if (!isSpeakingRef.current || !bargeInActiveRef.current) return;
        const match = matchBargeInCommand(finalText, {
          currentlySpokenText: ttsSpokenTextRef.current,
          elapsedSinceTtsStartMs: Date.now() - ttsStartedAtRef.current,
        });
        if (match.matched) {
          handleVoiceBargeInInterrupt(match.matchedPhrase);
          return;
        }
        // Non-interrupt ambient/echo speech: keep TTS running and restart barge-in cleanly
        bargeInErrorsRef.current = 0;
        if (isSpeakingRef.current && !isVoicePausedRef.current && !bargeInInterruptedRef.current) {
          bargeInTimerRef.current = window.setTimeout(() => {
            bargeInTimerRef.current = null;
            startBargeInListening();
          }, BARGE_IN_RESTART_DELAY_MS);
        }
      },
      onError: (code) => {
        if (!wakeGuardRef.current.isCurrentSession(sid)) return;
        recognizerRef.current = null;
        if (!isSpeakingRef.current || !bargeInActiveRef.current || bargeInInterruptedRef.current) {
          return;
        }
        if (code === "no-speech") {
          // Normal silence while user listens to a long answer — restart cleanly
          bargeInTimerRef.current = window.setTimeout(() => {
            bargeInTimerRef.current = null;
            startBargeInListening();
          }, BARGE_IN_RESTART_DELAY_MS);
          return;
        }
        // Hardware/OS conflict during concurrent TTS (e.g. Android audio focus): degrade to safe half-duplex
        if (
          code === "audio-capture" ||
          code === "not-allowed" ||
          code === "service-not-allowed" ||
          code === "aborted"
        ) {
          bargeInErrorsRef.current = BARGE_IN_MAX_CONSECUTIVE_ERRORS;
        } else {
          bargeInErrorsRef.current += 1;
        }
        if (bargeInErrorsRef.current >= BARGE_IN_MAX_CONSECUTIVE_ERRORS) {
          bargeInActiveRef.current = false;
          bargeInModeRef.current = "half-duplex";
          setActiveSttLabel("Полудуплекс во время TTS (нажмите ядро для перебивания)");
          return;
        }
        bargeInTimerRef.current = window.setTimeout(() => {
          bargeInTimerRef.current = null;
          startBargeInListening();
        }, BARGE_IN_RESTART_DELAY_MS);
      },
      onEnd: () => {
        if (!wakeGuardRef.current.isCurrentSession(sid)) return;
        recognizerRef.current = null;
        if (
          isSpeakingRef.current &&
          bargeInActiveRef.current &&
          !bargeInInterruptedRef.current &&
          !isVoicePausedRef.current &&
          bargeInModeRef.current === "full-duplex" &&
          bargeInErrorsRef.current < BARGE_IN_MAX_CONSECUTIVE_ERRORS
        ) {
          bargeInTimerRef.current = window.setTimeout(() => {
            bargeInTimerRef.current = null;
            startBargeInListening();
          }, BARGE_IN_RESTART_DELAY_MS);
        }
      },
    });

    if (!rec) {
      bargeInActiveRef.current = false;
      bargeInModeRef.current = "half-duplex";
      setActiveSttLabel("Полудуплекс во время TTS (нажмите ядро для перебивания)");
      return;
    }

    recognizerRef.current = rec;
    try {
      rec.start();
    } catch {
      recognizerRef.current = null;
      bargeInActiveRef.current = false;
      bargeInModeRef.current = "half-duplex";
      setActiveSttLabel("Полудуплекс во время TTS (нажмите ядро для перебивания)");
    }
  }, [clearBargeInTimer, handleVoiceBargeInInterrupt]);

  const stopAllOutput = useCallback(
    (keepPaused = false) => {
      clearAutoRestartTimer();
      clearWakeRestartTimer();
      clearBargeInTimer();
      bargeInInterruptedRef.current = false;
      wakeAckPendingRef.current = false;
      wakeReturnAfterSpeakRef.current = false;
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      setIsStreaming(false);
      stopSpeechPlayback();
      stopListening(true);
      voiceDialogActiveRef.current = false;
      setIsVoicePaused(keepPaused);
      isVoicePausedRef.current = keepPaused;
      if (!keepPaused) {
        autoDialogGuardRef.current.resetAll();
      }
      setCoreState("idle");
      if (wakeWordEnabledRef.current) {
        if (keepPaused) {
          setWakePhaseSync("PAUSED", "пауза");
        } else {
          // Кнопка «Стоп» прерывает текущий ответ, но НЕ выключает Wake Word
          scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS, "остановка ответа — возврат в ожидание");
        }
      }
    },
    [
      clearAutoRestartTimer,
      clearBargeInTimer,
      clearWakeRestartTimer,
      scheduleWakeListenRestart,
      setWakePhaseSync,
      stopListening,
      stopSpeechPlayback,
    ]
  );

  // Pause auto-dialog and Web Wake Word honestly when the browser tab goes to background
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== "visible") {
        if (
          wakeWordEnabledRef.current ||
          voiceSettingsRef.current.continuousDialog ||
          liveVoiceOpenRef.current
        ) {
          const wasWake = wakeWordEnabledRef.current;
          stopAllOutput(true);
          if (wasWake) {
            setWakePhaseSync("PAUSED");
            setVoiceError("Wake Word приостановлен: вкладка браузера ушла в фон.");
          } else {
            setVoiceError("Автодиалог поставлен на паузу: вкладка ушла в фон.");
          }
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [setWakePhaseSync, stopAllOutput]);

  // Helper: speak a message exactly once via singleton guard, then resume question or wake listening
  const speakAssistantText = useCallback(
    (messageId: string, text: string, allowAutoListenAfter: boolean, forceRepeat = false) => {
      if (!text.trim()) {
        if (wakeAckPendingRef.current) {
          wakeAckPendingRef.current = false;
          scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS, "пустое подтверждение — возврат");
        } else if (wakeReturnAfterSpeakRef.current) {
          wakeReturnAfterSpeakRef.current = false;
          scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS, "пустой ответ — возврат");
        }
        return;
      }
      if (!forceRepeat && spokenMessageIdsRef.current.has(messageId)) {
        if (wakeReturnAfterSpeakRef.current) {
          wakeReturnAfterSpeakRef.current = false;
          scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS, "повтор пропущен — возврат");
        }
        return;
      }
      // Self-echo guard: stop any active wake or command microphone BEFORE TTS starts
      clearWakeRestartTimer();
      clearAutoRestartTimer();
      clearBargeInTimer();
      bargeInInterruptedRef.current = false;
      bargeInErrorsRef.current = 0;
      bargeInModeRef.current = "off";
      ttsSpokenTextRef.current = text;
      stopListening(true);
      spokenMessageIdsRef.current.add(messageId);
      setSpeakingMessageId(messageId);

      // Update phase immediately so double-activation is blocked even before TTS onstart fires
      if (wakeAckPendingRef.current) {
        setWakePhaseSync("ACTIVATED", "озвучиваю «Да, сэр?»");
      } else if (wakeReturnAfterSpeakRef.current && wakeWordEnabledRef.current) {
        setWakePhaseSync("SPEAKING", "озвучиваю ответ ИИ");
      }

      const shouldEnableBargeIn =
        !wakeAckPendingRef.current &&
        (wakeWordEnabledRef.current ||
          liveVoiceOpenRef.current ||
          voiceSettingsRef.current.continuousDialog ||
          micPermissionStateRef.current === "granted");

      speakUltron(text, voiceSettingsRef.current, {
        onStart: () => {
          setIsSpeaking(true);
          isSpeakingRef.current = true;
          ttsStartedAtRef.current = Date.now();
          setCoreState("speaking");
          if (shouldEnableBargeIn) {
            clearBargeInTimer();
            bargeInTimerRef.current = window.setTimeout(() => {
              bargeInTimerRef.current = null;
              startBargeInListening();
            }, BARGE_IN_INITIAL_ECHO_GUARD_MS);
          }
        },
        onEnd: (completedNormally) => {
          clearBargeInTimer();
          const wasBargeIn = bargeInActiveRef.current;
          bargeInActiveRef.current = false;
          bargeInModeRef.current = "off";
          ttsSpokenTextRef.current = "";
          if (wasBargeIn || recognizerRef.current) {
            stopListening(true);
          }
          setIsSpeaking(false);
          isSpeakingRef.current = false;
          setSpeakingMessageId(null);

          if (bargeInInterruptedRef.current) {
            // Barge-in handler already cancelled TTS and scheduled immediate follow-up listening
            return;
          }
          setCoreState("idle");

          // Wake Word step 1 -> 2: finished saying "Да, сэр?" -> wait echo guard -> listen for question
          if (wakeAckPendingRef.current) {
            wakeAckPendingRef.current = false;
            if (!wakeWordEnabledRef.current || isVoicePausedRef.current) return;
            if (completedNormally) {
              setWakePhaseSync("LISTENING_FOR_QUESTION", "после «Да, сэр?»");
              wakeRestartTimerRef.current = window.setTimeout(() => {
                wakeRestartTimerRef.current = null;
                if (!wakeWordEnabledRef.current || isVoicePausedRef.current) return;
                wakeListeningModeRef.current = "command";
                void startListeningRef.current(true);
              }, WAKE_ECHO_GUARD_MS);
            } else {
              // Recovery: never stay stuck if browser interrupted "Да, сэр?"
              scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "сбой TTS «Да, сэр?» — восстановление");
            }
            return;
          }

          // Wake Word step 4 -> 1: finished speaking AI response -> wait echo guard -> wait for "МРХ"
          if (wakeReturnAfterSpeakRef.current) {
            wakeReturnAfterSpeakRef.current = false;
            if (wakeWordEnabledRef.current && !isVoicePausedRef.current) {
              scheduleWakeListenRestart(
                WAKE_ECHO_GUARD_MS,
                completedNormally ? "после ответа ИИ" : "после прерывания ответа"
              );
            }
            return;
          }

          const keepLiveTalk =
            assistantModeRef.current === "live_talk" && voiceDialogActiveRef.current;
          if (
            completedNormally &&
            allowAutoListenAfter &&
            !isVoicePausedRef.current &&
            (voiceSettingsRef.current.continuousDialog || liveVoiceOpenRef.current || keepLiveTalk)
          ) {
            scheduleAutoListenRestart(450);
          }
        },
        onError: (errMsg) => {
          clearBargeInTimer();
          const wasBargeIn = bargeInActiveRef.current;
          bargeInActiveRef.current = false;
          bargeInModeRef.current = "off";
          ttsSpokenTextRef.current = "";
          if (wasBargeIn || recognizerRef.current) {
            stopListening(true);
          }
          setIsSpeaking(false);
          isSpeakingRef.current = false;
          if (bargeInInterruptedRef.current) {
            return;
          }
          setVoiceError(errMsg);
          if (wakeAckPendingRef.current) {
            wakeAckPendingRef.current = false;
            if (wakeWordEnabledRef.current && !isVoicePausedRef.current) {
              setWakePhaseSync("LISTENING_FOR_QUESTION", "TTS недоступен — сразу слушаю вопрос");
              wakeRestartTimerRef.current = window.setTimeout(() => {
                wakeRestartTimerRef.current = null;
                if (!wakeWordEnabledRef.current || isVoicePausedRef.current) return;
                wakeListeningModeRef.current = "command";
                void startListeningRef.current(true);
              }, WAKE_ECHO_GUARD_MS);
            }
          } else if (wakeReturnAfterSpeakRef.current) {
            wakeReturnAfterSpeakRef.current = false;
            if (wakeWordEnabledRef.current && !isVoicePausedRef.current) {
              scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS, "ошибка TTS — возврат в ожидание");
            }
          }
        },
      });
    },
    [
      clearAutoRestartTimer,
      clearBargeInTimer,
      clearWakeRestartTimer,
      scheduleAutoListenRestart,
      scheduleWakeListenRestart,
      setWakePhaseSync,
      startBargeInListening,
      stopListening,
    ]
  );

  // Execute built-in Wake Word control commands (stop / pause / disable_voice)
  const handleWakeControlCommand = useCallback(
    (cmd: "stop" | "pause" | "disable_voice") => {
      if (cmd === "disable_voice") {
        wakeWordEnabledRef.current = false;
        setWakeWordEnabled(false);
        wakeGuardRef.current.reset(true);
        clearWakeRestartTimer();
        clearAutoRestartTimer();
        wakeAckPendingRef.current = false;
        wakeReturnAfterSpeakRef.current = false;
        streamAbortRef.current?.abort();
        streamAbortRef.current = null;
        setIsStreaming(false);
        stopSpeechPlayback();
        stopListening(true);
        setIsVoicePaused(false);
        isVoicePausedRef.current = false;
        setWakePhaseSync("OFF", "команда «выключи голосовой режим»");
        setCoreState("idle");
        setVoiceError("Голосовой режим и Wake Word выключены.");
        return;
      }
      if (cmd === "pause") {
        stopAllOutput(true);
        setWakePhaseSync("PAUSED", "команда «пауза»");
        setVoiceError("MRX на паузе. Нажмите «Продолжить» или ядро для возврата.");
        return;
      }
      // cmd === "stop"
      clearAutoRestartTimer();
      clearWakeRestartTimer();
      wakeAckPendingRef.current = false;
      wakeReturnAfterSpeakRef.current = false;
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      setIsStreaming(false);
      stopSpeechPlayback();
      stopListening(true);
      setCoreState("idle");
      if (wakeWordEnabledRef.current) {
        setIsVoicePaused(false);
        isVoicePausedRef.current = false;
        scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS, "команда «стоп» — возврат");
      }
    },
    [
      clearAutoRestartTimer,
      clearWakeRestartTimer,
      scheduleWakeListenRestart,
      setWakePhaseSync,
      stopAllOutput,
      stopListening,
      stopSpeechPlayback,
    ]
  );

  // Handle utterances captured while waiting for "МРХ" / "MRX" (0 cloud API calls)
  const handleWakeSpeechFinal = useCallback(
    (rawText: string) => {
      const cleaned = rawText.trim();
      if (!cleaned) return;
      // If TTS is active, only check barge-in interrupt commands (never treat TTS bleed as wake question)
      if (isSpeakingRef.current) {
        const bargeMatch = matchBargeInCommand(cleaned, {
          currentlySpokenText: ttsSpokenTextRef.current,
          elapsedSinceTtsStartMs: Date.now() - ttsStartedAtRef.current,
        });
        if (bargeMatch.matched) {
          handleVoiceBargeInInterrupt(bargeMatch.matchedPhrase);
        }
        return;
      }
      if (!wakeWordEnabledRef.current || isVoicePausedRef.current) return;
      const parsed = parseWakeUtterance(cleaned);

      if (parsed.controlCommand) {
        handleWakeControlCommand(parsed.controlCommand);
        return;
      }

      if (!parsed.matchedWakeWord) {
        // Ignore ambient speech that didn't include "МРХ" / "MRX"
        scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "фоновая речь без «МРХ»");
        return;
      }

      // Guard against double activation & self-triggering
      const gate = wakeGuardRef.current.tryActivate();
      if (!gate.accepted) {
        return;
      }
      setWakeActivationCount(gate.count);

      setLastRecognizedText(cleaned);
      autoDialogGuardRef.current.resetRetries();
      clearWakeRestartTimer();
      stopListening(true);

      // Combined phrase: "МРХ, открой YouTube" -> skip "Да, сэр?" and send immediately
      if (parsed.trailingText) {
        setInput(parsed.trailingText);
        wakeListeningModeRef.current = "command";
        wakeReturnAfterSpeakRef.current = true;
        setWakePhaseSync("PROCESSING", `активация #${gate.count}: ${parsed.trailingText}`);
        voiceTriggeredSendRef.current = true;
        void sendMessageRef.current(parsed.trailingText);
        return;
      }

      // Standard cycle: "МРХ" -> local TTS "Да, сэр?" -> echo guard -> LISTENING_FOR_QUESTION
      wakeAckPendingRef.current = true;
      wakeReturnAfterSpeakRef.current = false;
      setWakePhaseSync("ACTIVATED", `активация #${gate.count} — «Да, сэр?»`);
      speakAssistantText(makeId("ack"), WAKE_ACK_PHRASE, false, true);
    },
    [
      clearWakeRestartTimer,
      handleVoiceBargeInInterrupt,
      handleWakeControlCommand,
      scheduleWakeListenRestart,
      setWakePhaseSync,
      speakAssistantText,
      stopListening,
    ]
  );

  // Deliver recognized speech onto screen + input box; guard duplicates; auto-send in dialog/command mode
  const handleRecognizedText = useCallback(
    (rawText: string, autoSend: boolean) => {
      const cleaned = rawText.trim();
      if (!cleaned) {
        if (wakeWordEnabledRef.current && wakeListeningModeRef.current === "command") {
          scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "пустой вопрос — возврат");
        }
        return;
      }

      // If TTS is speaking, treat interrupt phrases exclusively as voice barge-in (never touch radar/camera)
      if (isSpeakingRef.current) {
        const bargeMatch = matchBargeInCommand(cleaned, {
          currentlySpokenText: ttsSpokenTextRef.current,
          elapsedSinceTtsStartMs: Date.now() - ttsStartedAtRef.current,
        });
        if (bargeMatch.matched) {
          handleVoiceBargeInInterrupt(bargeMatch.matchedPhrase);
        }
        return;
      }

      // Built-in voice control commands work in question mode too
      const wakeParsed = parseWakeUtterance(cleaned);
      if (wakeParsed.controlCommand) {
        handleWakeControlCommand(wakeParsed.controlCommand);
        return;
      }

      const effectiveText =
        wakeWordEnabledRef.current && wakeParsed.matchedWakeWord && wakeParsed.trailingText
          ? wakeParsed.trailingText
          : cleaned;

      if (!autoDialogGuardRef.current.shouldAcceptUtterance(effectiveText)) {
        if (wakeWordEnabledRef.current && wakeListeningModeRef.current === "command") {
          scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "дубль фразы отфильтрован");
        }
        return;
      }

      setLastRecognizedText(effectiveText);
      setInput(effectiveText);
      const rawCmd = parseRussianVoiceCommand(effectiveText);
      const isVoiceCommand = shouldExecuteCommandInMode(
        assistantModeRef.current,
        rawCmd,
        effectiveText
      );
      const shouldAutoSend =
        autoSend ||
        wakeWordEnabledRef.current ||
        liveVoiceOpenRef.current ||
        voiceSettingsRef.current.continuousDialog ||
        assistantModeRef.current === "live_talk" ||
        isVoiceCommand;
      if (shouldAutoSend) {
        if (wakeWordEnabledRef.current) {
          wakeReturnAfterSpeakRef.current = true;
          setWakePhaseSync("PROCESSING", `вопрос: ${effectiveText.slice(0, 48)}`);
        }
        voiceTriggeredSendRef.current = true;
        if (assistantModeRef.current === "live_talk") {
          voiceDialogActiveRef.current = true;
        }
        void sendMessageRef.current(effectiveText);
      }
    },
    [
      handleVoiceBargeInInterrupt,
      handleWakeControlCommand,
      scheduleWakeListenRestart,
      setWakePhaseSync,
    ]
  );

  // Fallback audio recorder -> Gemini 3.5 Transcribe server route
  const startGeminiRecorderFallback = useCallback(
    async (existingStream: MediaStream, autoSend: boolean) => {
      if (!isMediaRecorderSupported()) {
        releaseMicResources();
        setIsListening(false);
        setCoreState("error");
        setVoiceError("Запись аудио не поддерживается в этом браузере.");
        return;
      }

      setActiveSttLabel("Резерв: Gemini 3.5 Transcribe");
      recordedChunksRef.current = [];
      recordStopReasonRef.current = "send";
      const mimeType = pickSupportedRecorderMime();
      let recorder: MediaRecorder;
      try {
        recorder = mimeType
          ? new MediaRecorder(existingStream, { mimeType })
          : new MediaRecorder(existingStream);
      } catch {
        releaseMicResources();
        setIsListening(false);
        setCoreState("error");
        setVoiceError("Не удалось инициализировать запись микрофона.");
        return;
      }

      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const shouldSend = recordStopReasonRef.current === "send";
        const blob = new Blob(recordedChunksRef.current, {
          type: recorder.mimeType || mimeType || "audio/webm",
        });
        recordedChunksRef.current = [];
        mediaRecorderRef.current = null;
        releaseMicResources();
        setIsListening(false);

        if (!shouldSend) {
          setCoreState("idle");
          return;
        }

        setIsTranscribing(true);
        setCoreState("thinking");
        try {
          const result = await transcribeAudioBlob(blob);
          setVoiceError("");
          handleRecognizedText(result.text, autoSend);
        } catch (err) {
          setVoiceError(err instanceof Error ? err.message : "Ошибка расшифровки речи.");
          setCoreState("error");
        } finally {
          setIsTranscribing(false);
          setCoreState((prev) => (prev === "thinking" ? "idle" : prev));
        }
      };

      setIsListening(true);
      setCoreState("listening");
      setInterimTranscript("Идёт запись... нажмите микрофон, чтобы отправить");
      recorder.start();
    },
    [handleRecognizedText, releaseMicResources]
  );

  // Main voice input starter:
  // 1) Android APK / WebView with MrxAndroidBridge -> native Android SpeechRecognizer (ru-RU, 0 API)
  // 2) Browser -> Web Speech API (ru-RU, 0 API) WITHOUT holding an overlapping getUserMedia stream
  // 3) Audio is NEVER uploaded to Gemini/paid APIs unless user explicitly selects Gemini STT
  const startListening = useCallback(
    async (autoSendOverride?: boolean) => {
      if (isTranscribing) return;
      const autoSend = autoSendOverride ?? liveVoiceOpenRef.current;

      setVoiceError("");
      clearAutoRestartTimer();
      setIsVoicePaused(false);
      isVoicePausedRef.current = false;
      // Barge-in: stop active speech, streaming, and any stale mic stream before listening
      stopSpeechPlayback();
      releaseMicResources();
      if (isStreaming) {
        streamAbortRef.current?.abort();
        streamAbortRef.current = null;
        setIsStreaming(false);
      }

      const engine = voiceSettingsRef.current.sttEngine;

      // 1. Native Android SpeechRecognizer via MrxAndroidBridge (0 API cost, highest reliability in WebView)
      const nativeSpeech = isNativeSpeechAvailableViaBridge();
      if (nativeSpeech && engine !== "gemini") {
        if (!nativeSpeech.hasRecordAudioPermission || !nativeSpeech.available) {
          setVoiceError(nativeSpeech.message);
          setCoreState("error");
          return;
        }
        if (voiceSettingsRef.current.roboticTone) {
          playCorePulseTone("activate");
        }
        setActiveSttLabel("Android SpeechRecognizer (ru-RU)");
        setIsListening(true);
        setCoreState("listening");
        setInterimTranscript("Слушаю (ru-RU)...");

        let receivedFinal = false;
        const sid = wakeGuardRef.current.beginSession();
        const startRes = startNativeSpeechViaBridge((ev) => {
          if (!wakeGuardRef.current.isCurrentSession(sid)) return;
          if (ev.type === "ready") {
            setIsListening(true);
            setCoreState("listening");
          } else if (ev.type === "rms" && typeof ev.level === "number") {
            setMicLevel(ev.level);
          } else if (ev.type === "partial" && ev.text) {
            setInterimTranscript(ev.text);
            setInput(ev.text);
          } else if (ev.type === "final" && ev.text) {
            receivedFinal = true;
            setInterimTranscript("");
            setMicLevel(0);
            setIsListening(false);
            wakeGuardRef.current.clearHardwareErrors();
            handleRecognizedText(ev.text, autoSend);
          } else if (ev.type === "error") {
            setMicLevel(0);
            setIsListening(false);
            if (wakeWordEnabledRef.current && !isVoicePausedRef.current) {
              if (ev.code === "not-allowed" || ev.code === "service-not-allowed") {
                wakeWordEnabledRef.current = false;
                setWakeWordEnabled(false);
                setWakePhaseSync("ERROR", ev.message || "нет разрешения");
                setVoiceError(ev.message || "Нет разрешения RECORD_AUDIO.");
                setCoreState("error");
                return;
              }
              setCoreState("idle");
              scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, `ошибка вопроса (${ev.code || "speech"})`);
              return;
            }
            if (ev.code === "no-speech") {
              if (
                (voiceSettingsRef.current.continuousDialog || liveVoiceOpenRef.current) &&
                !isVoicePausedRef.current
              ) {
                const retry = autoDialogGuardRef.current.registerEmptyCycle();
                if (retry.canRetry) {
                  setVoiceError(`Тишина — повторная попытка (${retry.attempts}/3)...`);
                  setCoreState("idle");
                  scheduleAutoListenRestart(650);
                  return;
                }
                setIsVoicePaused(true);
                isVoicePausedRef.current = true;
                setVoiceError("Автодиалог на паузе после 3 тихих циклов. Нажмите «Продолжить».");
                setCoreState("idle");
                return;
              }
            }
            setVoiceError(ev.message || "Ошибка Android SpeechRecognizer.");
            setCoreState(ev.code === "no-speech" ? "idle" : "error");
          } else if (ev.type === "end") {
            setMicLevel(0);
            setIsListening(false);
            setInterimTranscript("");
            if (!receivedFinal) {
              setCoreState((prev) => (prev === "listening" ? "idle" : prev));
              if (
                wakeWordEnabledRef.current &&
                !isVoicePausedRef.current &&
                wakeListeningModeRef.current === "command" &&
                !wakeAckPendingRef.current &&
                !isSpeakingRef.current
              ) {
                scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "вопрос не задан — возврат");
              }
            }
          }
        });

        if (!startRes.started) {
          setVoiceError(startRes.message);
          setIsListening(false);
          setInterimTranscript("");
          if (wakeWordEnabledRef.current && !isVoicePausedRef.current) {
            scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "повтор после занятого микрофона");
          } else {
            setCoreState("error");
          }
        }
        return;
      }

      // 2. Explicit manual Gemini STT opt-in only (never triggered automatically)
      if (engine === "gemini") {
        const perm = await requestMicrophoneStream();
        if (!perm.stream) {
          const browserState = await queryBrowserMicPermission();
          if (browserState === "denied") {
            saveMicPermission("denied");
            setMicPermissionState("denied");
            setMicPermissionMessage(CHROME_MIC_INSTRUCTIONS_RU);
          }
          setVoiceError(perm.error || "Не удалось получить доступ к микрофону.");
          setCoreState("error");
          return;
        }
        saveMicPermission("granted");
        setMicPermissionState("granted");
        setMicPermissionMessage("Доступ к микрофону разрешён.");
        micStreamRef.current = perm.stream;
        attachMicMeter(perm.stream);
        if (voiceSettingsRef.current.roboticTone) {
          playCorePulseTone("activate");
        }
        await startGeminiRecorderFallback(perm.stream, autoSend);
        return;
      }

      // 3. Ensure microphone permission via getUserMedia({ audio: true }) on first launch
      //    (never show a RECORD_AUDIO error before requesting permission; immediately releases stream)
      const permRes = await requestOrVerifyMicPermission({ mode: "voice-start" });
      setMicSecureContext(permRes.secureContext);
      setMicPermissionState(permRes.state);
      setMicPermissionMessage(permRes.message);
      if (!permRes.granted) {
        if (wakeWordEnabledRef.current) {
          wakeWordEnabledRef.current = false;
          setWakeWordEnabled(false);
          setWakePhaseSync("ERROR", permRes.message);
        }
        setCoreState("error");
        setVoiceError(permRes.message);
        return;
      }

      // 4. Browser Web Speech API (SpeechRecognition / webkitSpeechRecognition, ru-RU, 0 API cost)
      const webSpeechAvailable = isSpeechRecognitionSupported();
      if (!webSpeechAvailable) {
        setCoreState("error");
        setVoiceError(
          "Распознавание речи Web Speech API не поддерживается в этом браузере. Используйте Google Chrome / Edge или Android APK с нативным SpeechRecognizer."
        );
        return;
      }

      // Stop any prior recognizer cleanly and assign a fresh sessionId so stale callbacks are ignored
      stopListening(true);
      const sid = wakeGuardRef.current.beginSession();

      if (voiceSettingsRef.current.roboticTone) {
        playCorePulseTone("activate");
      }

      setActiveSttLabel("Web Speech API (ru-RU)");
      let receivedFinal = false;
      const rec = createRussianRecognizer({
        silenceTimeoutMs: 1400,
        onStart: () => {
          if (!wakeGuardRef.current.isCurrentSession(sid)) return;
          setIsListening(true);
          setCoreState("listening");
          setInterimTranscript("Слушаю (ru-RU)...");
        },
        onInterim: (text) => {
          if (!wakeGuardRef.current.isCurrentSession(sid)) return;
          setInterimTranscript(text);
          setInput(text);
        },
        onFinal: (finalText) => {
          if (!wakeGuardRef.current.isCurrentSession(sid)) return;
          receivedFinal = true;
          setInterimTranscript("");
          setMicLevel(0);
          setIsListening(false);
          recognizerRef.current = null;
          wakeGuardRef.current.clearHardwareErrors();
          handleRecognizedText(finalText, autoSend);
        },
        onError: (code, msg) => {
          if (!wakeGuardRef.current.isCurrentSession(sid)) return;
          setMicLevel(0);
          setIsListening(false);
          recognizerRef.current = null;
          if (wakeWordEnabledRef.current && !isVoicePausedRef.current) {
            if (code === "not-allowed" || code === "service-not-allowed") {
              saveMicPermission("denied");
              setMicPermissionState("denied");
              setMicPermissionMessage("Доступ к микрофону заблокирован в настройках Chrome.");
              wakeWordEnabledRef.current = false;
              setWakeWordEnabled(false);
              setWakePhaseSync("ERROR", msg);
              setVoiceError(msg);
              setCoreState("error");
              return;
            }
            setCoreState("idle");
            scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, `ошибка вопроса (${code})`);
            return;
          }
          if (code === "no-speech") {
            const keepLiveTalk =
              assistantModeRef.current === "live_talk" && voiceDialogActiveRef.current;
            if (
              (voiceSettingsRef.current.continuousDialog || liveVoiceOpenRef.current || keepLiveTalk) &&
              !isVoicePausedRef.current
            ) {
              const retry = autoDialogGuardRef.current.registerEmptyCycle();
              if (retry.canRetry) {
                setVoiceError(`Тишина — повторная попытка (${retry.attempts}/3)...`);
                setCoreState("idle");
                scheduleAutoListenRestart(650);
                return;
              }
              voiceDialogActiveRef.current = false;
              setIsVoicePaused(true);
              isVoicePausedRef.current = true;
              setVoiceError("Автодиалог на паузе после 3 тихих циклов. Нажмите «Продолжить».");
              setCoreState("idle");
              return;
            }
          }
          if (code === "not-allowed" || code === "service-not-allowed") {
            saveMicPermission("denied");
            setMicPermissionState("denied");
            setMicPermissionMessage("Доступ к микрофону заблокирован в настройках Chrome.");
          }
          setVoiceError(msg);
          setCoreState(code === "no-speech" ? "idle" : "error");
        },
        onEnd: () => {
          if (!wakeGuardRef.current.isCurrentSession(sid)) return;
          setMicLevel(0);
          setIsListening(false);
          setInterimTranscript("");
          recognizerRef.current = null;
          setCoreState((prev) => (prev === "listening" ? "idle" : prev));
          if (
            !receivedFinal &&
            wakeWordEnabledRef.current &&
            !isVoicePausedRef.current &&
            wakeListeningModeRef.current === "command" &&
            !wakeAckPendingRef.current &&
            !isSpeakingRef.current
          ) {
            scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "вопрос завершён без речи — возврат");
          }
        },
      });

      if (!rec) {
        if (wakeWordEnabledRef.current && !isVoicePausedRef.current) {
          scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "повтор инициализации STT");
        } else {
          setCoreState("error");
          setVoiceError("Не удалось инициализировать Web Speech API (ru-RU).");
        }
        return;
      }

      recognizerRef.current = rec;
      setIsListening(true);
      setCoreState("listening");
      setInterimTranscript("Слушаю (ru-RU)...");
      try {
        rec.start();
      } catch (err) {
        recognizerRef.current = null;
        setIsListening(false);
        setInterimTranscript("");
        if (wakeWordEnabledRef.current && !isVoicePausedRef.current) {
          scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "перезапуск после InvalidStateError");
        } else {
          setCoreState("error");
          const errName = err instanceof Error ? err.name : "";
          setVoiceError(
            errName === "InvalidStateError"
              ? "Микрофон занят: распознавание уже запущено. Подождите секунду и повторите."
              : "Не удалось запустить распознавание речи. Проверьте разрешение микрофона и язык ru-RU."
          );
        }
      }
    },
    [
      attachMicMeter,
      clearAutoRestartTimer,
      handleRecognizedText,
      isStreaming,
      isTranscribing,
      releaseMicResources,
      scheduleAutoListenRestart,
      scheduleWakeListenRestart,
      setWakePhaseSync,
      startGeminiRecorderFallback,
      stopListening,
      stopSpeechPlayback,
    ]
  );

  // Foreground Wake Word listener for web browser / WebView (strict single listener, 0 API calls)
  const startWakeListening = useCallback(() => {
    if (!wakeWordEnabledRef.current || isVoicePausedRef.current) return;
    if (wakeAckPendingRef.current || isSpeakingRef.current) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") {
      setIsVoicePaused(true);
      isVoicePausedRef.current = true;
      setWakePhaseSync("PAUSED", "вкладка скрыта");
      setVoiceError("Wake Word на паузе: вкладка браузера ушла в фон.");
      return;
    }

    clearWakeRestartTimer();
    // Always invalidate previous session and tear down old recognizer BEFORE creating the new one
    stopListening(true);
    releaseMicResources();
    const sid = wakeGuardRef.current.beginSession();
    wakeListeningModeRef.current = "wake";
    setWakePhaseSync("WAITING_FOR_WAKE_WORD", "активный единственный слушатель");

    const nativeSpeech = isNativeSpeechAvailableViaBridge();
    if (nativeSpeech && nativeSpeech.hasRecordAudioPermission && nativeSpeech.available) {
      setActiveSttLabel("Android SpeechRecognizer · Wake Word");
      setIsListening(true);
      setCoreState("listening");
      let gotFinal = false;
      const startRes = startNativeSpeechViaBridge((ev) => {
        if (!wakeGuardRef.current.isCurrentSession(sid)) return;
        if (ev.type === "rms" && typeof ev.level === "number") {
          setMicLevel(ev.level);
        } else if (ev.type === "partial" && ev.text) {
          setInterimTranscript(ev.text);
        } else if (ev.type === "final" && ev.text) {
          gotFinal = true;
          setMicLevel(0);
          setInterimTranscript("");
          setIsListening(false);
          wakeGuardRef.current.clearHardwareErrors();
          handleWakeSpeechFinal(ev.text);
        } else if (ev.type === "error") {
          setMicLevel(0);
          setIsListening(false);
          if (ev.code === "not-allowed" || ev.code === "service-not-allowed") {
            wakeWordEnabledRef.current = false;
            setWakeWordEnabled(false);
            setWakePhaseSync("ERROR", ev.message || "нет разрешения");
            setVoiceError(ev.message || "Нет разрешения RECORD_AUDIO.");
            setCoreState("error");
            return;
          }
          if (ev.code === "audio-capture" || ev.code === "busy") {
            const recov = wakeGuardRef.current.registerHardwareError();
            if (!recov.canRecover) {
              wakeWordEnabledRef.current = false;
              setWakeWordEnabled(false);
              setWakePhaseSync("ERROR", "микрофон занят 5 раз подряд");
              setVoiceError(ev.message || "Микрофон недоступен после 5 попыток.");
              setCoreState("error");
              return;
            }
          }
          scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, `восстановление (${ev.code || "speech"})`);
        } else if (ev.type === "end" && !gotFinal) {
          setMicLevel(0);
          setIsListening(false);
          setInterimTranscript("");
          if (
            wakeWordEnabledRef.current &&
            !isVoicePausedRef.current &&
            wakeListeningModeRef.current === "wake" &&
            !wakeAckPendingRef.current &&
            !isSpeakingRef.current
          ) {
            scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "перезапуск цикла ожидания");
          }
        }
      });
      if (!startRes.started) {
        const recov = wakeGuardRef.current.registerHardwareError();
        if (recov.canRecover) {
          scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "повтор запуска SpeechRecognizer");
        } else {
          wakeWordEnabledRef.current = false;
          setWakeWordEnabled(false);
          setWakePhaseSync("ERROR", startRes.message);
          setIsListening(false);
          setVoiceError(startRes.message);
          setCoreState("error");
        }
      }
      return;
    }

    if (!isSpeechRecognitionSupported()) {
      wakeWordEnabledRef.current = false;
      setWakeWordEnabled(false);
      setWakePhaseSync("ERROR", "Web Speech API не поддерживается");
      setCoreState("error");
      setVoiceError(
        "Wake Word в браузере требует Web Speech API (Chrome / Edge). Для фоновой активации используйте Android APK с Vosk."
      );
      return;
    }

    setActiveSttLabel("Web Speech API (ru-RU) · Wake Word");
    let gotFinal = false;
    const rec = createRussianRecognizer({
      silenceTimeoutMs: 1100,
      onStart: () => {
        if (!wakeGuardRef.current.isCurrentSession(sid)) return;
        setIsListening(true);
        setCoreState("listening");
        setInterimTranscript("Ожидаю «МРХ» / «MRX»...");
      },
      onInterim: (text) => {
        if (!wakeGuardRef.current.isCurrentSession(sid)) return;
        setInterimTranscript(text);
      },
      onFinal: (finalText) => {
        if (!wakeGuardRef.current.isCurrentSession(sid)) return;
        gotFinal = true;
        setMicLevel(0);
        setInterimTranscript("");
        setIsListening(false);
        recognizerRef.current = null;
        wakeGuardRef.current.clearHardwareErrors();
        handleWakeSpeechFinal(finalText);
      },
      onError: (code, msg) => {
        if (!wakeGuardRef.current.isCurrentSession(sid)) return;
        setMicLevel(0);
        setIsListening(false);
        recognizerRef.current = null;
        if (code === "not-allowed" || code === "service-not-allowed") {
          saveMicPermission("denied");
          setMicPermissionState("denied");
          setMicPermissionMessage("Доступ к микрофону заблокирован в настройках Chrome.");
          wakeWordEnabledRef.current = false;
          setWakeWordEnabled(false);
          setWakePhaseSync("ERROR", msg);
          setVoiceError(msg);
          setCoreState("error");
          return;
        }
        if (code === "audio-capture") {
          const recov = wakeGuardRef.current.registerHardwareError();
          if (!recov.canRecover) {
            wakeWordEnabledRef.current = false;
            setWakeWordEnabled(false);
            setWakePhaseSync("ERROR", "микрофон недоступен 5 раз подряд");
            setVoiceError(msg);
            setCoreState("error");
            return;
          }
        }
        if (
          wakeWordEnabledRef.current &&
          !isVoicePausedRef.current &&
          wakeListeningModeRef.current === "wake" &&
          !wakeAckPendingRef.current &&
          !isSpeakingRef.current
        ) {
          scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, `восстановление (${code})`);
        }
      },
      onEnd: () => {
        if (!wakeGuardRef.current.isCurrentSession(sid)) return;
        setMicLevel(0);
        setIsListening(false);
        setInterimTranscript("");
        recognizerRef.current = null;
        setCoreState((prev) => (prev === "listening" ? "idle" : prev));
        if (
          !gotFinal &&
          wakeWordEnabledRef.current &&
          !isVoicePausedRef.current &&
          wakeListeningModeRef.current === "wake" &&
          !wakeAckPendingRef.current &&
          !isSpeakingRef.current
        ) {
          scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "перезапуск цикла ожидания");
        }
      },
    });

    if (!rec) {
      wakeWordEnabledRef.current = false;
      setWakeWordEnabled(false);
      setWakePhaseSync("ERROR", "ошибка создания Web Speech API");
      setVoiceError("Не удалось инициализировать Wake Word в браузере.");
      setCoreState("error");
      return;
    }

    recognizerRef.current = rec;
    try {
      rec.start();
    } catch {
      recognizerRef.current = null;
      scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "повтор старта SpeechRecognition");
    }
  }, [
    clearWakeRestartTimer,
    handleWakeSpeechFinal,
    releaseMicResources,
    scheduleWakeListenRestart,
    setWakePhaseSync,
    stopListening,
  ]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  useEffect(() => {
    startWakeListeningRef.current = startWakeListening;
  }, [startWakeListening]);

  // Read-only permission sync on mount (NEVER calls getUserMedia without a user action!)
  useEffect(() => {
    let active = true;
    let statusRef: PermissionStatus | null = null;
    const sec = checkSecureContext();
    setMicSecureContext(sec.secure);
    if (!sec.secure) {
      setMicPermissionState("insecure");
      return;
    }

    const syncFromStatus = (state: PermissionState) => {
      if (!active) return;
      if (state === "granted") {
        saveMicPermission("granted");
        setMicPermissionState("granted");
        setMicPermissionMessage("Доступ к микрофону разрешён.");
      } else if (state === "denied") {
        saveMicPermission("denied");
        setMicPermissionState("denied");
        setMicPermissionMessage("Доступ к микрофону заблокирован в настройках Chrome.");
      } else if (state === "prompt") {
        clearSavedMicPermission();
        setMicPermissionState("prompt");
        setMicPermissionMessage("");
      }
    };

    if (typeof navigator !== "undefined" && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "microphone" as PermissionName })
        .then((status) => {
          if (!active) return;
          statusRef = status;
          syncFromStatus(status.state);
          status.onchange = () => syncFromStatus(status.state);
        })
        .catch(() => {
          // Permissions API unavailable; rely on passive localStorage cache
        });
    }

    return () => {
      active = false;
      if (statusRef) {
        statusRef.onchange = null;
      }
    };
  }, []);

  const handleTestMicrophone = useCallback(async () => {
    if (isTestingMic) return;
    setIsTestingMic(true);
    setVoiceError("");
    // Release any running recognition so test stream has clean exclusive access
    stopListening(true);
    releaseMicResources();

    try {
      const res = await requestOrVerifyMicPermission({ mode: "test" });
      setMicSecureContext(res.secureContext);
      setMicPermissionState(res.state);
      setMicPermissionMessage(res.message);
      if (!res.granted) {
        setVoiceError(res.message);
        if (wakeWordEnabledRef.current) {
          wakeWordEnabledRef.current = false;
          setWakeWordEnabled(false);
          setWakePhaseSync("ERROR", res.message);
        }
      }
    } finally {
      setIsTestingMic(false);
    }
  }, [isTestingMic, releaseMicResources, setWakePhaseSync, stopListening]);

  useEffect(() => {
    return () => {
      stopListening(true);
      stopAllOutput();
    };
  }, [stopAllOutput, stopListening]);

  // Build effective persona prompt
  const effectivePersonaPrompt = (() => {
    const preset = PERSONA_PRESETS.find((p) => p.id === personaState.presetId);
    return [preset?.prompt ?? "", personaState.customPrompt].filter(Boolean).join("\n");
  })();

  // Core SSE streaming message sender
  const sendMessage = useCallback(
    async (textOverride?: string) => {
      const isVoiceTriggered = voiceTriggeredSendRef.current;
      voiceTriggeredSendRef.current = false;
      const currentMode = assistantModeRef.current;
      if (isVoiceTriggered && currentMode === "live_talk") {
        voiceDialogActiveRef.current = true;
      }
      const text = (textOverride ?? input).trim();
      const attached = imageAttachment;
      if ((!text && !attached) || isStreaming || !activeConv) {
        if (wakeWordEnabledRef.current && wakeReturnAfterSpeakRef.current && !isVoicePausedRef.current) {
          wakeReturnAfterSpeakRef.current = false;
          scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "пропуск отправки — возврат");
        }
        return;
      }

      setVoiceError("");
      stopSpeechPlayback();

      // Intercept module & Android Voice Control commands strictly gated by active Assistant Mode:
      // ULTRON ASSISTANT runs all commands; LIVE TALK & INTELLIGENCE never hijack casual talk/research.
      const rawMatchedVoiceCmd = !attached ? parseRussianVoiceCommand(text) : null;
      const matchedVoiceCmd = shouldExecuteCommandInMode(currentMode, rawMatchedVoiceCmd, text)
        ? rawMatchedVoiceCmd
        : null;
      if (matchedVoiceCmd) {
        const targetConvIdLocal = activeConv.id;
        const userCmdMsg: ChatMessage = {
          id: makeId("u"),
          role: "user",
          content: text,
          timestamp: Date.now(),
        };
        setInput("");

        // Handle MRX Radar voice commands ("МРХ, запусти радар", "МРХ, останови радар", "МРХ, покажи радар", "MRX SCAN", "MRX STOP SCAN")
        if (
          matchedVoiceCmd.id === "radar_start" ||
          matchedVoiceCmd.id === "radar_show" ||
          matchedVoiceCmd.id === "radar_stop"
        ) {
          const isRussianUtterance = /[а-яё]/i.test(text);
          let replyText = "";
          if (matchedVoiceCmd.id === "radar_stop") {
            if (radarScanningRef.current) {
              radarScanningRef.current = false;
              setRadarScanning(false);
            }
            replyText = isRussianUtterance
              ? "Радар остановлен."
              : "Radar scanning stopped.";
          } else if (matchedVoiceCmd.id === "radar_show") {
            setActiveTab("radar");
            replyText = isRussianUtterance
              ? radarScanningRef.current
                ? "Открываю MRX Радар. Сканирование уже активно."
                : "Открываю MRX Радар."
              : radarScanningRef.current
              ? "Opening MRX Radar. Scanning is already active."
              : "Opening MRX Radar.";
          } else {
            setActiveTab("radar");
            if (!radarScanningRef.current) {
              radarScanningRef.current = true;
              setRadarScanning(true);
            }
            replyText = isRussianUtterance
              ? "Да, сэр. Радар запущен."
              : "Yes, sir. Radar scanning started.";
          }

          const cmdReplyId = makeId("radar-cmd");
          const cmdReplyMsg: ChatMessage = {
            id: cmdReplyId,
            role: "assistant",
            content: replyText,
            timestamp: Date.now(),
          };
          setConversations((prev) =>
            prev.map((c) =>
              c.id === targetConvIdLocal
                ? {
                    ...c,
                    title: c.messages.length === 0 ? text.slice(0, 42) : c.title,
                    updatedAt: Date.now(),
                    messages: [...c.messages, userCmdMsg, cmdReplyMsg],
                  }
                : c
            )
          );
          if (
            isVoiceTriggered ||
            voiceSettingsRef.current.autoSpeak ||
            liveVoiceOpenRef.current ||
            wakeWordEnabledRef.current
          ) {
            speakAssistantText(cmdReplyId, replyText, false, false);
          } else if (wakeWordEnabledRef.current && wakeReturnAfterSpeakRef.current) {
            wakeReturnAfterSpeakRef.current = false;
            scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS);
          }
          return;
        }

        // Handle MRX Video Studio voice commands ("МРХ, создай видео", "МРХ, открой видеостудию", "МРХ, сгенерируй видео", "МРХ, создай видео из фотографии")
        if (isVideoStudioCommandId(matchedVoiceCmd.id)) {
          let nextMode: VideoGenerationMode = "text_to_video";
          let extractedPrompt = "";
          let replyText = "Открываю MRX Видеостудию.";

          if (matchedVoiceCmd.id === "video_create_image") {
            nextMode = "image_to_video";
            const imgPromptMatch = text.match(
              /(?:фотографи[ию]|фото|картинк[иу]|изображени[яе]|image\s+to\s+video)\s+(.+)$/i
            );
            extractedPrompt = imgPromptMatch?.[1]?.trim() || "";
            replyText =
              "Открываю MRX Видеостудию в режиме создания видео из фотографии. Загрузите фото и подтвердите генерацию.";
          } else if (matchedVoiceCmd.id === "video_create_text") {
            nextMode = "text_to_video";
            const textPromptMatch = text.match(
              /(?:создай|создать|сгенерируй|сгенерировать|сделай|generate|create)\s+(?:видео|video)\s+(?:про\s+|о\s+|на\s+тему\s+)?(.+)$/i
            );
            extractedPrompt = textPromptMatch?.[1]?.trim() || "";
            replyText = extractedPrompt
              ? "Открываю MRX Видеостудию и подставляю ваш промпт. Проверьте стоимость и подтвердите генерацию."
              : "Открываю MRX Видеостудию. Введите описание сцены, проверьте оценку кредитов и подтвердите генерацию.";
          } else {
            replyText = "Открываю модуль MRX Видеостудия.";
          }

          setVideoStudioInitialMode(nextMode);
          setVideoStudioInitialPrompt(extractedPrompt);
          setVideoStudioSeq((s) => s + 1);
          setActiveTab("video");

          const cmdReplyId = makeId("video-cmd");
          const cmdReplyMsg: ChatMessage = {
            id: cmdReplyId,
            role: "assistant",
            content: replyText,
            timestamp: Date.now(),
          };
          setConversations((prev) =>
            prev.map((c) =>
              c.id === targetConvIdLocal
                ? {
                    ...c,
                    title: c.messages.length === 0 ? text.slice(0, 42) : c.title,
                    updatedAt: Date.now(),
                    messages: [...c.messages, userCmdMsg, cmdReplyMsg],
                  }
                : c
            )
          );
          if (
            isVoiceTriggered ||
            voiceSettingsRef.current.autoSpeak ||
            liveVoiceOpenRef.current ||
            wakeWordEnabledRef.current
          ) {
            speakAssistantText(cmdReplyId, replyText, false, false);
          } else if (wakeWordEnabledRef.current && wakeReturnAfterSpeakRef.current) {
            wakeReturnAfterSpeakRef.current = false;
            scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS);
          }
          return;
        }

        // Handle built-in ULTRON Vision & Camera voice commands directly (never fake native Android camera launch)
        if (isVisionCameraCommandId(matchedVoiceCmd.id)) {
          let replyText = "";
          if (matchedVoiceCmd.id === "camera") {
            setVisionCameraOpen(true);
            setVisionAnalysisResult("");
            replyText =
              "Открываю встроенное окно камеры MRX Vision. Скажите «Что ты видишь?» или нажмите SNAPSHOT.";
          } else if (matchedVoiceCmd.id === "close_camera") {
            setVisionCameraOpen(false);
            setVisionFlashEnabled(false);
            replyText = "Камера MRX Vision закрыта, видеопоток остановлен.";
          } else if (matchedVoiceCmd.id === "switch_camera") {
            const nextFacing: CameraFacingMode =
              visionFacingMode === "environment" ? "user" : "environment";
            setVisionFacingMode(nextFacing);
            replyText =
              nextFacing === "user"
                ? "Переключаю на фронтальную камеру."
                : "Переключаю на основную камеру.";
          } else if (matchedVoiceCmd.id === "flash_on") {
            setVisionFlashEnabled(true);
            replyText = visionCameraOpen
              ? "Запрашиваю включение вспышки."
              : "Открываю камеру и запрашиваю вспышку.";
            if (!visionCameraOpen) setVisionCameraOpen(true);
          } else if (matchedVoiceCmd.id === "flash_off") {
            setVisionFlashEnabled(false);
            replyText = "Вспышка выключена.";
          } else if (matchedVoiceCmd.id === "take_photo") {
            setVisionCameraOpen(true);
            setVisionCaptureSeq((s) => s + 1);
            replyText = "Делаю снимок во встроенной камере MRX Vision.";
          } else {
            const preset = buildVisionPromptForCommand(
              matchedVoiceCmd.id as
                | "vision_what_see"
                | "vision_look_at_this"
                | "vision_describe_scene"
            );
            setVisionPendingPrompt(preset);
            setVisionAnalysisResult("");
            setVisionCameraOpen(true);
            setVisionCaptureSeq((s) => s + 1);
            replyText =
              "Делаю снимок в MRX Vision. Подтвердите отправку изображения на анализ.";
          }

          const cmdReplyId = makeId("vision-cmd");
          const cmdReplyMsg: ChatMessage = {
            id: cmdReplyId,
            role: "assistant",
            content: replyText,
            timestamp: Date.now(),
          };
          setConversations((prev) =>
            prev.map((c) =>
              c.id === targetConvIdLocal
                ? {
                    ...c,
                    title: c.messages.length === 0 ? text.slice(0, 42) : c.title,
                    updatedAt: Date.now(),
                    messages: [...c.messages, userCmdMsg, cmdReplyMsg],
                  }
                : c
            )
          );
          if (
            voiceSettingsRef.current.autoSpeak ||
            liveVoiceOpenRef.current ||
            wakeWordEnabledRef.current
          ) {
            speakAssistantText(cmdReplyId, replyText, false, false);
          } else if (wakeWordEnabledRef.current && wakeReturnAfterSpeakRef.current) {
            wakeReturnAfterSpeakRef.current = false;
            scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS);
          }
          return;
        }

        const resolution = resolveCommandExecution(matchedVoiceCmd, text, {
          userConfirmed: false,
        });

        if (resolution.requiresConfirmation) {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === targetConvIdLocal
                ? {
                    ...c,
                    title: c.messages.length === 0 ? text.slice(0, 42) : c.title,
                    updatedAt: Date.now(),
                    messages: [...c.messages, userCmdMsg],
                  }
                : c
            )
          );
          setPendingVoiceCmd({ cmd: matchedVoiceCmd, rawText: text });
          if (voiceSettingsRef.current.autoSpeak || liveVoiceOpenRef.current) {
            speakAssistantText(
              makeId("confirm"),
              `Требуется подтверждение: ${matchedVoiceCmd.label}.`,
              false,
              true
            );
          }
          return;
        }

        const cmdReplyId = makeId("cmd");
        const cmdReplyMsg: ChatMessage = {
          id: cmdReplyId,
          role: "assistant",
          content: resolution.message,
          timestamp: Date.now(),
        };
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConvIdLocal
              ? {
                  ...c,
                  title: c.messages.length === 0 ? text.slice(0, 42) : c.title,
                  updatedAt: Date.now(),
                  messages: [...c.messages, userCmdMsg, cmdReplyMsg],
                }
              : c
          )
        );
        if (voiceSettingsRef.current.autoSpeak || liveVoiceOpenRef.current || wakeWordEnabledRef.current) {
          speakAssistantText(cmdReplyId, resolution.message, false, false);
        } else if (wakeWordEnabledRef.current && wakeReturnAfterSpeakRef.current) {
          wakeReturnAfterSpeakRef.current = false;
          scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS);
        }
        return;
      }

      const userMsg: ChatMessage = {
        id: makeId("u"),
        role: "user",
        content: text || "Проанализируй прикреплённое изображение.",
        timestamp: Date.now(),
        mode: currentMode,
        imagePreview: attached?.previewUrl,
      };
      const assistantMsgId = makeId("a");
      const placeholderMsg: ChatMessage = {
        id: assistantMsgId,
        role: "assistant",
        content: "",
        timestamp: Date.now(),
        mode: currentMode,
        fallbackNotes: [],
      };

      const targetConvId = activeConv.id;
      const historyPayload = activeConv.messages.slice(-20).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      setConversations((prev) =>
        prev.map((c) => {
          if (c.id !== targetConvId) return c;
          const nextTitle =
            c.messages.length === 0
              ? (text || "Анализ изображения").slice(0, 42)
              : c.title;
          return {
            ...c,
            title: nextTitle,
            updatedAt: Date.now(),
            messages: [...c.messages, userMsg, placeholderMsg],
          };
        })
      );

      setInput("");
      setImageAttachment(null);
      setIsStreaming(true);
      setCoreState("thinking");

      const controller = new AbortController();
      streamAbortRef.current = controller;

      let fullText = "";
      let activeProvider: ProviderId | undefined;
      let activeModel: string | undefined;
      const fallbackNotes: string[] = [];

      try {
        const resp = await fetch("/api/chat/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            message: userMsg.content,
            history: historyPayload,
            mode: currentMode,
            image: attached
              ? {
                  mimeType: attached.mimeType,
                  dataBase64: attached.dataBase64,
                  name: attached.name,
                }
              : undefined,
            preferredProvider: providerOrder[0],
            fallbackOrder: providerOrder,
            selectedModels,
            autoFallback,
            personaPrompt: effectivePersonaPrompt,
          }),
        });

        if (!resp.ok || !resp.body) {
          throw new Error(`Ошибка сервера HTTP ${resp.status}`);
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let currentEvent = "message";

        const patchAssistant = (patch: Partial<ChatMessage>) => {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === targetConvId
                ? {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === assistantMsgId ? { ...m, ...patch } : m
                    ),
                  }
                : c
            )
          );
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) {
              currentEvent = "message";
              continue;
            }
            if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
              continue;
            }
            if (!line.startsWith("data:")) continue;
            const rawJson = line.slice(5).trim();
            if (!rawJson) continue;
            try {
              const data = JSON.parse(rawJson) as Record<string, unknown>;
              if (currentEvent === "meta") {
                activeProvider = data.provider as ProviderId;
                activeModel = typeof data.model === "string" ? data.model : undefined;
                patchAssistant({ provider: activeProvider, model: activeModel });
              } else if (currentEvent === "delta" && typeof data.text === "string" && data.text) {
                fullText += data.text;
                patchAssistant({ content: fullText });
              } else if (
                currentEvent === "sources" &&
                currentMode === "intelligence" &&
                Array.isArray(data.sources)
              ) {
                const validSources = (data.sources as Array<{ url?: unknown; title?: unknown }>)
                  .filter((s) => typeof s?.url === "string" && s.url.startsWith("http"))
                  .map((s) => ({
                    url: String(s.url),
                    title: typeof s.title === "string" && s.title.trim() ? s.title.trim() : undefined,
                  }));
                if (validSources.length > 0) {
                  patchAssistant({ sources: validSources });
                }
              } else if (currentEvent === "fallback" && typeof data.reason === "string" && data.reason) {
                fallbackNotes.push(data.reason);
                patchAssistant({ fallbackNotes: [...fallbackNotes] });
              } else if (currentEvent === "error") {
                throw new Error(
                  (typeof data.message === "string" && data.message) || "Ошибка ответа провайдера."
                );
              }
            } catch (e) {
              if (currentEvent === "error" && e instanceof Error) {
                throw e;
              }
            }
          }
        }

        setIsStreaming(false);
        streamAbortRef.current = null;

        // Auto-speak after response (when autoSpeak, Live Voice, Wake Word, or Live Talk voice loop is active)
        if (
          (voiceSettingsRef.current.autoSpeak ||
            liveVoiceOpenRef.current ||
            wakeWordEnabledRef.current ||
            (currentMode === "live_talk" && voiceDialogActiveRef.current)) &&
          fullText.trim()
        ) {
          speakAssistantText(assistantMsgId, fullText, true, false);
        } else {
          setCoreState("idle");
          if (wakeWordEnabledRef.current && wakeReturnAfterSpeakRef.current && !isVoicePausedRef.current) {
            wakeReturnAfterSpeakRef.current = false;
            scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS);
          }
        }
      } catch (err) {
        setIsStreaming(false);
        streamAbortRef.current = null;
        if (controller.signal.aborted) {
          setCoreState("idle");
          return;
        }
        const message = err instanceof Error ? err.message : "Сбой соединения.";
        setCoreState("error");
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === assistantMsgId
                      ? { ...m, content: fullText || message, error: !fullText }
                      : m
                  ),
                }
              : c
          )
        );
        if (wakeWordEnabledRef.current && wakeReturnAfterSpeakRef.current && !isVoicePausedRef.current) {
          wakeReturnAfterSpeakRef.current = false;
          scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS);
        }
      }
    },
    [
      activeConv,
      autoFallback,
      effectivePersonaPrompt,
      imageAttachment,
      input,
      isStreaming,
      providerOrder,
      scheduleWakeListenRestart,
      selectedModels,
      speakAssistantText,
      stopSpeechPlayback,
      visionCameraOpen,
      visionFacingMode,
    ]
  );

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  }, [sendMessage]);

  const handleAnalyzeVisionSnapshot = useCallback(
    async (snapshot: CapturedSnapshot, question: string) => {
      if (visionIsAnalyzing || !activeConv) return;
      const prompt = question.trim() || "Что ты видишь на этом снимке?";
      const targetConvId = activeConv.id;
      const userMsg: ChatMessage = {
        id: makeId("vis-u"),
        role: "user",
        content: prompt,
        timestamp: Date.now(),
        imagePreview: snapshot.previewUrl,
      };
      const assistantMsgId = makeId("vis-a");
      visionLastAnswerIdRef.current = assistantMsgId;
      const placeholderMsg: ChatMessage = {
        id: assistantMsgId,
        role: "assistant",
        content: "",
        timestamp: Date.now(),
        fallbackNotes: [],
      };

      setConversations((prev) =>
        prev.map((c) =>
          c.id === targetConvId
            ? {
                ...c,
                title: c.messages.length === 0 ? "Анализ камеры MRX Vision" : c.title,
                updatedAt: Date.now(),
                messages: [...c.messages, userMsg, placeholderMsg],
              }
            : c
        )
      );

      stopSpeechPlayback();
      setVisionIsAnalyzing(true);
      setVisionAnalysisResult("");
      setVisionAnalysisProviderLabel("");
      setCoreState("thinking");
      if (wakeWordEnabledRef.current) {
        wakeReturnAfterSpeakRef.current = true;
        setWakePhaseSync("PROCESSING", "анализ снимка MRX Vision");
      }

      let fullText = "";
      const fallbackNotes: string[] = [];
      try {
        const resp = await fetch("/api/chat/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: prompt,
            history: [],
            image: {
              mimeType: snapshot.mimeType,
              dataBase64: snapshot.dataBase64,
              name: "mrx_vision_snapshot.jpg",
            },
            preferredProvider: providerOrder[0],
            fallbackOrder: providerOrder,
            selectedModels,
            autoFallback,
            personaPrompt: effectivePersonaPrompt,
          }),
        });

        if (!resp.ok || !resp.body) {
          throw new Error(`Ошибка сервера HTTP ${resp.status}`);
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let currentEvent = "message";

        const patchAssistant = (patch: Partial<ChatMessage>) => {
          setConversations((prev) =>
            prev.map((c) =>
              c.id === targetConvId
                ? {
                    ...c,
                    messages: c.messages.map((m) =>
                      m.id === assistantMsgId ? { ...m, ...patch } : m
                    ),
                  }
                : c
            )
          );
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) {
              currentEvent = "message";
              continue;
            }
            if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
              continue;
            }
            if (!line.startsWith("data:")) continue;
            const rawJson = line.slice(5).trim();
            if (!rawJson) continue;
            try {
              const data = JSON.parse(rawJson) as Record<string, string>;
              if (currentEvent === "meta") {
                const label = `${data.providerName || data.provider} · ${data.model || "vision"}`;
                setVisionAnalysisProviderLabel(label);
                patchAssistant({ provider: data.provider as ProviderId, model: data.model });
              } else if (currentEvent === "delta" && data.text) {
                fullText += data.text;
                setVisionAnalysisResult(fullText);
                patchAssistant({ content: fullText });
              } else if (currentEvent === "fallback" && data.reason) {
                fallbackNotes.push(data.reason);
                patchAssistant({ fallbackNotes: [...fallbackNotes] });
              } else if (currentEvent === "error") {
                throw new Error(data.message || "Ошибка Vision AI.");
              }
            } catch (e) {
              if (currentEvent === "error" && e instanceof Error) throw e;
            }
          }
        }

        setVisionIsAnalyzing(false);
        if (fullText.trim()) {
          if (
            voiceSettingsRef.current.autoSpeak ||
            liveVoiceOpenRef.current ||
            wakeWordEnabledRef.current
          ) {
            speakAssistantText(assistantMsgId, fullText, false, true);
          } else {
            setCoreState("idle");
          }
        } else {
          setCoreState("idle");
          if (wakeWordEnabledRef.current && wakeReturnAfterSpeakRef.current) {
            wakeReturnAfterSpeakRef.current = false;
            scheduleWakeListenRestart(WAKE_ECHO_GUARD_MS, "пустой ответ Vision — возврат");
          }
        }
      } catch (err) {
        setVisionIsAnalyzing(false);
        const msg = err instanceof Error ? err.message : "Ошибка анализа изображения.";
        setVisionAnalysisResult(msg);
        setCoreState("error");
        setConversations((prev) =>
          prev.map((c) =>
            c.id === targetConvId
              ? {
                  ...c,
                  messages: c.messages.map((m) =>
                    m.id === assistantMsgId ? { ...m, content: msg, error: true } : m
                  ),
                }
              : c
          )
        );
        if (wakeWordEnabledRef.current && wakeReturnAfterSpeakRef.current) {
          wakeReturnAfterSpeakRef.current = false;
          scheduleWakeListenRestart(WAKE_WEB_RESTART_DELAY_MS, "ошибка Vision — возврат");
        }
      }
    },
    [
      activeConv,
      autoFallback,
      effectivePersonaPrompt,
      providerOrder,
      scheduleWakeListenRestart,
      selectedModels,
      setWakePhaseSync,
      speakAssistantText,
      stopSpeechPlayback,
      visionIsAnalyzing,
    ]
  );

  const handleToggleWakeWord = useCallback(async () => {
    if (wakeWordEnabledRef.current) {
      wakeWordEnabledRef.current = false;
      setWakeWordEnabled(false);
      wakeGuardRef.current.reset(true);
      clearWakeRestartTimer();
      clearAutoRestartTimer();
      wakeAckPendingRef.current = false;
      wakeReturnAfterSpeakRef.current = false;
      stopSpeechPlayback();
      stopListening(true);
      setIsVoicePaused(false);
      isVoicePausedRef.current = false;
      setWakePhaseSync("OFF", "выключен пользователем");
      setCoreState("idle");
      setVoiceError("");
    } else {
      // Request mic permission via getUserMedia({ audio: true }) on user toggle (non-native bridge)
      const nativeSpeech = isNativeSpeechAvailableViaBridge();
      if (!nativeSpeech) {
        const permRes = await requestOrVerifyMicPermission({ mode: "voice-start" });
        setMicSecureContext(permRes.secureContext);
        setMicPermissionState(permRes.state);
        setMicPermissionMessage(permRes.message);
        if (!permRes.granted) {
          setWakePhaseSync("ERROR", permRes.message);
          setVoiceError(permRes.message);
          setCoreState("error");
          return;
        }
      }
      wakeWordEnabledRef.current = true;
      setWakeWordEnabled(true);
      wakeGuardRef.current.reset(false);
      setWakeActivationCount(0);
      setIsVoicePaused(false);
      isVoicePausedRef.current = false;
      wakeAckPendingRef.current = false;
      wakeReturnAfterSpeakRef.current = false;
      setVoiceError("");
      autoDialogGuardRef.current.resetAll();
      startWakeListeningRef.current();
    }
  }, [clearAutoRestartTimer, clearWakeRestartTimer, setWakePhaseSync, stopListening, stopSpeechPlayback]);

  const handleCoreClick = () => {
    // Half-duplex / tap barge-in: tapping reactor/mic while speaking immediately interrupts TTS & listens!
    if (isSpeaking) {
      handleVoiceBargeInInterrupt("нажатие ядра");
      return;
    }
    if (isStreaming) {
      stopAllOutput(false);
      return;
    }
    if (isVoicePaused) {
      setVoiceError("");
      autoDialogGuardRef.current.resetRetries();
      setIsVoicePaused(false);
      isVoicePausedRef.current = false;
      if (wakeWordEnabledRef.current) {
        startWakeListeningRef.current();
      } else {
        void startListening(liveVoiceOpen || voiceSettings.continuousDialog);
      }
      return;
    }
    if (wakeWordEnabledRef.current && wakePhaseRef.current === "WAITING_FOR_WAKE_WORD") {
      clearWakeRestartTimer();
      wakeListeningModeRef.current = "command";
      setWakePhaseSync("LISTENING_FOR_QUESTION", "ручной запуск вопроса");
      void startListening(true);
      return;
    }
    if (isListening) {
      stopListening(false);
    } else {
      const autoSendOnStop =
        liveVoiceOpen || voiceSettings.continuousDialog || assistantMode === "live_talk";
      if (assistantMode === "live_talk") {
        voiceDialogActiveRef.current = true;
      }
      void startListening(autoSendOnStop);
    }
  };

  const handlePauseResumeVoice = () => {
    if (isVoicePaused) {
      setVoiceError("");
      autoDialogGuardRef.current.resetRetries();
      setIsVoicePaused(false);
      isVoicePausedRef.current = false;
      if (wakeWordEnabledRef.current) {
        startWakeListeningRef.current();
      } else {
        void startListening(true);
      }
    } else {
      stopAllOutput(true);
      setVoiceError("");
    }
  };

  const handleOpenLiveVoice = () => {
    setActiveTab("core");
    setIsVoicePaused(false);
    isVoicePausedRef.current = false;
    autoDialogGuardRef.current.resetAll();
    setLiveVoiceOpen(true);
    // Explicit user click triggers first-launch permission check via getUserMedia({ audio: true })
    setTimeout(() => {
      void (async () => {
        const nativeSpeech = isNativeSpeechAvailableViaBridge();
        if (!nativeSpeech) {
          const permRes = await requestOrVerifyMicPermission({ mode: "voice-start" });
          setMicSecureContext(permRes.secureContext);
          setMicPermissionState(permRes.state);
          setMicPermissionMessage(permRes.message);
          if (!permRes.granted) {
            setVoiceError(permRes.message);
            setCoreState("error");
            return;
          }
        }
        if (wakeWordEnabledRef.current) {
          startWakeListeningRef.current();
        } else {
          void startListeningRef.current(true);
        }
      })();
    }, 120);
  };

  const handleCloseLiveVoice = () => {
    setLiveVoiceOpen(false);
    if (!wakeWordEnabledRef.current) {
      stopAllOutput(false);
    }
  };

  const handleRepeatLast = () => {
    if (!lastAssistantMessage) return;
    speakAssistantText(lastAssistantMessage.id, lastAssistantMessage.content, false, true);
  };

  const handleNewConversation = () => {
    const conv = createEmptyConversation();
    setConversations((prev) => [conv, ...prev]);
    setActiveConvId(conv.id);
    setActiveTab("core");
    setMobileMenuOpen(false);
  };

  const handleDeleteConversation = (id: string) => {
    setConversations((prev) => {
      const filtered = prev.filter((c) => c.id !== id);
      if (filtered.length === 0) {
        const fresh = createEmptyConversation();
        setActiveConvId(fresh.id);
        return [fresh];
      }
      if (id === activeConvId) {
        setActiveConvId(filtered[0].id);
      }
      return filtered;
    });
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setVoiceError("Поддерживаются только изображения PNG, JPEG и WebP.");
      return;
    }
    if (file.size > 4.5 * 1024 * 1024) {
      setVoiceError("Размер изображения не должен превышать 4.5 МБ.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = dataUrl.indexOf(",");
      if (commaIdx < 0) return;
      setImageAttachment({
        mimeType: file.type,
        dataBase64: dataUrl.slice(commaIdx + 1),
        previewUrl: dataUrl,
        name: file.name,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    voiceDialogActiveRef.current = false;
    void sendMessage();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      voiceDialogActiveRef.current = false;
      void sendMessage();
    }
  };

  const configuredCount = providers.filter((p) => p.configured).length;
  const activePreset = PERSONA_PRESETS.find((p) => p.id === personaState.presetId);

  const navItems: Array<{ id: WorkspaceTab; label: string; icon: typeof Cpu }> = [
    { id: "core", label: "Ядро", icon: Cpu },
    { id: "agent", label: "Агент", icon: Bot },
    { id: "radar", label: "Радар", icon: Compass },
    { id: "video", label: "Видео", icon: Film },
    { id: "providers", label: "API", icon: SlidersHorizontal },
    { id: "android", label: "Android", icon: Smartphone },
  ];

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="p-4 flex items-center justify-between border-b border-white/8">
        <span className="font-display text-lg font-bold tracking-wider text-white whitespace-nowrap shrink-0">
          MRX <span className="text-rose-500">ULTRA X</span>
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Закрыть меню"
          className="lg:hidden min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="p-3 space-y-2">
        <button
          type="button"
          onClick={handleNewConversation}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-sm font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Новый диалог</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            handleOpenLiveVoice();
          }}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-200 transition-colors whitespace-nowrap cursor-pointer"
        >
          <Radio className="w-4 h-4 text-rose-400" />
          <span>Живой голос</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            setVisionCameraOpen(true);
          }}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-white/12 bg-white/[0.04] hover:bg-white/[0.09] text-xs font-medium text-zinc-200 transition-colors whitespace-nowrap cursor-pointer"
        >
          <Camera className="w-4 h-4 text-rose-400" />
          <span>Камера Vision</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            if (!radarScanningRef.current) {
              radarScanningRef.current = true;
              setRadarScanning(true);
            }
            setActiveTab("radar");
          }}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-200 transition-colors whitespace-nowrap cursor-pointer"
        >
          <Compass className="w-4 h-4 text-rose-400" />
          <span>MRX Радар</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            setActiveTab("video");
          }}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-medium text-rose-200 transition-colors whitespace-nowrap cursor-pointer"
        >
          <Film className="w-4 h-4 text-rose-400" />
          <span>MRX Видеостудия</span>
        </button>
      </div>

      <nav className="px-3 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                if (item.id === "radar" && !radarScanningRef.current) {
                  radarScanningRef.current = true;
                  setRadarScanning(true);
                }
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? "bg-white/10 text-white"
                  : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]"
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? "text-rose-400" : ""}`} />
              <span>{item.label}</span>
              {item.id === "providers" && providers.length > 0 && (
                <span className="ml-auto text-xs font-mono tabular-nums text-zinc-500">
                  {configuredCount}/{providers.length}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Saved conversations */}
      <div className="mt-6 px-3 flex-1 min-h-0 flex flex-col">
        <div className="px-3 pb-2 text-xs text-zinc-500">История диалогов</div>
        <div className="overflow-y-auto space-y-1 flex-1 pr-1">
          {conversations.map((conv) => {
            const isActive = conv.id === activeConv?.id && activeTab === "core";
            return (
              <div
                key={conv.id}
                className={`group flex items-center gap-1 rounded-lg transition-colors ${
                  isActive ? "bg-white/8 text-white" : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveConvId(conv.id);
                    setActiveTab("core");
                    setMobileMenuOpen(false);
                  }}
                  className="flex-1 min-w-0 text-left px-3 py-2 text-xs truncate cursor-pointer"
                >
                  {conv.title}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteConversation(conv.id)}
                  aria-label="Удалить диалог"
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 mr-1 rounded text-zinc-500 hover:text-rose-400 transition-opacity cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Voice / Persona trigger */}
      <div className="p-3 border-t border-white/8">
        <button
          type="button"
          onClick={() => {
            setVoicePanelOpen(true);
            setMobileMenuOpen(false);
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] text-left transition-colors cursor-pointer"
        >
          <Settings2 className="w-4 h-4 text-rose-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-medium text-zinc-100 truncate">
              {activePreset?.name || "Альтрон"}
            </div>
            <div className="text-[11px] text-zinc-500 truncate">
              Голос · {voiceSettings.autoSpeak ? "авто" : "ручной"} · {voiceSettings.pitch.toFixed(2)}
            </div>
          </div>
        </button>
      </div>
    </div>
  );

  const hasMessages = (activeConv?.messages.length ?? 0) > 0;

  const effectiveCoreState: CoreState = isTranscribing ? "thinking" : coreState;

  const voiceStatusHeadline = (() => {
    if (isVoicePaused) return "ГОЛОСОВОЙ КАНАЛ НА ПАУЗЕ";
    if (isTranscribing) return "РАСШИФРОВКА АУДИО";
    if (effectiveCoreState === "listening") return "СЛУШАЮ ВАС (RU-RU)";
    if (effectiveCoreState === "thinking") return "АНАЛИЗ ЗАПРОСА";
    if (effectiveCoreState === "speaking") return "ВОСПРОИЗВЕДЕНИЕ ОТВЕТА";
    if (effectiveCoreState === "error") return "ОШИБКА КАНАЛА";
    if (wakeWordEnabled) return `ОЖИДАНИЕ КОМАНДЫ «МРХ» · ${WAKE_PHASE_LABELS_RU[wakePhase].toUpperCase()}`;
    return "СИСТЕМА ГОТОВА · ОЖИДАНИЕ";
  })();

  const voiceStatusSubtext = (() => {
    if (interimTranscript) return `«${interimTranscript}»`;
    if (lastRecognizedText) return `Распознано: «${lastRecognizedText}»`;
    if (effectiveCoreState === "listening") return "Говорите команду или нажмите на сферу для остановки";
    if (effectiveCoreState === "speaking") return "Скажите «Стоп» или нажмите на сферу, чтобы перебить";
    if (effectiveCoreState === "thinking") return "Формирую ответ через активный AI-канал";
    if (isVoicePaused) return "Нажмите на сферу, чтобы возобновить голосовой режим";
    if (wakeWordEnabled) return "Скажите «МРХ» или нажмите на сферу для прямого ввода";
    return "Нажмите на сферу, чтобы задать голосовой вопрос";
  })();

  const micIndicatorLabel = (() => {
    if (isListening) return "Микрофон: слушаю";
    if (isVoicePaused) return "Микрофон: пауза";
    if (micPermissionState === "denied" || !micSecureContext) return "Микрофон: блок";
    if (wakeWordEnabled) return "Микрофон: Wake";
    return "Микрофон: готов";
  })();

  const audioIndicatorLabel = (() => {
    if (isSpeaking) return "Речь активна";
    if (voiceSettings.autoSpeak) return "Аудио: авто";
    return "Аудио: ручной";
  })();

  const activeModeConfig = getAssistantModeConfig(assistantMode);
  const suggestedVoiceCommands = activeModeConfig.suggestedPrompts;

  const renderModeIcon = (modeId: AssistantMode, active: boolean) => {
    const cls = `w-3.5 h-3.5 shrink-0 transition-colors duration-200 ${
      active ? "text-[#FF3535]" : "text-zinc-500"
    }`;
    if (modeId === "live_talk") return <MessageCircle className={cls} />;
    if (modeId === "intelligence") return <Globe className={cls} />;
    return <Terminal className={cls} />;
  };

  const handleSelectMode = (nextMode: AssistantMode) => {
    if (nextMode === assistantMode) return;
    setAssistantMode(nextMode);
    assistantModeRef.current = nextMode;
    setVoiceError("");
  };

  const renderModeSelector = () => (
    <div
      role="tablist"
      aria-label="Режимы работы MRX ULTRA X"
      className="grid grid-cols-3 gap-1 p-1 rounded-xl border border-white/[0.08] bg-[#07070b]/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
    >
      {ASSISTANT_MODES.map((m) => {
        const active = assistantMode === m.id;
        return (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={active}
            title={m.description}
            onClick={() => handleSelectMode(m.id)}
            className={`group flex items-center justify-center gap-1.5 sm:gap-2 px-2 sm:px-3 py-2 min-h-[38px] rounded-lg border text-[11px] sm:text-xs font-display font-semibold tracking-wider transition-all duration-200 cursor-pointer whitespace-nowrap overflow-hidden ${
              active
                ? "border-[#FF1010]/70 bg-gradient-to-b from-[#FF1010]/22 to-[#990000]/28 text-white shadow-[0_0_18px_rgba(255,16,16,0.22)]"
                : "border-transparent bg-transparent text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]"
            }`}
          >
            {renderModeIcon(m.id, active)}
            <span className="truncate">{m.label}</span>
          </button>
        );
      })}
    </div>
  );

  const renderBrandEmblem = (className = "w-5 h-5") => (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <polygon
        points="16,2 28,9 28,23 16,30 4,23 4,9"
        stroke="#FF1010"
        strokeWidth="1.75"
        fill="rgba(153,0,0,0.18)"
      />
      <circle cx="16" cy="16" r="6" stroke="#FF3535" strokeWidth="1.5" />
      <circle cx="16" cy="16" r="2.2" fill="#FF3535" />
    </svg>
  );

  return (
    <div className="h-screen w-full bg-[#020203] text-zinc-100 flex items-center justify-center lg:p-3 overflow-hidden">
      {/* Desktop-style Dark Futuristic Assistant Window */}
      <div className="w-full h-full max-w-[1560px] bg-[#040406] lg:rounded-2xl lg:border lg:border-white/[0.08] lg:shadow-[0_0_90px_rgba(0,0,0,0.95)] flex overflow-hidden relative">
        {/* Subtle top crimson hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#FF1010]/45 to-transparent z-30"
        />

        {/* Slim Vertical Navigation Sidebar (Desktop) */}
        <aside className="hidden lg:flex w-[72px] shrink-0 border-r border-white/[0.07] bg-[#07070a] flex-col items-center py-3.5 justify-between z-20">
          <div className="flex flex-col items-center gap-4 w-full px-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab("core");
                setHistoryDrawerOpen(false);
              }}
              title="MRX ULTRA X — Главное ядро"
              aria-label="MRX ULTRA X — Главное ядро"
              className="w-11 h-11 rounded-xl border border-[#FF1010]/35 bg-[#0c080a] hover:border-[#FF3535]/70 flex items-center justify-center transition-colors cursor-pointer"
            >
              {renderBrandEmblem("w-5 h-5")}
            </button>

            <nav className="flex flex-col items-center gap-1.5 w-full">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const isVideo = item.id === "video";
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === "radar" && !radarScanningRef.current) {
                        radarScanningRef.current = true;
                        setRadarScanning(true);
                      }
                      setActiveTab(item.id);
                    }}
                    title={isVideo ? "MRX VIDEO STUDIO" : item.label}
                    className={`w-full py-2 px-1 rounded-xl flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-all duration-200 cursor-pointer whitespace-nowrap ${
                      active
                        ? "bg-red-600/20 text-white border border-[#FF1010]/60 shadow-[0_0_14px_rgba(255,16,16,0.3)]"
                        : isVideo
                        ? "text-red-200 hover:text-white bg-red-950/20 hover:bg-red-950/40 border border-red-500/30 hover:border-red-500/60 hover:shadow-[0_0_12px_rgba(255,16,16,0.25)]"
                        : "text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.04] border border-transparent"
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active || isVideo ? "text-[#FF3535]" : ""}`} />
                    <span className="truncate max-w-full">{isVideo ? "Студия" : item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex flex-col items-center gap-1.5 w-full px-2 pt-3 border-t border-white/[0.06]">
            <button
              type="button"
              onClick={handleNewConversation}
              title="Новый диалог"
              aria-label="Новый диалог"
              className="w-11 h-10 rounded-xl bg-red-600/90 hover:bg-red-500 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setHistoryDrawerOpen((v) => !v)}
              title="История диалогов"
              aria-label="История диалогов"
              className={`w-11 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer border ${
                historyDrawerOpen
                  ? "bg-red-600/15 border-[#FF1010]/40 text-[#FF3535]"
                  : "border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.05]"
              }`}
            >
              <History className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setVisionCameraOpen(true)}
              title="Камера MRX Vision"
              aria-label="Камера MRX Vision"
              className={`w-11 h-10 rounded-xl flex items-center justify-center transition-colors cursor-pointer border ${
                visionCameraOpen
                  ? "bg-red-600/15 border-[#FF1010]/40 text-[#FF3535]"
                  : "border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.05]"
              }`}
            >
              <Camera className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setVoicePanelOpen(true)}
              title="Настройки голоса и персоны"
              aria-label="Настройки голоса и персоны"
              className="w-11 h-10 rounded-xl text-zinc-400 hover:text-white hover:bg-white/[0.05] flex items-center justify-center transition-colors cursor-pointer"
            >
              <Settings2 className="w-4 h-4" />
            </button>
          </div>
        </aside>

        {/* Slide-over Conversation History Drawer (Desktop) */}
        {historyDrawerOpen && (
          <div className="hidden lg:flex w-[264px] shrink-0 border-r border-white/[0.07] bg-[#07070b] flex-col z-20">
            <div className="h-13 px-4 border-b border-white/[0.06] flex items-center justify-between">
              <span className="font-display text-xs font-semibold tracking-[0.12em] uppercase text-zinc-200">
                История диалогов
              </span>
              <button
                type="button"
                onClick={() => setHistoryDrawerOpen(false)}
                aria-label="Закрыть историю"
                className="p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-white/[0.05] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-white/[0.06]">
              <button
                type="button"
                onClick={handleNewConversation}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-medium text-white transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Новый диалог</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
              {conversations.map((conv) => {
                const isActive = conv.id === activeConv?.id && activeTab === "core";
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center gap-1 rounded-lg transition-colors ${
                      isActive
                        ? "bg-red-600/12 border border-[#FF1010]/30 text-white"
                        : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200 border border-transparent"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setActiveConvId(conv.id);
                        setActiveTab("core");
                      }}
                      className="flex-1 min-w-0 text-left px-3 py-2 text-xs truncate cursor-pointer"
                    >
                      {conv.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteConversation(conv.id)}
                      aria-label="Удалить диалог"
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 mr-1 rounded text-zinc-500 hover:text-[#FF3535] transition-opacity cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="p-3 border-t border-white/[0.06] text-[11px] text-zinc-500 flex items-center justify-between">
              <span className="truncate">{activePreset?.name || "Альтрон"}</span>
              <span className="font-mono tabular-nums text-zinc-400">
                {configuredCount}/{providers.length || 3} API
              </span>
            </div>
          </div>
        )}

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="w-[272px] h-full bg-[#07070a] border-r border-white/10">
              {renderSidebarContent()}
            </div>
            <div
              className="flex-1 bg-black/75"
              onClick={() => setMobileMenuOpen(false)}
            />
          </div>
        )}

        {/* Main Content Area */}
        <div className="flex-1 min-w-0 flex flex-col relative bg-[#040406]">
          {/* Minimal Futuristic Top Bar: Logo & Title + Mic & Audio Status Indicators */}
          <header className="h-13 shrink-0 border-b border-white/[0.06] bg-[#050508] px-3 sm:px-5 flex items-center justify-between gap-3 z-20">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Открыть меню"
                className="lg:hidden min-w-[38px] min-h-[38px] -ml-1 flex items-center justify-center rounded-lg text-zinc-300 hover:bg-white/[0.06] cursor-pointer"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2.5 shrink-0">
                <span className="lg:hidden">{renderBrandEmblem("w-4 h-4")}</span>
                <span className="font-display font-bold text-sm sm:text-base tracking-[0.12em] text-white whitespace-nowrap shrink-0">
                  MRX <span className="text-[#FF1010]">ULTRA X</span>
                </span>
              </div>
              <span className="hidden md:inline text-xs text-zinc-600" aria-hidden="true">
                /
              </span>
              <span className="hidden md:inline text-xs text-zinc-400 whitespace-nowrap truncate">
                {activeTab === "core"
                  ? `${providerOrder[0].toUpperCase()} · ${selectedModels[providerOrder[0]] || "auto"}`
                  : navItems.find((n) => n.id === activeTab)?.label}
              </span>
            </div>

            {/* Microphone & Audio Status Indicators + Primary Voice Action */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  isListening ? stopListening(false) : void startListening(false)
                }
                title={micIndicatorLabel}
                aria-label={micIndicatorLabel}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isListening
                    ? "border-[#FF1010]/65 bg-red-600/20 text-white"
                    : micPermissionState === "denied" || !micSecureContext
                    ? "border-red-900/60 bg-red-950/30 text-red-300"
                    : "border-white/[0.08] bg-[#0a0a0e] hover:border-red-500/40 text-zinc-300"
                }`}
              >
                {isListening || micPermissionState !== "denied" ? (
                  <Mic className={`w-3.5 h-3.5 ${isListening ? "text-[#FF3535]" : "text-zinc-400"}`} />
                ) : (
                  <MicOff className="w-3.5 h-3.5 text-red-400" />
                )}
                <span className="hidden sm:inline">{micIndicatorLabel}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleWakeWord}
                title="Wake Word «МРХ» / «MRX»"
                className={`flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  wakeWordEnabled
                    ? "border-[#FF1010]/60 bg-red-600/18 text-red-100"
                    : "border-white/[0.08] bg-[#0a0a0e] hover:border-red-500/40 text-zinc-400"
                }`}
              >
                <Radio className={`w-3.5 h-3.5 ${wakeWordEnabled ? "text-[#FF3535]" : "text-zinc-500"}`} />
                <span className="hidden md:inline">
                  МРХ: {wakeWordEnabled ? `ON · ${wakeActivationCount}` : "OFF"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (isSpeaking) stopSpeechPlayback();
                  else setVoicePanelOpen(true);
                }}
                title={audioIndicatorLabel}
                aria-label={audioIndicatorLabel}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSpeaking
                    ? "border-[#FF1010]/65 bg-red-600/20 text-white"
                    : "border-white/[0.08] bg-[#0a0a0e] hover:border-red-500/40 text-zinc-300"
                }`}
              >
                {voiceSettings.autoSpeak || isSpeaking ? (
                  <Volume2 className={`w-3.5 h-3.5 ${isSpeaking ? "text-[#FF3535]" : "text-zinc-400"}`} />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-zinc-500" />
                )}
                <span className="hidden sm:inline">{audioIndicatorLabel}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("video")}
                title="MRX VIDEO STUDIO — Генератор ИИ-видео"
                aria-label="MRX VIDEO STUDIO"
                className={`flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg border text-xs font-display font-semibold tracking-wider uppercase transition-all duration-300 whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === "video"
                    ? "border-[#FF1010] bg-gradient-to-r from-red-600/35 via-red-950/60 to-red-600/35 text-white shadow-[0_0_20px_rgba(255,16,16,0.45)]"
                    : "border-[#FF1010]/40 bg-gradient-to-r from-[#120608] to-[#1c080a] text-red-200 hover:text-white hover:border-[#FF3535] hover:shadow-[0_0_16px_rgba(255,16,16,0.3)]"
                }`}
              >
                <Film className={`w-3.5 h-3.5 ${activeTab === "video" ? "text-[#FF3535] animate-pulse" : "text-rose-400"}`} />
                <span className="hidden sm:inline">VIDEO STUDIO</span>
                <span className="sm:hidden">STUDIO</span>
              </button>

              <button
                type="button"
                onClick={handleOpenLiveVoice}
                className="flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg bg-[#d91414] hover:bg-[#ff1f1f] text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Живой голос</span>
              </button>
            </div>
          </header>

          {/* Active Workspace View */}
          <main className="flex-1 min-h-0 relative overflow-hidden">
            {activeTab === "core" && (
              <div className="h-full flex flex-col relative bg-[radial-gradient(circle_at_50%_40%,rgba(153,0,0,0.12)_0%,#040406_54%,#020203_100%)]">
                <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 relative z-10">
                  {!hasMessages ? (
                    <div className="min-h-full max-w-4xl mx-auto py-3 sm:py-6 flex flex-col items-center justify-center text-center">
                      {/* Dominant Centered Holographic Particle Sphere + Audio Wave */}
                      <ReactorCore
                        state={effectiveCoreState}
                        size="lg"
                        audioLevel={micLevel}
                        voiceLoopState={voiceLoopState}
                        readMicTimeDomain={readMicTimeDomain}
                        showAudioWave
                        hideCaption
                        onClick={handleCoreClick}
                      />

                      {/* Active Mode & Voice Status Displayed Beneath the Sphere */}
                      <div className="mt-3 sm:mt-4 flex flex-col items-center gap-1.5 max-w-xl px-2 transition-all duration-200">
                        <div className="flex items-center justify-center gap-2 px-3 py-1 rounded-lg border border-[#FF1010]/45 bg-[#120608]/90 text-[11px] font-display font-semibold tracking-[0.14em] uppercase text-red-100 shadow-[0_0_16px_rgba(255,16,16,0.16)] transition-all duration-200">
                          {renderModeIcon(assistantMode, true)}
                          <span>{activeModeConfig.activeBadgeText}</span>
                        </div>
                        <div className="font-display text-xs sm:text-sm font-semibold tracking-[0.18em] uppercase text-white mt-0.5">
                          {voiceStatusHeadline}
                        </div>
                        <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed min-h-[20px]">
                          {voiceStatusSubtext}
                        </p>

                        {(isStreaming || isSpeaking || isListening || lastAssistantMessage) && (
                          <div className="mt-1 flex items-center justify-center gap-2">
                            {(isStreaming || isSpeaking || isListening) && (
                              <button
                                type="button"
                                onClick={() => stopAllOutput(false)}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#FF1010]/50 bg-red-600/18 hover:bg-red-600/30 text-xs font-medium text-red-100 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Square className="w-3 h-3 fill-current" />
                                <span>Стоп</span>
                              </button>
                            )}
                            {lastAssistantMessage && (
                              <button
                                type="button"
                                onClick={handleRepeatLast}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/10 bg-[#0a0a0e] hover:border-red-500/40 text-xs font-medium text-zinc-200 transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <RotateCcw className="w-3.5 h-3.5 text-[#FF3535]" />
                                <span>Повторить</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="max-w-3xl mx-auto py-5 space-y-6">
                      {/* Compact pinned reactor indicator with STOP & REPEAT */}
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.07]">
                        <div className="flex items-center gap-3 min-w-0">
                          <ReactorCore
                            state={effectiveCoreState}
                            size="sm"
                            audioLevel={micLevel}
                            onClick={handleCoreClick}
                          />
                          <div className="min-w-0">
                            <div className="font-display text-sm font-semibold text-white truncate">
                              {activeConv?.title}
                            </div>
                            <div className="flex items-center gap-2 text-xs text-zinc-400 truncate">
                              <span className="text-[#FF3535] font-display font-semibold tracking-wider">
                                {activeModeConfig.label}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{voiceStatusHeadline}</span>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {lastAssistantMessage && (
                            <button
                              type="button"
                              onClick={handleRepeatLast}
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0d0d12] border border-white/10 hover:border-red-500/40 text-xs font-medium text-zinc-100 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-[#FF3535]" />
                              <span>Повторить</span>
                            </button>
                          )}
                          {(isStreaming || isSpeaking || isListening) && (
                            <button
                              type="button"
                              onClick={() => stopAllOutput(false)}
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600/20 hover:bg-red-600/35 border border-[#FF1010]/50 text-xs font-medium text-red-100 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Square className="w-3 h-3 fill-current" />
                              <span>Стоп</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {activeConv?.messages.map((msg) => (
                        <div
                          key={msg.id}
                          className={
                            msg.role === "user" ? "flex justify-end" : "flex justify-start"
                          }
                        >
                          {msg.role === "user" ? (
                            <div className="max-w-[85%] rounded-2xl bg-[#111116] border border-white/10 px-4 py-3 space-y-2">
                              {msg.imagePreview && (
                                <img
                                  src={msg.imagePreview}
                                  alt="Вложение пользователя"
                                  className="max-h-56 rounded-lg object-contain border border-white/10"
                                />
                              )}
                              <p className="text-[15px] text-white whitespace-pre-wrap leading-relaxed">
                                {msg.content}
                              </p>
                            </div>
                          ) : (
                            <div className="w-full max-w-[92%] space-y-2">
                              {msg.fallbackNotes && msg.fallbackNotes.length > 0 && (
                                <div className="text-xs text-red-200 bg-red-950/30 border border-red-500/25 rounded-lg px-3 py-1.5">
                                  Резервное переключение: {msg.fallbackNotes.join(" · ")}
                                </div>
                              )}
                              <div
                                className={`text-[15px] leading-relaxed ${
                                  msg.error ? "text-[#FF3535]" : "text-zinc-200"
                                }`}
                              >
                                {msg.content ? (
                                  <MessageContent content={msg.content} />
                                ) : (
                                  <span className="text-zinc-500 text-sm">
                                    Обработка запроса...
                                  </span>
                                )}
                              </div>
                              {msg.mode === "intelligence" && msg.sources && msg.sources.length > 0 && (
                                <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
                                  <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                                    Проверенные источники
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {msg.sources.map((src, idx) => (
                                      <a
                                        key={`${msg.id}-src-${idx}`}
                                        href={src.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#FF1010]/30 bg-[#0b0709] hover:border-[#FF3535]/70 hover:bg-red-950/30 text-[11px] text-zinc-200 transition-colors max-w-[260px]"
                                      >
                                        <Globe className="w-3 h-3 text-[#FF3535] shrink-0" />
                                        <span className="truncate">{src.title || src.url}</span>
                                      </a>
                                    ))}
                                  </div>
                                </div>
                              )}
                              {msg.content && (
                                <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500 pt-1">
                                  {msg.provider && (
                                    <span className="font-mono">
                                      {msg.provider}
                                      {msg.model ? ` · ${msg.model}` : ""}
                                    </span>
                                  )}
                                  {speakingMessageId === msg.id && isSpeaking ? (
                                    <button
                                      type="button"
                                      onClick={stopSpeechPlayback}
                                      className="flex items-center gap-1 text-[#FF3535] hover:text-white transition-colors cursor-pointer"
                                    >
                                      <Square className="w-3 h-3 fill-current" />
                                      <span>STOP</span>
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        speakAssistantText(msg.id, msg.content, false, true)
                                      }
                                      className="flex items-center gap-1 hover:text-zinc-200 transition-colors cursor-pointer"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      <span>REPEAT</span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                      <div ref={messagesEndRef} />
                    </div>
                  )}
                </div>

                {/* Bottom Area: Three-Mode Selector + Suggested Voice Commands + Minimal Dark Composer */}
                <div className="shrink-0 relative z-10 px-3 sm:px-6 pt-2 pb-[calc(64px+env(safe-area-inset-bottom))] lg:pb-4 bg-gradient-to-t from-[#030305] via-[#040406]/95 to-transparent">
                  <div className="max-w-3xl mx-auto space-y-2.5">
                    {renderModeSelector()}

                    {!hasMessages && (
                      <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                        {suggestedVoiceCommands.map((item) => (
                          <button
                            key={item.label}
                            type="button"
                            onClick={() => {
                              voiceTriggeredSendRef.current = true;
                              void sendMessage(item.command);
                            }}
                            className="px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#0a0a0e] hover:border-[#FF1010]/50 hover:bg-red-950/25 text-xs text-zinc-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {voiceError && (
                      <div className="space-y-2 text-xs text-red-100 bg-red-950/40 border border-[#FF1010]/35 rounded-lg px-3 py-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <span>{voiceError}</span>
                          <button
                            type="button"
                            onClick={() => setVoiceError("")}
                            aria-label="Скрыть уведомление"
                            className="text-red-300 hover:text-white cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {(micPermissionState === "denied" || !micSecureContext) && (
                          <p className="text-[11px] leading-relaxed text-red-100/85 border-t border-red-500/20 pt-2">
                            {!micSecureContext
                              ? "Откройте приложение по адресу HTTPS или http://localhost для доступа к микрофону."
                              : CHROME_MIC_INSTRUCTIONS_RU}
                          </p>
                        )}
                        {(micPermissionState === "denied" ||
                          micPermissionState === "insecure" ||
                          micPermissionState === "unsupported") && (
                          <button
                            type="button"
                            onClick={() => void handleTestMicrophone()}
                            disabled={isTestingMic}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md border border-[#FF1010]/45 bg-red-600/20 hover:bg-red-600/30 text-[11px] font-semibold tracking-wider text-red-100 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Mic className="w-3.5 h-3.5 text-[#FF3535]" />
                            <span>{isTestingMic ? "ПРОВЕРЯЮ..." : "ПРОВЕРИТЬ МИКРОФОН"}</span>
                          </button>
                        )}
                      </div>
                    )}

                    {(interimTranscript || lastRecognizedText || isTranscribing) && hasMessages && (
                      <div className="flex items-center justify-between gap-2 text-xs text-red-300 px-2">
                        <span className="truncate">
                          {isTranscribing
                            ? "Расшифровка аудио через Gemini 3.5 Transcribe..."
                            : interimTranscript
                            ? `${activeSttLabel}: ${interimTranscript}`
                            : `Распознано (${activeSttLabel}): «${lastRecognizedText}»`}
                        </span>
                        {!interimTranscript && !isTranscribing && lastRecognizedText && (
                          <button
                            type="button"
                            onClick={() => setLastRecognizedText("")}
                            aria-label="Скрыть распознанный текст"
                            className="text-zinc-500 hover:text-zinc-200 cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}

                    {imageAttachment && (
                      <div className="flex items-center gap-3 px-3 py-2 rounded-lg bg-[#0d0d12] border border-white/10 w-fit">
                        <img
                          src={imageAttachment.previewUrl}
                          alt={imageAttachment.name}
                          className="w-10 h-10 rounded object-cover"
                        />
                        <span className="text-xs text-zinc-300 max-w-[200px] truncate">
                          {imageAttachment.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => setImageAttachment(null)}
                          aria-label="Удалить изображение"
                          className="text-zinc-500 hover:text-white cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}

                    <form
                      onSubmit={handleSubmit}
                      className="flex items-end gap-1.5 sm:gap-2 rounded-xl border border-white/[0.09] bg-[#09090d] p-1.5 sm:p-2 focus-within:border-[#FF1010]/55 transition-colors"
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={handleFileChange}
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        aria-label="Прикрепить изображение"
                        className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
                      >
                        <ImagePlus className="w-4.5 h-4.5" />
                      </button>

                      <textarea
                        rows={1}
                        value={input}
                        onChange={(e) => setInput(e.target.value)}
                        onKeyDown={handleKeyDown}
                        placeholder={activeModeConfig.placeholder}
                        className="flex-1 min-w-0 bg-transparent text-sm sm:text-[15px] text-white placeholder:text-zinc-500 resize-none py-2 px-1 max-h-32 focus:outline-none"
                      />

                      <button
                        type="button"
                        disabled={isTranscribing}
                        onClick={() =>
                          isListening ? stopListening(false) : void startListening(false)
                        }
                        aria-label={isListening ? "Остановить микрофон" : "Голосовой ввод"}
                        className={`min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-40 ${
                          isListening
                            ? "bg-[#d91414] text-white"
                            : "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                        }`}
                      >
                        {isListening ? <MicOff className="w-4.5 h-4.5" /> : <Mic className="w-4.5 h-4.5" />}
                      </button>

                      {isStreaming ? (
                        <button
                          type="button"
                          onClick={() => stopAllOutput(false)}
                          aria-label="Остановить ответ"
                          className="min-w-[40px] min-h-[40px] rounded-lg bg-[#d91414] hover:bg-[#ff1f1f] flex items-center justify-center text-white transition-colors cursor-pointer shrink-0"
                        >
                          <Square className="w-4 h-4 fill-current" />
                        </button>
                      ) : (
                        <button
                          type="submit"
                          disabled={!input.trim() && !imageAttachment}
                          aria-label="Отправить сообщение"
                          className="min-w-[40px] min-h-[40px] rounded-lg bg-[#d91414] hover:bg-[#ff1f1f] disabled:opacity-30 flex items-center justify-center text-white transition-colors cursor-pointer shrink-0"
                        >
                          <Send className="w-4 h-4" />
                        </button>
                      )}
                    </form>
                  </div>
                </div>
              </div>
            )}

            {activeTab === "agent" && (
              <AgentView
                plans={agentPlans}
                onPlansChange={setAgentPlans}
                providerOrder={providerOrder}
                selectedModels={selectedModels}
                autoFallback={autoFallback}
              />
            )}

            {activeTab === "providers" && (
              <ProvidersView
                providers={providers}
                loadingStatus={loadingProviders}
                onRefreshStatus={() => void fetchProviderStatus()}
                providerOrder={providerOrder}
                onOrderChange={setProviderOrder}
                selectedModels={selectedModels}
                onModelChange={(p, m) =>
                  setSelectedModels((prev) => ({ ...prev, [p]: m }))
                }
                autoFallback={autoFallback}
                onAutoFallbackChange={setAutoFallback}
              />
            )}

            {activeTab === "android" && <AndroidView />}
            {activeTab === "radar" && (
              <MrxRadarView
                open={true}
                onClose={() => {
                  radarScanningRef.current = false;
                  setRadarScanning(false);
                  setActiveTab("core");
                }}
                coreState={coreState}
                scanning={radarScanning}
                onScanningChange={(next) => {
                  radarScanningRef.current = next;
                  setRadarScanning(next);
                }}
                onStatusNotice={(msg) => setVoiceError(msg)}
                isAndroidBridgeActive={detectAppRuntime().mode === "android-bridge"}
              />
            )}

            {activeTab === "video" && (
              <VideoStudioView
                voiceSettings={voiceSettings}
                history={videoHistory}
                onHistoryChange={setVideoHistory}
                initialMode={videoStudioInitialMode}
                initialPrompt={videoStudioInitialPrompt}
                modeRequestSeq={videoStudioSeq}
                onStatusNotice={(msg) => setVoiceError(msg)}
              />
            )}
          </main>

          {/* Mobile Bottom Thumb-Zone Navigation */}
          <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-14 pb-safe border-t border-white/[0.08] bg-[#060608]/95 grid grid-cols-6">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === "radar" && !radarScanningRef.current) {
                      radarScanningRef.current = true;
                      setRadarScanning(true);
                    }
                    setActiveTab(item.id);
                  }}
                  className={`flex flex-col items-center justify-center gap-0.5 px-1 text-[10px] sm:text-[11px] font-medium transition-colors cursor-pointer ${
                    active ? "text-[#FF3535]" : "text-zinc-500"
                  }`}
                >
                  <Icon className="w-4.5 h-4.5 shrink-0" />
                  <span className="truncate max-w-full">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Live Voice Mode Stage */}
      <LiveVoiceModal
        open={liveVoiceOpen}
        onClose={handleCloseLiveVoice}
        coreState={coreState}
        loopState={voiceLoopState}
        micLevel={micLevel}
        readMicTimeDomain={readMicTimeDomain}
        isListening={isListening}
        isTranscribing={isTranscribing}
        isStreaming={isStreaming}
        isSpeaking={isSpeaking}
        isPaused={isVoicePaused}
        continuousDialog={voiceSettings.continuousDialog}
        onToggleContinuous={() =>
          setVoiceSettings((prev) => ({
            ...prev,
            continuousDialog: !prev.continuousDialog,
          }))
        }
        wakeWordEnabled={wakeWordEnabled}
        wakePhase={wakePhase}
        wakeActivationCount={wakeActivationCount}
        wakeLog={wakeLog}
        onToggleWakeWord={handleToggleWakeWord}
        activeSttLabel={activeSttLabel}
        transcriptText={interimTranscript || lastRecognizedText}
        assistantText={lastAssistantMessage?.content || ""}
        errorText={voiceError}
        onToggleMic={handleCoreClick}
        onPauseResume={handlePauseResumeVoice}
        onStop={() => stopAllOutput(false)}
        onRepeat={handleRepeatLast}
        canRepeat={Boolean(lastAssistantMessage)}
        micPermissionState={micPermissionState}
        micSecureContext={micSecureContext}
        isTestingMic={isTestingMic}
        onTestMicrophone={() => void handleTestMicrophone()}
      />

      {/* Voice & Persona Drawer */}
      <VoicePanel
        open={voicePanelOpen}
        onClose={() => setVoicePanelOpen(false)}
        voiceSettings={voiceSettings}
        onVoiceChange={setVoiceSettings}
        presetId={personaState.presetId}
        customPersonaPrompt={personaState.customPrompt}
        onPersonaChange={(presetId, customPrompt) =>
          setPersonaState({ presetId, customPrompt })
        }
        micPermissionState={micPermissionState}
        micPermissionMessage={micPermissionMessage}
        micSecureContext={micSecureContext}
        isTestingMic={isTestingMic}
        onTestMicrophone={() => void handleTestMicrophone()}
      />

      {/* ULTRON Vision Browser Camera Modal */}
      <VisionCameraModal
        open={visionCameraOpen}
        onClose={() => {
          setVisionCameraOpen(false);
          setVisionFlashEnabled(false);
        }}
        coreState={coreState}
        facingMode={visionFacingMode}
        onFacingModeChange={setVisionFacingMode}
        flashEnabled={visionFlashEnabled}
        onFlashChange={setVisionFlashEnabled}
        captureSeq={visionCaptureSeq}
        pendingPrompt={visionPendingPrompt}
        onPendingPromptConsumed={() => setVisionPendingPrompt("")}
        onAnalyzeSnapshot={(snap, prompt) => void handleAnalyzeVisionSnapshot(snap, prompt)}
        isAnalyzing={visionIsAnalyzing}
        analysisResult={visionAnalysisResult}
        analysisProviderLabel={visionAnalysisProviderLabel}
        onRepeatAnswer={() => {
          if (visionAnalysisResult.trim()) {
            speakAssistantText(
              visionLastAnswerIdRef.current || makeId("vis-rep"),
              visionAnalysisResult,
              false,
              true
            );
          }
        }}
        canRepeatAnswer={Boolean(visionAnalysisResult.trim())}
        onStatusNotice={(msg) => setVoiceError(msg)}
        preferredProviderLabel={providerOrder[0].toUpperCase()}
      />

      {/* Confirmation dialog for sensitive ULTRON Voice Control commands */}
      {pendingVoiceCmd && activeConv && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-xl border border-amber-500/35 bg-[#0e0e13] p-6 space-y-4">
            <h3 className="font-display text-lg font-semibold text-white">
              Подтверждение команды
            </h3>
            <p className="text-sm text-zinc-200">{pendingVoiceCmd.cmd.label}</p>
            <p className="text-xs text-amber-200/90 leading-relaxed">
              {pendingVoiceCmd.cmd.confirmationReason}
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingVoiceCmd(null)}
                className="px-4 py-2 rounded-lg text-sm text-zinc-300 hover:bg-white/8 transition-colors cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => {
                  const { cmd, rawText } = pendingVoiceCmd;
                  setPendingVoiceCmd(null);
                  const resolution = resolveCommandExecution(cmd, rawText, {
                    userConfirmed: true,
                  });
                  const replyId = makeId("cmd");
                  setConversations((prev) =>
                    prev.map((c) =>
                      c.id === activeConv.id
                        ? {
                            ...c,
                            updatedAt: Date.now(),
                            messages: [
                              ...c.messages,
                              {
                                id: replyId,
                                role: "assistant",
                                content: resolution.message,
                                timestamp: Date.now(),
                              },
                            ],
                          }
                        : c
                    )
                  );
                  if (voiceSettingsRef.current.autoSpeak || liveVoiceOpenRef.current) {
                    speakAssistantText(replyId, resolution.message, false, false);
                  }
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
