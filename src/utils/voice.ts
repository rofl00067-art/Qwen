import type { VoiceSettings } from "../types";

interface SpeechRecognitionResultEventLike {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((ev: SpeechRecognitionResultEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(): boolean {
  return Boolean(getSpeechRecognitionCtor());
}

export function isMediaRecorderSupported(): boolean {
  return typeof window !== "undefined" && typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function getRussianVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSynthesisSupported()) return [];
  const all = window.speechSynthesis.getVoices();
  const ru = all.filter((v) => v.lang.toLowerCase().startsWith("ru"));
  return ru.length > 0 ? ru : all.slice(0, 12);
}

export function explainMicError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : "";
  const msg = err instanceof Error ? err.message : String(err);
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || /denied/i.test(msg)) {
    return "Доступ к микрофону заблокирован. Нажмите на значок замка/настроек слева от адреса → «Настройки сайта» → «Микрофон» → «Разрешить».";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "Микрофон не найден. Подключите микрофон или проверьте системные настройки аудио.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Микрофон занят другим приложением. Закройте его и повторите попытку.";
  }
  if (name === "SecurityError") {
    return "Доступ к микрофону заблокирован политикой безопасности (требуется HTTPS или localhost).";
  }
  return `Ошибка доступа к микрофону: ${msg || "неизвестная причина"}`;
}

export async function requestMicrophoneStream(): Promise<{
  stream: MediaStream | null;
  error: string | null;
}> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    return {
      stream: null,
      error: "Браузер не предоставляет API микрофона (getUserMedia). Откройте приложение по HTTPS или в Chrome.",
    };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    return { stream, error: null };
  } catch (err) {
    return { stream: null, error: explainMicError(err) };
  }
}

export function pickSupportedRecorderMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
    "audio/ogg",
  ];
  for (const m of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      // ignore
    }
  }
  return "";
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      if (comma < 0) reject(new Error("Не удалось закодировать аудио."));
      else resolve(result.slice(comma + 1));
    };
    reader.onerror = () => reject(new Error("Ошибка чтения аудиозаписи."));
    reader.readAsDataURL(blob);
  });
}

