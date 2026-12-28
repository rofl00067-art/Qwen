export interface ParsedWebVoiceCommand {
  id:
    | "youtube"
    | "telegram"
    | "whatsapp"
    | "chrome"
    | "camera"
    | "close_camera"
    | "take_photo"
    | "vision_what_see"
    | "vision_look_at_this"
    | "vision_describe_scene"
    | "switch_camera"
    | "flash_on"
    | "flash_off"
    | "radar_start"
    | "radar_stop"
    | "radar_show"
    | "video_studio_open"
    | "video_create_text"
    | "video_create_image"
    | "settings"
    | "home"
    | "dynamic";
  label: string;
  targetName: string;
  androidPackageHint: string;
  requiresConfirmation: boolean;
  confirmationReason: string;
  webExplanation: string;
}

const SEND_DATA_KEYWORDS = [
  "напиши",
  "отправь",
  "отправить",
  "сообщение",
  "позвони",
  "передай",
  "опубликуй",
  "оплати",
];

const LAUNCH_PREFIXES = [
  "открой",
  "открыть",
  "запусти",
  "запустить",
  "включи",
  "включить",
  "перейди в",
  "зайди в",
  "покажи",
  "вызови",
  "стартуй",
  "открывай",
];

interface Rule {
  id: ParsedWebVoiceCommand["id"];
  targetName: string;
  label: string;
  pkg: string;
  aliases: string[];
  alwaysConfirm?: boolean;
  reason?: string;
}

const RULES: Rule[] = [
  {
    id: "youtube",
    targetName: "YouTube",
    label: "Открыть YouTube",
    pkg: "com.google.android.youtube",
    aliases: ["youtube", "ютуб", "ютюб", "ю туб", "ютьюб"],
  },
  {
    id: "telegram",
    targetName: "Telegram",
    label: "Открыть Telegram",
    pkg: "org.telegram.messenger",
    aliases: ["telegram", "телеграм", "телеграмм", "телегу", "телега", "тг", "tg"],
  },
  {
    id: "whatsapp",
    targetName: "WhatsApp",
    label: "Открыть WhatsApp",
    pkg: "com.whatsapp",
    aliases: ["whatsapp", "ватсап", "вотсап", "вацап", "вотсапп", "ватсапп"],
  },
  {
    id: "chrome",
    targetName: "Chrome",
    label: "Открыть Chrome",
    pkg: "com.android.chrome",
    aliases: ["chrome", "хром", "гугл хром", "браузер", "browser"],
  },
];

function matchesAlias(text: string, alias: string): boolean {
  if (alias.includes(" ")) return text.includes(alias);
  return text.split(" ").some((w) => w === alias || (alias.length >= 4 && w.startsWith(alias)));
}

export function isVisionCameraCommandId(id: ParsedWebVoiceCommand["id"]): boolean {
  return (
    id === "camera" ||
    id === "close_camera" ||
    id === "take_photo" ||
    id === "vision_what_see" ||
    id === "vision_look_at_this" ||
    id === "vision_describe_scene" ||
    id === "switch_camera" ||
    id === "flash_on" ||
    id === "flash_off"
  );
}

export function isVideoStudioCommandId(id: ParsedWebVoiceCommand["id"]): boolean {
  return (
    id === "video_studio_open" ||
    id === "video_create_text" ||
    id === "video_create_image"
  );
}

