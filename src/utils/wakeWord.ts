export type WakePhase =
  | "OFF"
  | "WAITING_FOR_WAKE_WORD"
  | "ACTIVATED"
  | "LISTENING_FOR_QUESTION"
  | "PROCESSING"
  | "SPEAKING"
  | "RESTARTING"
  | "PAUSED"
  | "ERROR";

export type WakeControlCommand = "stop" | "pause" | "disable_voice";

export interface WakeParseResult {
  matchedWakeWord: boolean;
  controlCommand: WakeControlCommand | null;
  trailingText: string;
}

export interface WakeLogEntry {
  id: string;
  phase: WakePhase;
  note: string;
  timestamp: number;
}

const WAKE_PATTERNS: RegExp[] = [
  /\b(?:m\.?\s*r\.?\s*x|mrx)\b/i,
  /(?:^|\s)(?:м\.?\s*р\.?\s*х\.?|мрх|мркс|эм\s*эр\s*икс|эм\s*эр\s*экс|эмэрикс|эмерэкс)(?=$|\s)/i,
];

const DISABLE_VOICE_PATTERNS = [
  /выключи\s+голосовой\s+режим/i,
  /отключи\s+голосовой\s+режим/i,
  /выключи\s+микрофон/i,
  /отключи\s+микрофон/i,
  /выключи\s+wake\s*word/i,
];

const STOP_PATTERNS = [/(?:^|\s)(?:стоп|хватит|остановись|прекрати|stop)(?=$|\s)/i];
const PAUSE_PATTERNS = [/(?:^|\s)(?:пауза|подожди|замолчи|pause)(?=$|\s)/i];
const RADAR_COMMAND_PHRASE = /(?:^|\s)(?:scan|radar|скан|сканирование|сканер|радар)(?=$|\s)/i;

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripWakePrefix(cleaned: string): { matched: boolean; rest: string } {
  for (const rx of WAKE_PATTERNS) {
    const match = rx.exec(cleaned);
    if (match) {
      const start = match.index;
      const end = start + match[0].length;
      const before = cleaned.slice(0, start).trim();
      const after = cleaned.slice(end).trim();
      // Keep only meaningful trailing question/command (ignore filler greetings before wake word)
      const rest = (after || before).replace(/^[.,!?\s]+/, "").trim();
      return { matched: true, rest };
    }
  }
  return { matched: false, rest: cleaned };
}

export function parseWakeUtterance(rawInput: string): WakeParseResult {
  const cleaned = normalizeText(rawInput);
  if (!cleaned) {
    return { matchedWakeWord: false, controlCommand: null, trailingText: "" };
  }

  const { matched, rest } = stripWakePrefix(cleaned);
  const commandScope = matched ? rest : cleaned;

  if (DISABLE_VOICE_PATTERNS.some((rx) => rx.test(commandScope))) {
    return {
      matchedWakeWord: matched,
      controlCommand: "disable_voice",
      trailingText: "",
    };
  }

  const isExactStop =
    STOP_PATTERNS.some((rx) => rx.test(commandScope)) &&
    !RADAR_COMMAND_PHRASE.test(commandScope) &&
    commandScope.split(" ").length <= 3;
  const isExactPause =
    PAUSE_PATTERNS.some((rx) => rx.test(commandScope)) &&
    commandScope.split(" ").length <= 3;

  if (matched && isExactStop) {
    return { matchedWakeWord: true, controlCommand: "stop", trailingText: "" };
  }
  if (matched && isExactPause) {
    return { matchedWakeWord: true, controlCommand: "pause", trailingText: "" };
  }

  return {
    matchedWakeWord: matched,
    controlCommand: null,
    trailingText: matched ? rest.replace(/\./g, "").trim() : "",
  };
}

/**
 * Строгий контроллер сессий и защиты от двойной активации / гонок слушателей Wake Word.
 * Используется напрямую в веб-приложении и в автоматических тестах 5+ последовательных циклов.
 */
