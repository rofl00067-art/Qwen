import type { VoiceLoopState } from "../types";

export interface AutoDialogGuardConfig {
  duplicateWindowMs?: number;
  restartCooldownMs?: number;
  maxConsecutiveEmptyRetries?: number;
}

export class AutoDialogGuard {
  private readonly duplicateWindowMs: number;
  private readonly restartCooldownMs: number;
  private readonly maxConsecutiveEmptyRetries: number;

  private lastSentNormalized = "";
  private lastSentAtMs = 0;
  private lastRestartAtMs = 0;
  private consecutiveEmptyRetries = 0;

  constructor(config: AutoDialogGuardConfig = {}) {
    this.duplicateWindowMs = config.duplicateWindowMs ?? 3500;
    this.restartCooldownMs = config.restartCooldownMs ?? 550;
    this.maxConsecutiveEmptyRetries = config.maxConsecutiveEmptyRetries ?? 3;
  }

  normalize(text: string): string {
    return text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  /**
   * Blocks duplicate submissions of the same phrase within the dedupe window
   * (prevents double-send from interim/final races or speaker echo).
   */
  shouldAcceptUtterance(rawText: string, nowMs: number = Date.now()): boolean {
    const norm = this.normalize(rawText);
    if (!norm) return false;
    if (
      norm === this.lastSentNormalized &&
      nowMs - this.lastSentAtMs < this.duplicateWindowMs
    ) {
      return false;
    }
    this.lastSentNormalized = norm;
    this.lastSentAtMs = nowMs;
    this.consecutiveEmptyRetries = 0;
    return true;
  }

  /**
   * Registers an empty/no-speech cycle and returns whether auto-restart is still safe.
   * Stops infinite microphone loops after maxConsecutiveEmptyRetries.
   */
  registerEmptyCycle(): { canRetry: boolean; attempts: number } {
    this.consecutiveEmptyRetries += 1;
    return {
      canRetry: this.consecutiveEmptyRetries < this.maxConsecutiveEmptyRetries,
      attempts: this.consecutiveEmptyRetries,
    };
  }

  /**
   * Checks minimum cooldown between listening restarts so mic hardware settles.
   */
  canRestartNow(nowMs: number = Date.now()): boolean {
    if (nowMs - this.lastRestartAtMs < this.restartCooldownMs) {
      return false;
    }
    this.lastRestartAtMs = nowMs;
    return true;
  }

  resetRetries(): void {
    this.consecutiveEmptyRetries = 0;
  }

  resetAll(): void {
    this.lastSentNormalized = "";
    this.lastSentAtMs = 0;
    this.lastRestartAtMs = 0;
    this.consecutiveEmptyRetries = 0;
  }

  getEmptyRetries(): number {
    return this.consecutiveEmptyRetries;
  }
}

export function computeVoiceLoopState(flags: {
  isPaused: boolean;
  isListening: boolean;
  isTranscribing: boolean;
  isStreaming: boolean;
  isSpeaking: boolean;
  hasError: boolean;
}): VoiceLoopState {
  if (flags.isPaused) return "PAUSED";
  if (flags.isListening) return "LISTENING";
  if (flags.isTranscribing || flags.isStreaming) return "PROCESSING";
  if (flags.isSpeaking) return "SPEAKING";
  if (flags.hasError) return "ERROR";
  return "IDLE";
}

export const VOICE_LOOP_LABELS_RU: Record<VoiceLoopState, string> = {
  IDLE: "Готов к диалогу",
  LISTENING: "Слушаю вас...",
  PROCESSING: "Обработка ответа ИИ...",
  SPEAKING: "Озвучиваю ответ...",
  PAUSED: "Диалог на паузе",
  ERROR: "Ошибка голосового канала",
};
