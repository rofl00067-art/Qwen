import type { AssistantMode } from "../types";
import { isVideoStudioCommandId, isVisionCameraCommandId } from "./voiceCommands";
import type { ParsedWebVoiceCommand } from "./voiceCommands";

export interface SuggestedCommandItem {
  label: string;
  command: string;
}

export interface AssistantModeConfig {
  id: AssistantMode;
  code: string;
  label: string;
  shortLabel: string;
  ruTitle: string;
  description: string;
  activeBadgeText: string;
  placeholder: string;
  suggestedPrompts: SuggestedCommandItem[];
}

export const ASSISTANT_MODES: AssistantModeConfig[] = [
  {
    id: "live_talk",
    code: "MODE 1",
    label: "LIVE TALK",
    shortLabel: "LIVE TALK",
    ruTitle: "Живой разговор",
    description: "Естественное общение с контекстом, без автопоиска в сети",
    activeBadgeText: "MODE 1 · LIVE TALK — Свободный диалог",
    placeholder: "Поговорите с MRX или скажите «МРХ»...",
    suggestedPrompts: [
      {
        label: "«Обсудим идею»",
        command: "Привет! Давай обсудим одну идею по архитектуре проекта.",
      },
      {
        label: "«Уточни детали»",
        command: "Помоги мне продумать задачу и задай пару уточняющих вопросов.",
      },
      {
        label: "«Объясни просто»",
        command: "Объясни простыми словами, как устроены современные ИИ-агенты.",
      },
      {
        label: "«Расскажи коротко»",
        command: "Что интересного ты можешь предложить прямо сейчас для продуктивной работы?",
      },
    ],
  },
  {
    id: "intelligence",
    code: "MODE 2",
    label: "INTELLIGENCE",
    shortLabel: "INTELLIGENCE",
    ruTitle: "Веб-поиск и аналитика",
    description: "Поиск в интернете, проверенные источники, факты и гипотезы раздельно",
    activeBadgeText: "MODE 2 · INTELLIGENCE — Поиск и аналитика",
    placeholder: "Задайте исследовательский вопрос с поиском в интернете...",
    suggestedPrompts: [
      {
        label: "«Новости ИИ за неделю»",
        command: "Найди ключевые новости в сфере искусственного интеллекта за последние дни и укажи проверенные источники.",
      },
      {
        label: "«Сравни архитектуры»",
        command: "Сравни актуальные подходы к локальному и облачному запуску LLM, отделив факты от оценок.",
      },
      {
        label: "«Проверь по источникам»",
        command: "Какие актуальные возможности Google Search grounding поддерживаются в Gemini API?",
      },
      {
        label: "«Аналитическая сводка»",
        command: "Сделай аналитическую сводку по трендам голосовых ИИ-ассистентов в 2026 году.",
      },
    ],
  },
  {
    id: "ultron_assistant",
    code: "MODE 3",
    label: "ULTRON ASSISTANT",
    shortLabel: "ULTRON ASSISTANT",
    ruTitle: "Командный модуль",
    description: "Радар, камера Vision, голосовые команды и модули устройства",
    activeBadgeText: "MODE 3 · ULTRON ASSISTANT — Управление модулями",
    placeholder: "Команда для MRX: «МРХ, запусти радар», «Открой камеру»...",
    suggestedPrompts: [
      { label: "«МРХ, запусти радар»", command: "МРХ, запусти радар" },
      { label: "«MRX STOP SCAN»", command: "MRX STOP SCAN" },
      { label: "«Открой камеру»", command: "Открой камеру" },
      { label: "«Что ты видишь?»", command: "Что ты видишь?" },
    ],
  },
];

export function getAssistantModeConfig(mode: AssistantMode): AssistantModeConfig {
  return ASSISTANT_MODES.find((m) => m.id === mode) ?? ASSISTANT_MODES[0];
}

const QUESTION_OR_RESEARCH_RE =
  /^(?:что\s+такое|как\s+работает|как\s+устроен|почему|зачем|когда|где|кто|какой|какая|какие|найди|поищи|расскажи|объясни|сравни|подскажи|what\s+is|how\s+does|search|find)\b/i;