export async function transcribeAudioBlob(blob: Blob): Promise<{ text: string; modelUsed?: string }> {
  if (blob.size < 400) {
    throw new Error("Запись слишком короткая. Удерживайте микрофон или говорите немного дольше.");
  }
  const base64 = await blobToBase64(blob);
  const resp = await fetch("/api/voice/transcribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mimeType: blob.type || "audio/webm",
      dataBase64: base64,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as { text?: string; error?: string; modelUsed?: string };
  if (!resp.ok || !data.text) {
    throw new Error(data.error || "Сервер не смог распознать речь.");
  }
  return { text: data.text.trim(), modelUsed: data.modelUsed };
}

export function cleanTextForSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " Фрагмент кода выведен на экран. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^#+\s*/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[•·▸]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function createRussianRecognizer(handlers: {
  onStart?: () => void;
  onSpeechStart?: () => void;
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (code: string, msg: string) => void;
  onEnd: () => void;
  silenceTimeoutMs?: number;
}): SpeechRecognitionLike | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = "ru-RU";
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 1;

  const silenceMs = handlers.silenceTimeoutMs ?? 1400;
  let lastFinal = "";
  let lastInterim = "";
  let deliveredFinal = false;
  let sawError = false;
  let abortedByUser = false;
  let silenceTimer: ReturnType<typeof setTimeout> | null = null;

  const clearSilenceTimer = () => {
    if (silenceTimer !== null) {
      clearTimeout(silenceTimer);
      silenceTimer = null;
    }
  };

  const deliverOnce = (text: string) => {
    const clean = text.trim();
    if (!clean || deliveredFinal) return;
    deliveredFinal = true;
    clearSilenceTimer();
    handlers.onFinal(clean);
  };

  const scheduleSilenceStop = () => {
    clearSilenceTimer();
    if (silenceMs <= 0) return;
    silenceTimer = setTimeout(() => {
      if (deliveredFinal || abortedByUser) return;
      try {
        rec.stop();
      } catch {
        const fallbackText = (lastFinal || lastInterim).trim();
        if (fallbackText) deliverOnce(fallbackText);
      }
    }, silenceMs);
  };

  // Allow caller to mark explicit cancel vs stop
  const originalAbort = rec.abort.bind(rec);
  rec.abort = () => {
    abortedByUser = true;
    clearSilenceTimer();
    originalAbort();
  };

  if ("onstart" in rec) {
    (rec as unknown as { onstart: (() => void) | null }).onstart = () => {
      handlers.onStart?.();
    };
  }
  if (handlers.onSpeechStart) {
    (rec as unknown as { onspeechstart?: (() => void) | null }).onspeechstart = () => {
      handlers.onSpeechStart?.();
    };
  }

  rec.onresult = (event) => {
    let finalText = "";
    let interimText = "";
    // Rebuild across ALL results (0..length-1) so Android Chrome doesn't drop/duplicate segments
    for (let i = 0; i < event.results.length; i++) {
      const result = event.results[i];
      const text = result?.[0]?.transcript?.trim() ?? "";
      if (!text) continue;
      if (result.isFinal) {
        finalText += (finalText ? " " : "") + text;
      } else {
        interimText += (interimText ? " " : "") + text;
      }
    }

    lastFinal = finalText;
    lastInterim = interimText;

    const merged = `${finalText} ${interimText}`.trim();
    if (merged) {
      handlers.onInterim(merged);
      scheduleSilenceStop();
    }

    if (finalText && !interimText && !deliveredFinal) {
      deliverOnce(finalText);
    }
  };

  rec.onerror = (ev) => {
    clearSilenceTimer();
    const code = ev.error ?? "unknown";
    if (code === "aborted") {
      if (!abortedByUser) {
        sawError = true;
        handlers.onError("aborted", "Распознавание речи было прервано. Проверьте, не занят ли микрофон.");
      }
      return;
    }
    sawError = true;
    const map: Record<string, string> = {
      "no-speech": "Нет результата: речь не обнаружена. Говорите ближе к микрофону.",
      "not-allowed": "Доступ к микрофону заблокирован в браузере. Нажмите на значок настроек слева от адреса → «Настройки сайта» → «Микрофон» → «Разрешить».",
      "service-not-allowed": "Сервис распознавания речи заблокирован браузером или политикой WebView.",
      "audio-capture": "Микрофон не найден или занят другим приложением.",
      network: "Ошибка сети сервиса распознавания Web Speech API.",
      "language-not-supported": "Язык ru-RU не поддерживается этим браузером.",
    };
    handlers.onError(code, map[code] ?? `Ошибка распознавания речи (${code}).`);
  };

  rec.onend = () => {
    clearSilenceTimer();
    if (!abortedByUser && !deliveredFinal) {
      // Flush final text or last interim phrase so quick commands are never lost
      const fallbackText = (lastFinal || lastInterim).trim();
      if (fallbackText) {
        deliverOnce(fallbackText);
      } else if (!sawError) {
        handlers.onError("no-speech", "Нет результата: речь не распознана.");
      }
    }
    handlers.onEnd();
  };

  return rec;
}

// Strict singleton playback guard — prevents double-speaking and stale callbacks
let activeSpeechRunId = 0;
let activeAudioEl: HTMLAudioElement | null = null;
let activeAudioAbort: AbortController | null = null;
let audioCtx: AudioContext | null = null;
let activeTtsAnalyser: AnalyserNode | null = null;
let activeTtsSource: MediaElementAudioSourceNode | null = null;
let activeTtsTimeData: Uint8Array<ArrayBuffer> | null = null;
let speechKeepAliveTimer: number | null = null;

