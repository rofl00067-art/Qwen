// Microphone permission manager for MRX ULTRA X.
// Guarantees:
// 1. Never requests mic without explicit user action (caller-driven only).
// 2. Always checks HTTPS or localhost before calling getUserMedia.
// 3. Uses navigator.mediaDevices.getUserMedia({ audio: true }) on first launch.
// 4. Immediately releases temporary MediaStream via stream.getTracks().forEach(t => t.stop()).
// 5. Persists granted/denied state in localStorage to avoid repeat prompts.
// 6. Prevents concurrent or infinite permission prompt loops via in-flight promise & denied guard.

export type MicPermissionState =
  | "unknown"
  | "granted"
  | "denied"
  | "prompt"
  | "insecure"
  | "unsupported";

export interface MicPermissionCheckResult {
  state: MicPermissionState;
  granted: boolean;
  prompted: boolean;
  secureContext: boolean;
  protocol: string;
  hostname: string;
  message: string;
  instructions?: string;
}

export const MIC_PERMISSION_STORAGE_KEY = "mrx_ultra_x_mic_permission_v1";

export const CHROME_MIC_INSTRUCTIONS_RU =
  "Как включить микрофон в Chrome: " +
  "1) На ПК: нажмите на значок замка/настроек слева от адресной строки → «Настройки сайта» → «Микрофон» → выберите «Разрешить» и обновите страницу. " +
  "2) На Android: нажмите «⋮» → «Настройки» → «Настройки сайтов» → «Микрофон» → найдите этот сайт и выберите «Разрешить».";

export const MIC_STATE_LABELS_RU: Record<MicPermissionState, string> = {
  unknown: "Не проверен",
  prompt: "Ожидает разрешения",
  granted: "Доступ разрешён",
  denied: "Заблокирован в браузере",
  insecure: "Нужен HTTPS / localhost",
  unsupported: "Не поддерживается",
};

interface StoredMicPermission {
  state: "granted" | "denied";
  updatedAt: number;
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function loadSavedMicPermission(): "granted" | "denied" | null {
  const storage = getSafeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(MIC_PERMISSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredMicPermission>;
    if (parsed.state === "granted" || parsed.state === "denied") {
      return parsed.state;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveMicPermission(state: "granted" | "denied"): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    const payload: StoredMicPermission = {
      state,
      updatedAt: Date.now(),
    };
    storage.setItem(MIC_PERMISSION_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function clearSavedMicPermission(): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.removeItem(MIC_PERMISSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function checkSecureContext(): {
  secure: boolean;
  protocol: string;
  hostname: string;
} {
  if (typeof window === "undefined" || !window.location) {
    return { secure: false, protocol: "", hostname: "" };
  }
  const protocol = window.location.protocol || "";
  const hostname = (window.location.hostname || "").toLowerCase();
  const isLocalhost =
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
  const isHttps = protocol === "https:";
  const secure = Boolean(window.isSecureContext || isHttps || isLocalhost);
  return { secure, protocol, hostname };
}

export async function queryBrowserMicPermission(): Promise<
  "granted" | "denied" | "prompt" | null
> {
  if (typeof navigator === "undefined" || !navigator.permissions?.query) {
    return null;
  }
  try {
    const status = await navigator.permissions.query({
      name: "microphone" as PermissionName,
    });
    if (
      status.state === "granted" ||
      status.state === "denied" ||
      status.state === "prompt"
    ) {
      return status.state;
    }
    return null;
  } catch {
    // Permissions API does not support "microphone" in some browsers / WebViews
    return null;
  }
}

export function stopStreamTracks(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // ignore individual track stop errors
      }
    });
  } catch {
    // ignore
  }
}

export function getInitialPassiveMicState(): MicPermissionState {
  const sec = checkSecureContext();
  if (!sec.secure) return "insecure";
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.getUserMedia
  ) {
    return "unsupported";
  }
  return loadSavedMicPermission() ?? "unknown";
}

let inFlightPermissionRequest: Promise<MicPermissionCheckResult> | null = null;

function mapGetUserMediaError(
  err: unknown,
  sec: { secure: boolean; protocol: string; hostname: string }
): MicPermissionCheckResult {
  const errName =
    err && typeof err === "object" && "name" in err
      ? String((err as { name: unknown }).name)
      : "";

  if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
    saveMicPermission("denied");
    return {
      state: "denied",
      granted: false,
      prompted: true,
      secureContext: sec.secure,
      protocol: sec.protocol,
      hostname: sec.hostname,
      message: "Доступ к микрофону заблокирован в браузере.",
      instructions: CHROME_MIC_INSTRUCTIONS_RU,
    };
  }

