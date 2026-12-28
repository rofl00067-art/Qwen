import type { SttEngine } from "../types";

export type BargeInMode = "off" | "full-duplex" | "half-duplex";

export type BargeInCommandId =
  | "stop"
  | "silence"
  | "enough"
  | "stop_talking"
  | "stop_tts";

export interface BargeInMatchResult {
  matched: boolean;
  commandId: BargeInCommandId | null;
  matchedPhrase: string;
  reason?: string;
}

export const BARGE_IN_INITIAL_ECHO_GUARD_MS = 450;
export const BARGE_IN_RESUME_LISTEN_MS = 220;
export const BARGE_IN_RESTART_DELAY_MS = 240;
export const BARGE_IN_MAX_CONSECUTIVE_ERRORS = 2;

const WAKE_STRIP_PATTERNS: RegExp[] = [
  /^(?:м\.?\s*р\.?\s*х\.?|мрх|мркс|эм\s*эр\s*икс|эм\s*эр\s*экс|m\.?\s*r\.?\s*x|mrx)(?=\s|$)/i,
  /(?:^|\s)(?:м\.?\s*р\.?\s*х\.?|мрх|мркс|mrx)$/i,
];

const BARGE_IN_RULES: Array<{
  id: BargeInCommandId;
  patterns: RegExp[];
}> = [
  {
    id: "stop_tts",
    patterns: [
      /^(?:останови|остановить|прекрати|отключи|выключи)\s+(?:озвучивание|озвучку|речь|голос|tts)$/i,
      /^(?:стоп)\s+(?:озвучивание|озвучку|речь)$/i,
      /^(?:stop)\s+(?:speaking|talking|speech|tts|voice)$/i,
    ],
  },
  {
    id: "stop_talking",
    patterns: [
      /^(?:прекрати|перестань|хватит)\s+(?:говорить|болтать|читать|отвечать)$/i,
      /^(?:прекрати|be quiet|quiet down|shut up)$/i,
    ],
  },
  {
    id: "silence",
    patterns: [/^(?:silence|тишина|тихо|молчи|замолчи|заткнись|помолчи)$/i],
  },
  {
    id: "enough",
    patterns: [/^(?:enough|хватит|достаточно)$/i],
  },
  {
    id: "stop",
    patterns: [/^(?:стоп|стопэ|stop)$/i],
  },
];

function normalizeForBargeIn(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripOptionalWake(cleaned: string): string {
  let out = cleaned;
  for (const rx of WAKE_STRIP_PATTERNS) {
    out = out.replace(rx, " ").replace(/\s+/g, " ").trim();
  }
  return out;
}

/**
 * Checks whether a recognized phrase looks like self-echo from currently playing TTS text
 * rather than a crisp short user interruption command.
 */
export function isLikelyTtsEcho(
  rawCleaned: string,
  scopedCommand: string,
  currentlySpokenText?: string
): boolean {
  if (!currentlySpokenText || !currentlySpokenText.trim()) return false;
  const spokenNorm = normalizeForBargeIn(currentlySpokenText);
  if (!spokenNorm) return false;

  const rawWords = rawCleaned.split(" ").filter(Boolean);
  const scopeWords = scopedCommand.split(" ").filter(Boolean);

  // Long utterances captured while TTS is playing are almost certainly TTS speaker bleed
  if (rawWords.length >= 5) {
    return true;
  }

  // Multi-word candidate literally present in the text currently being spoken -> echo
  if (scopeWords.length >= 2 && spokenNorm.includes(scopedCommand)) {
    return true;
  }

  if (rawWords.length >= 3 && spokenNorm.includes(rawCleaned)) {
    return true;
  }

  return false;
}

/**
 * Matches only explicit interruption commands during TTS playback.
 * Never triggers on long TTS echo sentences or arbitrary conversation words.
 */
export function matchBargeInCommand(
  rawTranscript: string,
  options: {
    currentlySpokenText?: string;
    elapsedSinceTtsStartMs?: number;
  } = {}
): BargeInMatchResult {
  if (
    typeof options.elapsedSinceTtsStartMs === "number" &&
    options.elapsedSinceTtsStartMs < BARGE_IN_INITIAL_ECHO_GUARD_MS
  ) {
    return {
      matched: false,
      commandId: null,
      matchedPhrase: "",
      reason: "echo-guard-window",
    };
  }

  const cleaned = normalizeForBargeIn(rawTranscript);
  if (!cleaned) {
    return { matched: false, commandId: null, matchedPhrase: "", reason: "empty" };
  }

  const scoped = stripOptionalWake(cleaned);
  if (!scoped) {
    return { matched: false, commandId: null, matchedPhrase: "", reason: "wake-only" };
  }

  const scopeWords = scoped.split(" ").filter(Boolean);
  if (scopeWords.length > 4) {
    return {
      matched: false,
      commandId: null,
      matchedPhrase: "",
      reason: "too-long-likely-tts-echo",
    };
  }

  if (isLikelyTtsEcho(cleaned, scoped, options.currentlySpokenText)) {
    return {
      matched: false,
      commandId: null,
      matchedPhrase: "",
      reason: "tts-self-echo",
    };
  }

  for (const rule of BARGE_IN_RULES) {
    if (rule.patterns.some((rx) => rx.test(scoped))) {
      return {
        matched: true,
        commandId: rule.id,
        matchedPhrase: scoped,
      };
    }
  }

  // Also check if an interruption command appears cleanly at the start/end of a 2-word wake phrase
  // (already stripped above, so any mismatch here is ignored safely)
  return {
    matched: false,
    commandId: null,
    matchedPhrase: "",
    reason: "not-interrupt-command",
  };
}

export function canRunFullDuplexBargeIn(params: {
  hasNativeAndroidSpeech: boolean;
  hasWebSpeechApi: boolean;
  sttEngine: SttEngine;
}): { supported: boolean; mode: Exclude<BargeInMode, "off">; reason: string } {
  if (params.hasNativeAndroidSpeech) {
    return {
      supported: false,
      mode: "half-duplex",
      reason:
        "Android SpeechRecognizer не поддерживает одновременное прослушивание во время TTS без конфликта аудиофокуса — включён безопасный полудуплекс (нажмите ядро или «Стоп» для мгновенного перебивания).",
    };
  }
  if (!params.hasWebSpeechApi) {
    return {
      supported: false,
      mode: "half-duplex",
      reason:
        "Web Speech API недоступен в этом браузере — во время озвучивания используется безопасный полудуплекс.",
    };
  }
  if (params.sttEngine === "gemini") {
    return {
      supported: false,
      mode: "half-duplex",
      reason:
        "В режиме Gemini STT во время озвучивания используется безопасный полудуплекс.",
    };
  }
  return {
    supported: true,
    mode: "full-duplex",
    reason: "Голосовое перебивание активно: скажите «Стоп», «Замолчи» или «Хватит».",
  };
}