const EXPLICIT_WAKE_PREFIX_RE =
  /^(?:м\.?\s*р\.?\s*х\.?|мрх|мркс|эм\s*эр\s*икс|эм\s*эр\s*экс|m\.?\s*r\.?\s*x|mrx|ультрон|альтрон|ultron)\b/i;

const EXPLICIT_CAMERA_ACTION_RE =
  /(?:открой|открыть|включи|включить|закрой|закрыть|выключи|выключить|отключи|останови|убери|переключи|смени|поменяй|сделай|сфотографируй|фоткай|open|close|switch|take\s+photo|flash\s+on|flash\s+off|включи\s+вспыш|выключи\s+вспыш|включи\s+фонарик|выключи\s+фонарик)/i;

const EXPLICIT_RADAR_ACTION_RE =
  /(?:mrx\s+(?:stop\s+)?scan|мрх\s+(?:стоп\s+)?скан|start\s+scan|stop\s+scan|стоп\s+скан|запусти\s+(?:радар|скан)|останови\s+(?:радар|скан)|покажи\s+радар|открой\s+радар|включи\s+радар|выключи\s+радар|open\s+radar|show\s+radar|stop\s+radar)/i;

const EXPLICIT_VIDEO_ACTION_RE =
  /(?:открой|открыть|покажи|запусти|создай|создать|сгенерируй|сгенерировать|сделай|оживи|анимируй|open|create|generate)\s+(?:видеостуд|видео|фото|video)/i;

/**
 * Gates module/app voice commands strictly according to the active Assistant Mode:
 * - ULTRON ASSISTANT: executes all matched MRX module, radar, camera, and Android commands.
 * - LIVE TALK / INTELLIGENCE: never hijacks casual conversation or research queries;
 *   only executes hardware/module commands when explicitly requested as an action.
 */
export function shouldExecuteCommandInMode(
  mode: AssistantMode,
  cmd: ParsedWebVoiceCommand | null,
  rawText: string
): boolean {
  if (!cmd) return false;
  if (mode === "ultron_assistant") return true;

  const cleaned = rawText
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return false;

  // Never execute if phrased like a conversational or research question unless it's explicitly "Что ты видишь?"
  const isVisionInspectPrompt =
    cmd.id === "vision_what_see" ||
    cmd.id === "vision_look_at_this" ||
    cmd.id === "vision_describe_scene";

  if (QUESTION_OR_RESEARCH_RE.test(cleaned) && !isVisionInspectPrompt) {
    return false;
  }

  // Radar commands in Live Talk / Intelligence require explicit scan/radar action phrase
  if (cmd.id === "radar_start" || cmd.id === "radar_stop" || cmd.id === "radar_show") {
    return EXPLICIT_RADAR_ACTION_RE.test(cleaned);
  }

  // Video Studio commands in Live Talk / Intelligence require explicit creation/open imperative
  if (isVideoStudioCommandId(cmd.id)) {
    return EXPLICIT_VIDEO_ACTION_RE.test(cleaned);
  }

  // Camera & Vision actions require an explicit imperative command (not casual mention of "камера")
  if (isVisionCameraCommandId(cmd.id)) {
    if (isVisionInspectPrompt) {
      // Only trigger Vision snapshot when concise & direct (not inside a long web-search prompt)
      return cleaned.split(" ").length <= 6 && !/\b(?:в\s+интернете|в\s+сети|найди|поищи|новости)\b/i.test(cleaned);
    }
    return EXPLICIT_CAMERA_ACTION_RE.test(cleaned);
  }

  // Android / browser / settings / home / dynamic app commands are reserved for ULTRON ASSISTANT
  // unless the user addresses MRX directly ("МРХ, открой YouTube", "MRX, вернись домой")
  if (EXPLICIT_WAKE_PREFIX_RE.test(cleaned) && cmd.id !== "dynamic") {
    return /\b(?:открой|запусти|включи|вернись)\b/i.test(cleaned);
  }

  return false;
}