function clearSpeechKeepAlive(): void {
  if (speechKeepAliveTimer !== null) {
    window.clearInterval(speechKeepAliveTimer);
    speechKeepAliveTimer = null;
  }
}

function detachTtsAnalyser(): void {
  if (activeTtsSource) {
    try {
      activeTtsSource.disconnect();
    } catch {
      // ignore
    }
    activeTtsSource = null;
  }
  if (activeTtsAnalyser) {
    try {
      activeTtsAnalyser.disconnect();
    } catch {
      // ignore
    }
    activeTtsAnalyser = null;
  }
  activeTtsTimeData = null;
}

function attachTtsAnalyser(audio: HTMLAudioElement): void {
  detachTtsAnalyser();
  const ctx = ensureAudioContext();
  if (!ctx) return;
  try {
    const src = ctx.createMediaElementSource(audio);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.72;
    src.connect(analyser);
    analyser.connect(ctx.destination);
    activeTtsSource = src;
    activeTtsAnalyser = analyser;
    activeTtsTimeData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
  } catch {
    detachTtsAnalyser();
  }
}

/**
 * Reads real-time TTS RMS amplitude and signed time-domain waveform samples (-1..1)
 * when an HTMLAudioElement TTS stream is active.
 * Returns { available: false, level: 0 } for browser SpeechSynthesis where OS does not expose PCM data.
 */
export function readActiveTtsAudio(outSamples?: number[]): { available: boolean; level: number } {
  if (
    !activeTtsAnalyser ||
    !activeTtsTimeData ||
    !activeAudioEl ||
    activeAudioEl.paused ||
    activeAudioEl.ended
  ) {
    return { available: false, level: 0 };
  }
  try {
    activeTtsAnalyser.getByteTimeDomainData(activeTtsTimeData);
    const len = activeTtsTimeData.length;
    if (len === 0) return { available: false, level: 0 };
    let sumSq = 0;
    for (let i = 0; i < len; i++) {
      const norm = (activeTtsTimeData[i] - 128) / 128;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / len);
    const level = rms < 0.01 ? 0 : Math.min(1, (rms - 0.01) * 4.0);
    if (outSamples) {
      for (let i = 0; i < outSamples.length; i++) {
        const idx = Math.min(len - 1, Math.floor((i / outSamples.length) * len));
        outSamples[i] = (activeTtsTimeData[idx] - 128) / 128;
      }
    }
    return { available: true, level };
  } catch {
    return { available: false, level: 0 };
  }
}