export class WakeSessionGuard {
  private sessionSeq = 0;
  private activeSessionId = 0;
  private phase: WakePhase = "OFF";
  private activationCount = 0;
  private lastActivationAtMs = 0;
  private consecutiveHardwareErrors = 0;
  private readonly activationCooldownMs: number;
  private readonly maxHardwareErrors: number;

  constructor(options?: { activationCooldownMs?: number; maxHardwareErrors?: number }) {
    this.activationCooldownMs = options?.activationCooldownMs ?? 1200;
    this.maxHardwareErrors = options?.maxHardwareErrors ?? 5;
  }

  beginSession(): number {
    this.sessionSeq += 1;
    this.activeSessionId = this.sessionSeq;
    return this.activeSessionId;
  }

  invalidateSession(): void {
    this.sessionSeq += 1;
    this.activeSessionId = 0;
  }

  isCurrentSession(sessionId: number): boolean {
    return sessionId > 0 && sessionId === this.activeSessionId;
  }

  getPhase(): WakePhase {
    return this.phase;
  }

  setPhase(next: WakePhase): void {
    this.phase = next;
    if (next === "WAITING_FOR_WAKE_WORD" || next === "ACTIVATED") {
      // Do not clear hardware errors until actual recognition or activation occurs
      if (next === "ACTIVATED") {
        this.consecutiveHardwareErrors = 0;
      }
    }
  }

  getActivationCount(): number {
    return this.activationCount;
  }

  /**
   * Разрешает активацию ТОЛЬКО из WAITING_FOR_WAKE_WORD и с защитой от двойного срабатывания.
   */
  tryActivate(nowMs: number = Date.now()): { accepted: boolean; count: number; reason?: string } {
    if (this.phase !== "WAITING_FOR_WAKE_WORD") {
      return {
        accepted: false,
        count: this.activationCount,
        reason: `blocked-in-phase:${this.phase}`,
      };
    }
    if (this.lastActivationAtMs > 0 && nowMs - this.lastActivationAtMs < this.activationCooldownMs) {
      return {
        accepted: false,
        count: this.activationCount,
        reason: "cooldown",
      };
    }
    this.lastActivationAtMs = nowMs;
    this.activationCount += 1;
    this.consecutiveHardwareErrors = 0;
    this.phase = "ACTIVATED";
    return { accepted: true, count: this.activationCount };
  }

  registerHardwareError(): { canRecover: boolean; count: number } {
    this.consecutiveHardwareErrors += 1;
    return {
      canRecover: this.consecutiveHardwareErrors < this.maxHardwareErrors,
      count: this.consecutiveHardwareErrors,
    };
  }

  clearHardwareErrors(): void {
    this.consecutiveHardwareErrors = 0;
  }

  reset(keepActivationCount = false): void {
    this.invalidateSession();
    this.phase = "OFF";
    this.lastActivationAtMs = 0;
    this.consecutiveHardwareErrors = 0;
    if (!keepActivationCount) {
      this.activationCount = 0;
    }
  }
}

export const WAKE_PHASE_LABELS_RU: Record<WakePhase, string> = {
  OFF: "Wake Word выключен",
  WAITING_FOR_WAKE_WORD: "Ожидаю «МРХ» / «MRX»",
  ACTIVATED: "Активирован — «Да, сэр?»",
  LISTENING_FOR_QUESTION: "Слушаю вопрос или команду",
  PROCESSING: "Отправляю в ИИ...",
  SPEAKING: "Озвучиваю ответ (эхо-защита)",
  RESTARTING: "Перезапуск ожидания «МРХ»...",
  PAUSED: "Ожидание на паузе",
  ERROR: "Ошибка Wake Word",
};

export const WAKE_ACK_PHRASE = "Да, сэр?";
export const WAKE_ECHO_GUARD_MS = 380;
export const WAKE_WEB_RESTART_DELAY_MS = 550;
export const WAKE_MAX_LOG_ENTRIES = 40;
export const WAKE_MAX_SILENCE_QUESTION_MS = 12000;