export function parseRussianVoiceCommand(rawInput: string): ParsedWebVoiceCommand | null {
  const cleaned = rawInput
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;

  // 1.5. MRX Radar commands (check stop BEFORE start so "stop scan" never matches "scan")
  if (
    cleaned.includes("mrx stop scan") ||
    cleaned.includes("m r x stop scan") ||
    cleaned.includes("мрх стоп скан") ||
    cleaned.includes("м р х стоп скан") ||
    cleaned.includes("stop scan") ||
    cleaned.includes("стоп скан") ||
    cleaned.includes("stop radar") ||
    cleaned.includes("останови радар") ||
    cleaned.includes("остановить радар") ||
    cleaned.includes("останавливай радар") ||
    cleaned.includes("останови сканир") ||
    cleaned.includes("выключи радар") ||
    cleaned.includes("выключить радар") ||
    cleaned.includes("отключи радар") ||
    cleaned.includes("стоп радар") ||
    cleaned.includes("стоп сканир")
  ) {
    return {
      id: "radar_stop",
      label: "Остановить MRX Радар",
      targetName: "MRX Radar",
      androidPackageHint: "NetworkServiceDiscovery stop",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation: "Радар остановлен.",
    };
  }

  if (
    /(?:^|\s)(?:scan|скан)(?=$|\s)/i.test(cleaned) ||
    cleaned.includes("mrx scan") ||
    cleaned.includes("m r x scan") ||
    cleaned.includes("мрх скан") ||
    cleaned.includes("м р х скан") ||
    cleaned.includes("start scan") ||
    cleaned.includes("старт скан") ||
    cleaned.includes("запусти скан") ||
    cleaned.includes("запусти сканир") ||
    cleaned.includes("начни сканир") ||
    cleaned.includes("запусти радар") ||
    cleaned.includes("запустить радар") ||
    cleaned.includes("запускай радар") ||
    cleaned.includes("старт радар") ||
    cleaned.includes("включи радар") ||
    cleaned.includes("включить радар") ||
    cleaned.includes("сканируй сеть") ||
    cleaned.includes("сканер сети")
  ) {
    return {
      id: "radar_start",
      label: "Запустить MRX Радар",
      targetName: "MRX Radar",
      androidPackageHint: "NetworkServiceDiscovery / WiFiManager",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation: "Да, сэр. Радар запущен.",
    };
  }

  if (
    cleaned.includes("покажи радар") ||
    cleaned.includes("показать радар") ||
    cleaned.includes("открой радар") ||
    cleaned.includes("открыть радар") ||
    cleaned.includes("экран радара") ||
    cleaned.includes("перейди в радар") ||
    cleaned.includes("show radar") ||
    cleaned.includes("open radar") ||
    cleaned.includes("покажи устройства") ||
    cleaned.includes("найди устройства") ||
    cleaned === "радар" ||
    cleaned.includes("mrx radar") ||
    cleaned.includes("список устройств")
  ) {
    return {
      id: "radar_show",
      label: "Открыть MRX Радар",
      targetName: "MRX Radar",
      androidPackageHint: "MRX Radar View",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation: "Открываю MRX Радар.",
    };
  }

  // 1.6. MRX Video Studio voice commands
  if (
    cleaned.includes("видео из фото") ||
    cleaned.includes("видео из картинки") ||
    cleaned.includes("видео из изображен") ||
    cleaned.includes("оживи фото") ||
    cleaned.includes("анимируй фото") ||
    cleaned.includes("image to video")
  ) {
    return {
      id: "video_create_image",
      label: "Создать видео из фотографии (MRX Video Studio)",
      targetName: "MRX Video Studio",
      androidPackageHint: "MRX Video Studio (Image-to-Video)",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation: "Открываю MRX Видеостудию в режиме создания видео из фотографии.",
    };
  }

  if (
    cleaned.includes("открой видеостуд") ||
    cleaned.includes("открыть видеостуд") ||
    cleaned.includes("покажи видеостуд") ||
    cleaned.includes("запусти видеостуд") ||
    cleaned.includes("видеостуд") ||
    cleaned.includes("video studio")
  ) {
    return {
      id: "video_studio_open",
      label: "Открыть MRX Видеостудию",
      targetName: "MRX Video Studio",
      androidPackageHint: "MRX Video Studio",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation: "Открываю модуль MRX Видеостудия.",
    };
  }

  if (
    cleaned.includes("создай видео") ||
    cleaned.includes("создать видео") ||
    cleaned.includes("сгенерируй видео") ||
    cleaned.includes("сгенерировать видео") ||
    cleaned.includes("сделай видео") ||
    cleaned.includes("generate video") ||
    cleaned.includes("create video")
  ) {
    return {
      id: "video_create_text",
      label: "Создать ИИ-видео (MRX Video Studio)",
      targetName: "MRX Video Studio",
      androidPackageHint: "MRX Video Studio (Text-to-Video)",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation: "Открываю MRX Видеостудию для создания ИИ-видео.",
    };
  }

  // 1. Go Home variations
  if (
    cleaned.includes("вернись домой") ||
    cleaned.includes("на главный экран") ||
    cleaned.includes("главный экран") ||
    cleaned.includes("рабочий стол") ||
    cleaned.includes("сверни всё") ||
    cleaned.includes("сверни все") ||
    cleaned.includes("сверни приложение") ||
    cleaned === "домой" ||
    cleaned === "home" ||
    cleaned === "сверни"
  ) {
    return {
      id: "home",
      label: "Вернуться на главный экран",
      targetName: "Домой",
      androidPackageHint: "ACTION_MAIN / CATEGORY_HOME",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation:
        "Команда распознана (ACTION_MAIN + CATEGORY_HOME). Для реального возврата на рабочий стол подключите MrxAndroidBridge или запустите нативный Android APK (/android-app).",
    };
  }

  // 2. Settings variations (always requires confirmation)
  if (
    cleaned.includes("настройк") ||
    cleaned.includes("параметр") ||
    cleaned.includes("settings")
  ) {
    return {
      id: "settings",
      label: "Открыть настройки устройства",
      targetName: "Настройки",
      androidPackageHint: "Settings.ACTION_SETTINGS",
      requiresConfirmation: true,
      confirmationReason:
        "Открытие системных настроек позволяет изменять параметры устройства. Подтвердите действие.",
      webExplanation:
        "Команда распознана (Settings.ACTION_SETTINGS). Запуск системных настроек с подтверждением выполняется через MrxAndroidBridge или в нативном Android APK (/android-app).",
    };
  }

  // 3. ULTRON Vision & Camera voice commands (order matters: more specific phrases first)
  if (
    cleaned.includes("выключи вспышку") ||
    cleaned.includes("отключи вспышку") ||
    cleaned.includes("выключи вспыш") ||
    cleaned.includes("убери вспыш") ||
    cleaned.includes("погаси вспыш") ||
    cleaned.includes("выключи фонарик") ||
    cleaned.includes("отключи фонарик") ||
    cleaned.includes("flash off")
  ) {
    return {
      id: "flash_off",
      label: "Выключить вспышку",
      targetName: "Вспышка",
      androidPackageHint: "CameraX Torch / MediaTrack torch",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation: "Выключаю вспышку в модуле MRX Vision.",
    };
  }

  if (
    cleaned.includes("включи вспышку") ||
    cleaned.includes("включи вспыш") ||
    cleaned.includes("включи фонарик") ||
    cleaned.includes("активируй вспыш") ||
    cleaned.includes("flash on")
  ) {
    return {
      id: "flash_on",
      label: "Включить вспышку",
      targetName: "Вспышка",
      androidPackageHint: "CameraX Torch / MediaTrack torch",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation: "Пытаюсь включить вспышку в модуле MRX Vision.",
    };
  }

  if (
    cleaned.includes("переключи камеру") ||
    cleaned.includes("переключи камер") ||
    cleaned.includes("смени камер") ||
    cleaned.includes("поменяй камер") ||
    cleaned.includes("поверни камер") ||
    cleaned.includes("фронтальную камер") ||
    cleaned.includes("переднюю камер") ||
    cleaned.includes("заднюю камер") ||
    cleaned.includes("основную камер") ||
    cleaned.includes("switch camera")
  ) {
    return {
      id: "switch_camera",
      label: "Переключить камеру",
      targetName: "Камера",
      androidPackageHint: "CameraX LensFacing / facingMode",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation: "Переключаю камеру (передняя / задняя) в модуле MRX Vision.",
    };
  }

  if (
    cleaned.includes("закрой камер") ||
    cleaned.includes("выключи камер") ||
    cleaned.includes("отключи камер") ||
    cleaned.includes("останови камер") ||
    cleaned.includes("убери камер") ||
    cleaned.includes("close camera")
  ) {
    return {
      id: "close_camera",
      label: "Закрыть камеру",
      targetName: "Камера",
      androidPackageHint: "CameraX unbindAll / MediaStreamTrack.stop",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation: "Закрываю камеру MRX и освобождаю все видеодорожки.",
    };
  }

  if (
    cleaned.includes("опиши окружающ") ||
    cleaned.includes("опиши обстановк") ||
    cleaned.includes("опиши окружен") ||
    cleaned.includes("опиши сцен") ||
    cleaned.includes("опиши комнат") ||
    cleaned.includes("что вокруг")
  ) {
    return {
      id: "vision_describe_scene",
      label: "Описать окружающую обстановку",
      targetName: "MRX Vision",
      androidPackageHint: "CameraX Snapshot + Vision AI",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation:
        "Делаю снимок в модуле MRX Vision. Отправка изображения в ИИ произойдёт только после вашего согласия.",
    };
  }

  if (
    cleaned.includes("посмотри на это") ||
    cleaned.includes("взгляни на это") ||
    cleaned.includes("изучи это") ||
    cleaned.includes("посмотри сюда") ||
    cleaned.includes("проанализируй фото") ||
    cleaned.includes("проанализируй снимок") ||
    cleaned.includes("проанализируй кадр") ||
    cleaned.includes("прочитай текст")
  ) {
    return {
      id: "vision_look_at_this",
      label: "Посмотреть и проанализировать снимок",
      targetName: "MRX Vision",
      androidPackageHint: "CameraX Snapshot + Vision AI",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation:
        "Делаю снимок в модуле MRX Vision. Отправка изображения на анализ требует вашего согласия.",
    };
  }

  if (
    cleaned.includes("что ты видишь") ||
    cleaned.includes("что видишь") ||
    cleaned.includes("что в кадре") ||
    cleaned.includes("что передо мной") ||
    cleaned.includes("что перед камерой") ||
    cleaned.includes("what do you see")
  ) {
    return {
      id: "vision_what_see",
      label: "Что ты видишь?",
      targetName: "MRX Vision",
      androidPackageHint: "CameraX Snapshot + Vision AI",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation:
        "Делаю снимок в модуле MRX Vision. Отправка изображения на анализ требует вашего согласия.",
    };
  }

  if (
    cleaned.includes("сделай фото") ||
    cleaned.includes("сделай снимок") ||
    cleaned.includes("сфотографируй") ||
    cleaned.includes("фоткай") ||
    cleaned.includes("щёлкни") ||
    cleaned.includes("щелкни") ||
    cleaned === "фото" ||
    cleaned === "снимок" ||
    cleaned.includes("take photo")
  ) {
    return {
      id: "take_photo",
      label: "Сделать снимок",
      targetName: "Камера",
      androidPackageHint: "CameraX ImageCapture / Canvas Snapshot",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation: "Делаю снимок во встроенном модуле камеры MRX Vision.",
    };
  }

  if (
    cleaned.includes("камер") ||
    cleaned.includes("camera") ||
    cleaned.includes("включи фото") ||
    cleaned.includes("режим фото") ||
    cleaned.includes("открой vision") ||
    cleaned.includes("режим зрения")
  ) {
    return {
      id: "camera",
      label: "Открыть камеру MRX Vision",
      targetName: "Камера",
      androidPackageHint: "CameraX / getUserMedia",
      requiresConfirmation: false,
      confirmationReason: "",
      webExplanation:
        "Открываю встроенное окно камеры MRX Vision (браузер не запускает нативное приложение камеры Android напрямую).",
    };
  }

  const mentionsSend = SEND_DATA_KEYWORDS.some((k) => cleaned.includes(k));

  for (const rule of RULES) {
    if (rule.aliases.some((a) => matchesAlias(cleaned, a))) {
      const confirm = Boolean(rule.alwaysConfirm) || mentionsSend;
      return {
        id: rule.id,
        label: rule.label,
        targetName: rule.targetName,
        androidPackageHint: rule.pkg,
        requiresConfirmation: confirm,
        confirmationReason: mentionsSend
          ? `Команда может отправить сообщение или данные через ${rule.targetName}. Подтвердите действие.`
          : rule.reason || "",
        webExplanation: `Команда распознана: ${rule.label} (${rule.pkg}). В браузере запуск не имитируется — для реальной проверки установки и запуска через PackageManager и Intent подключите MrxAndroidBridge или установите Android APK (/android-app).`,
      };
    }
  }

  for (const prefix of LAUNCH_PREFIXES) {
    if (cleaned.startsWith(`${prefix} `)) {
      const appQuery = cleaned
        .slice(prefix.length + 1)
        .replace(/^(приложение|программу)\s+/, "")
        .trim();
      if (appQuery && appQuery.length <= 40) {
        const sensitive = ["банк", "sber", "tinkoff", "сбер", "кошел", "wallet", "оплат", "почт", "mail"].some((k) =>
          appQuery.includes(k)
        );
        const confirm = mentionsSend || sensitive;
        return {
          id: "dynamic",
          label: `Открыть «${appQuery}»`,
          targetName: appQuery,
          androidPackageHint: "PackageManager.queryIntentActivities()",
          requiresConfirmation: confirm,
          confirmationReason: mentionsSend
            ? `Команда содержит отправку данных через «${appQuery}». Подтвердите действие.`
            : sensitive
            ? `Приложение «${appQuery}» может работать с финансами или личными данными. Подтвердите запуск.`
            : "",
          webExplanation: `Команда распознана: поиск и запуск «${appQuery}» через Android PackageManager. Веб-сайт не может видеть список установленных приложений на телефоне и запускать их — эта функция работает только в нативном APK (/android-app).`,
        };
      }
    }
  }

  return null;
}

export const VOICE_CONTROL_EXAMPLES = [
  "МРХ, запусти радар",
  "МРХ, останови радар",
  "МРХ, открой видеостудию",
  "МРХ, создай видео",
  "МРХ, сгенерируй видео",
  "МРХ, создай видео из фотографии",
  "MRX SCAN",
  "Открой камеру",
  "Что ты видишь?",
  "Сделай фото",
  "Открой YouTube",
  "Вернись домой",
];