export function stopSpeaking(): void {
  activeSpeechRunId += 1;
  clearSpeechKeepAlive();
  detachTtsAnalyser();
  if (activeAudioAbort) {
    activeAudioAbort.abort();
    activeAudioAbort = null;
  }
  if (activeAudioEl) {
    try {
      activeAudioEl.pause();
      activeAudioEl.src = "";
    } catch {
      // ignore
    }
    activeAudioEl = null;
  }
  if (isSpeechSynthesisSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

function ensureAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playCorePulseTone(kind: "activate" | "speak"): void {
  const ctx = ensureAudioContext();
  if (!ctx) return;
  try {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = kind === "activate" ? "sine" : "triangle";
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(kind === "activate" ? 132 : 82, now);
    osc.frequency.exponentialRampToValueAtTime(kind === "activate" ? 216 : 56, now + 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);
  } catch {
    // Ignore Web Audio blocks silently
  }
}

function speakWithBrowserTts(
  text: string,
  settings: VoiceSettings,
  runId: number,
  callbacks: {
    onStart?: () => void;
    onEnd?: (completedNormally: boolean) => void;
    onError?: (msg: string) => void;
  }
): void {
  if (!isSpeechSynthesisSupported()) {
    callbacks.onError?.("Браузер не поддерживает синтез речи (SpeechSynthesis).");
    callbacks.onEnd?.(false);
    return;
  }

  // Split long text into safe sentence chunks so Android/Chromium TTS never cuts off
  const chunks: string[] = [];
  const sentences = text.match(/[^.!?]+[.!?]*/g) ?? [text];
  let current = "";
  for (const s of sentences) {
    if ((current + " " + s).length > 195) {
      if (current.trim()) chunks.push(current.trim());
      current = s;
    } else {
      current += (current ? " " : "") + s;
    }
  }
  if (current.trim()) chunks.push(current.trim());

  const isEnglishOnly = /[a-z]/i.test(text) && !/[а-яё]/i.test(text);
  const voices = window.speechSynthesis.getVoices();
  const selectedCustomVoice = settings.voiceURI
    ? voices.find((v) => v.voiceURI === settings.voiceURI) ?? null
    : null;
  const preferredVoice = isEnglishOnly
    ? (selectedCustomVoice && selectedCustomVoice.lang.toLowerCase().startsWith("en")
        ? selectedCustomVoice
        : null) ??
      voices.find(
        (v) =>
          v.lang.toLowerCase().startsWith("en") &&
          /male|daniel|david|mark|alex|ryan|guy|google us english|google uk english male/i.test(v.name)
      ) ??
      voices.find((v) => v.lang.toLowerCase().startsWith("en")) ??
      null
    : selectedCustomVoice ??
      voices.find(
        (v) =>
          v.lang.toLowerCase().startsWith("ru") &&
          /male|pavel|dmitry|yuri|maxim|alexander|boris|igor|google русский/i.test(v.name)
      ) ??
      voices.find((v) => v.lang.toLowerCase().startsWith("ru")) ??
      null;

  let index = 0;
  let started = false;
  let finished = false;

  const finishOnce = (completedNormally: boolean) => {
    if (finished || runId !== activeSpeechRunId) return;
    finished = true;
    clearSpeechKeepAlive();
    callbacks.onEnd?.(completedNormally);
  };

  // Chromium workaround: keep long speechSynthesis queues alive
  clearSpeechKeepAlive();
  speechKeepAliveTimer = window.setInterval(() => {
    if (runId !== activeSpeechRunId) {
      clearSpeechKeepAlive();
      return;
    }
    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    } catch {
      // ignore
    }
  }, 5000);

  const speakNext = () => {
    if (runId !== activeSpeechRunId) return;
    if (index >= chunks.length) {
      finishOnce(true);
      return;
    }
    const sentence = chunks[index];
    const utter = new SpeechSynthesisUtterance(sentence);
    utter.lang = preferredVoice?.lang || (isEnglishOnly ? "en-US" : "ru-RU");
    if (preferredVoice) utter.voice = preferredVoice;

    // Base calm low timbre
    const baseRate = Math.max(0.65, Math.min(1.45, settings.rate));
    const basePitch = settings.roboticTone ? Math.min(settings.pitch, 0.72) : settings.pitch;

    // Expressive ULTRON intonation strictly inside local TTS (0 API cost)
    let pitchDelta = 0;
    let rateDelta = 0;
    if (settings.expressiveIntonation) {
      if (sentence.endsWith("?")) {
        pitchDelta = 0.08;
        rateDelta = 0.02;
      } else if (sentence.endsWith("!")) {
        pitchDelta = -0.04;
        rateDelta = -0.03;
      } else if (sentence.length > 100) {
        pitchDelta = -0.02;
        rateDelta = -0.02;
      }
    }

    utter.rate = Math.max(0.65, Math.min(1.45, baseRate + rateDelta));
    utter.pitch = Math.max(0.4, Math.min(1.3, basePitch + pitchDelta));

    const maxChunkMs = Math.max(5500, Math.min(28000, sentence.length * 165));
    let chunkDone = false;
    let chunkWatchdog: number | null = null;
    const clearChunkWatchdog = () => {
      if (chunkWatchdog !== null) {
        window.clearTimeout(chunkWatchdog);
        chunkWatchdog = null;
      }
    };
    const advanceChunk = () => {
      if (chunkDone || runId !== activeSpeechRunId) return;
      chunkDone = true;
      clearChunkWatchdog();
      index += 1;
      const pauseMs = settings.roboticTone && index < chunks.length ? 110 : 30;
      window.setTimeout(speakNext, pauseMs);
    };

    utter.onstart = () => {
      if (runId !== activeSpeechRunId) return;
      if (!started) {
        started = true;
        callbacks.onStart?.();
      }
    };
    utter.onend = () => {
      advanceChunk();
    };
    utter.onerror = (ev) => {
      if (runId !== activeSpeechRunId) return;
      clearChunkWatchdog();
      if (ev.error === "canceled" || ev.error === "interrupted") {
        finishOnce(false);
        return;
      }
      callbacks.onError?.(`Ошибка синтеза речи: ${ev.error}`);
      finishOnce(false);
    };

    try {
      // Chromium/WebView safeguard: some devices drop utter.onend on short phrases like "Да, сэр?"
      chunkWatchdog = window.setTimeout(() => {
        advanceChunk();
      }, maxChunkMs);
      window.speechSynthesis.speak(utter);
      window.speechSynthesis.resume();
    } catch {
      clearChunkWatchdog();
      finishOnce(false);
    }
  };

  speakNext();
}

export function speakUltron(
  rawText: string,
  settings: VoiceSettings,
  callbacks: {
    onStart?: () => void;
    onEnd?: (completedNormally: boolean) => void;
    onError?: (msg: string) => void;
  }
): void {
  const text = cleanTextForSpeech(rawText);
  if (!text) {
    callbacks.onEnd?.(false);
    return;
  }

  // Always cancel any existing speech before starting — guarantees single playback
  stopSpeaking();
  const runId = activeSpeechRunId;

  if (settings.roboticTone) {
    playCorePulseTone("speak");
  }

  // Optional Gemini Neural TTS with automatic fallback to browser SpeechSynthesis
  if (settings.ttsEngine === "gemini") {
    const controller = new AbortController();
    activeAudioAbort = controller;

    fetch("/api/voice/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        text: text.slice(0, 1600),
        voice: "Charon",
      }),
    })
      .then(async (resp) => {
        if (runId !== activeSpeechRunId) return;
        const data = (await resp.json().catch(() => ({}))) as {
          audioBase64?: string;
          mimeType?: string;
          error?: string;
        };
        if (!resp.ok || !data.audioBase64) {
          throw new Error(data.error || "Gemini TTS недоступен.");
        }
        const audio = new Audio(`data:${data.mimeType || "audio/wav"};base64,${data.audioBase64}`);
        audio.playbackRate = Math.max(0.75, Math.min(1.4, settings.rate));
        activeAudioEl = audio;
        attachTtsAnalyser(audio);
        audio.onplay = () => {
          if (runId === activeSpeechRunId) callbacks.onStart?.();
        };
        audio.onended = () => {
          if (runId === activeSpeechRunId) {
            detachTtsAnalyser();
            activeAudioEl = null;
            callbacks.onEnd?.(true);
          }
        };
        audio.onerror = () => {
          if (runId === activeSpeechRunId) {
            detachTtsAnalyser();
            activeAudioEl = null;
            speakWithBrowserTts(text, settings, runId, callbacks);
          }
        };
        await audio.play();
      })
      .catch((err) => {
        if (runId !== activeSpeechRunId || controller.signal.aborted) return;
        callbacks.onError?.(
          err instanceof Error
            ? `${err.message} Переключено на локальный TTS.`
            : "Переключено на локальный TTS."
        );
        speakWithBrowserTts(text, settings, runId, callbacks);
      });
    return;
  }

  speakWithBrowserTts(text, settings, runId, callbacks);
}