  if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
    return {
      state: "unsupported",
      granted: false,
      prompted: true,
      secureContext: sec.secure,
      protocol: sec.protocol,
      hostname: sec.hostname,
      message: "Микрофон не найден. Подключите микрофон и нажмите «ПРОВЕРИТЬ МИКРОФОН».",
    };
  }

  if (errName === "NotReadableError" || errName === "TrackStartError") {
    return {
      state: "prompt",
      granted: false,
      prompted: true,
      secureContext: sec.secure,
      protocol: sec.protocol,
      hostname: sec.hostname,
      message:
        "Микрофон сейчас занят другим приложением или вкладкой. Закройте его и повторите проверку.",
    };
  }

  if (errName === "SecurityError") {
    return {
      state: "insecure",
      granted: false,
      prompted: true,
      secureContext: false,
      protocol: sec.protocol,
      hostname: sec.hostname,
      message:
        "Браузер заблокировал доступ к микрофону из-за небезопасного контекста. Используйте HTTPS или localhost.",
    };
  }

  return {
    state: "unknown",
    granted: false,
    prompted: true,
    secureContext: sec.secure,
    protocol: sec.protocol,
    hostname: sec.hostname,
    message: `Не удалось получить доступ к микрофону${errName ? ` (${errName})` : ""}.`,
    instructions: CHROME_MIC_INSTRUCTIONS_RU,
  };
}

/**
 * Checks or requests microphone permission on an explicit user action.
 * Never call this inside useEffect on mount.
 * Always stops all MediaStream tracks immediately after verification so SpeechRecognition is never blocked.
 */
export async function requestOrVerifyMicPermission(options?: {
  mode?: "voice-start" | "test";
}): Promise<MicPermissionCheckResult> {
  if (inFlightPermissionRequest) {
    return inFlightPermissionRequest;
  }

  const mode = options?.mode ?? "voice-start";

  const run = async (): Promise<MicPermissionCheckResult> => {
    const sec = checkSecureContext();
    if (!sec.secure) {
      return {
        state: "insecure",
        granted: false,
        prompted: false,
        secureContext: false,
        protocol: sec.protocol,
        hostname: sec.hostname,
        message:
          "Микрофон недоступен: требуется защищённое соединение HTTPS или localhost.",
      };
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      return {
        state: "unsupported",
        granted: false,
        prompted: false,
        secureContext: true,
        protocol: sec.protocol,
        hostname: sec.hostname,
        message:
          "Браузер не поддерживает navigator.mediaDevices.getUserMedia. Откройте MRX в Google Chrome.",
      };
    }

    const browserState = await queryBrowserMicPermission();
    const savedState = loadSavedMicPermission();

    // Sync local cache if browser Permissions API has authoritative state
    if (browserState === "granted") {
      saveMicPermission("granted");
    } else if (browserState === "denied") {
      saveMicPermission("denied");
      // Never enter an infinite prompt loop when browser explicitly reports denied
      return {
        state: "denied",
        granted: false,
        prompted: false,
        secureContext: true,
        protocol: sec.protocol,
        hostname: sec.hostname,
        message: "Доступ к микрофону заблокирован в настройках Chrome.",
        instructions: CHROME_MIC_INSTRUCTIONS_RU,
      };
    } else if (browserState === "prompt" && savedState === "granted") {
      // User revoked/reset permission in Chrome settings
      clearSavedMicPermission();
    }

    // Reuse previously granted permission without repeated getUserMedia prompts on voice-start
    if (
      mode === "voice-start" &&
      (browserState === "granted" || (browserState === null && savedState === "granted"))
    ) {
      return {
        state: "granted",
        granted: true,
        prompted: false,
        secureContext: true,
        protocol: sec.protocol,
        hostname: sec.hostname,
        message: "Доступ к микрофону уже разрешён.",
      };
    }

    // Avoid looping prompts when user already denied and Permissions API is unavailable
    if (mode === "voice-start" && browserState === null && savedState === "denied") {
      return {
        state: "denied",
        granted: false,
        prompted: false,
        secureContext: true,
        protocol: sec.protocol,
        hostname: sec.hostname,
        message:
          "Доступ к микрофону ранее был отклонён. Разрешите его в Chrome или нажмите «ПРОВЕРИТЬ МИКРОФОН».",
        instructions: CHROME_MIC_INSTRUCTIONS_RU,
      };
    }

    // Request permission (first launch, prompt state, or explicit test button)
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const trackCount = stream.getAudioTracks?.().length ?? stream.getTracks?.().length ?? 0;
      saveMicPermission("granted");
      return {
        state: "granted",
        granted: true,
        prompted: true,
        secureContext: true,
        protocol: sec.protocol,
        hostname: sec.hostname,
        message:
          mode === "test"
            ? `Микрофон работает и освобождён после проверки (аудиодорожек: ${Math.max(trackCount, 1)}).`
            : "Доступ к микрофону разрешён.",
      };
    } catch (err) {
      return mapGetUserMediaError(err, sec);
    } finally {
      // ALWAYS release the temporary stream so hardware mic is never locked
      stopStreamTracks(stream);
    }
  };

  inFlightPermissionRequest = run().finally(() => {
    inFlightPermissionRequest = null;
  });

  return inFlightPermissionRequest;
}

/**
 * Test helper: resets module-level in-flight state if needed.
 */
export function _resetMicPermissionInFlightForTests(): void {
  inFlightPermissionRequest = null;
}
