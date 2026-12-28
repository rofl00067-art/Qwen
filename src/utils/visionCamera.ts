// Browser camera & snapshot utilities for MRX ULTRA X — ULTRON VISION.
// Safety guarantees:
// - Never activates camera silently (caller invokes only on explicit user action or command).
// - Always stops every MediaStreamTrack when closing camera or switching lenses.
// - Never streams video continuously to AI APIs; captures still JPEG snapshots only on demand.

import { checkSecureContext } from "./micPermission";

export type CameraFacingMode = "environment" | "user";

export interface CapturedSnapshot {
  dataBase64: string;
  previewUrl: string;
  mimeType: "image/jpeg";
  width: number;
  height: number;
  capturedAt: number;
}

export interface CameraStreamResult {
  stream: MediaStream | null;
  error: string | null;
  errorKind: "none" | "denied" | "insecure" | "not-found" | "busy" | "unsupported" | "unknown";
  instructions?: string;
}

export const CAMERA_CHROME_INSTRUCTIONS_RU =
  "Как включить камеру в Chrome: " +
  "1) На ПК: нажмите на значок замка/настроек слева от адресной строки → «Настройки сайта» → «Камера» → выберите «Разрешить» и обновите страницу. " +
  "2) На Android: нажмите «⋮» → «Настройки» → «Настройки сайтов» → «Камера» → найдите этот сайт и выберите «Разрешить».";

export const VISION_PROMPT_PRESETS = {
  whatSee:
    "Что ты видишь на этом снимке? Кратко и точно перечисли основные объекты, людей/предметы, надписи (если есть) и общую обстановку на русском языке.",
  lookAtThis:
    "Внимательно изучи этот снимок. Определи главный объект, прочитай весь видимый текст (OCR) и объясни важные детали на русском языке.",
  describeScene:
    "Опиши окружающую обстановку на этом снимке: пространство, освещение, расположение предметов, возможные детали и контекст на русском языке.",
} as const;

export function stopCameraStream(stream: MediaStream | null | undefined): number {
  if (!stream) return 0;
  let stopped = 0;
  try {
    const tracks = stream.getTracks?.() ?? [];
    for (const track of tracks) {
      try {
        track.stop();
        stopped++;
      } catch {
        // ignore individual track error
      }
    }
  } catch {
    // ignore
  }
  return stopped;
}

export function isCameraSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

export async function requestCameraStream(
  facingMode: CameraFacingMode = "environment"
): Promise<CameraStreamResult> {
  const sec = checkSecureContext();
  if (!sec.secure) {
    return {
      stream: null,
      errorKind: "insecure",
      error: "Камера недоступна: требуется защищённое соединение HTTPS или localhost.",
      instructions:
        "Откройте MRX ULTRA X по адресу https://... или http://localhost — браузер блокирует камеру на обычном HTTP.",
    };
  }

  if (!isCameraSupported()) {
    return {
      stream: null,
      errorKind: "unsupported",
      error: "Браузер не поддерживает navigator.mediaDevices.getUserMedia().",
      instructions: "Откройте приложение в актуальном Google Chrome или Edge.",
    };
  }

  const attempts: MediaStreamConstraints[] = [
    {
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    },
    {
      video: { facingMode },
      audio: false,
    },
    {
      video: true,
      audio: false,
    },
  ];

  let lastErr: unknown = null;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      return { stream, error: null, errorKind: "none" };
    } catch (err) {
      lastErr = err;
      const errName =
        err && typeof err === "object" && "name" in err
          ? String((err as { name: unknown }).name)
          : "";
      // Permission denied, missing device, busy hardware, or security error won't be fixed by looser constraints
      if (
        errName === "NotAllowedError" ||
        errName === "PermissionDeniedError" ||
        errName === "NotFoundError" ||
        errName === "DevicesNotFoundError" ||
        errName === "NotReadableError" ||
        errName === "TrackStartError" ||
        errName === "SecurityError"
      ) {
        break;
      }
    }
  }

  const errName =
    lastErr && typeof lastErr === "object" && "name" in lastErr
      ? String((lastErr as { name: unknown }).name)
      : "";

  if (errName === "NotAllowedError" || errName === "PermissionDeniedError") {
    return {
      stream: null,
      errorKind: "denied",
      error: "Доступ к камере заблокирован в браузере.",
      instructions: CAMERA_CHROME_INSTRUCTIONS_RU,
    };
  }
  if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
    return {
      stream: null,
      errorKind: "not-found",
      error: "Камера не найдена на этом устройстве.",
    };
  }
  if (errName === "NotReadableError" || errName === "TrackStartError") {
    return {
      stream: null,
      errorKind: "busy",
      error: "Камера занята другим приложением или вкладкой. Закройте её и повторите попытку.",
    };
  }
  if (errName === "SecurityError") {
    return {
      stream: null,
      errorKind: "insecure",
      error: "Доступ к камере заблокирован политикой безопасности (нужен HTTPS или localhost).",
    };
  }
  return {
    stream: null,
    errorKind: "unknown",
    error: `Не удалось запустить камеру${errName ? ` (${errName})` : ""}.`,
    instructions: CAMERA_CHROME_INSTRUCTIONS_RU,
  };
}

export function isTorchCapable(stream: MediaStream | null): boolean {
  if (!stream) return false;
  const track = stream.getVideoTracks?.()[0];
  if (!track || typeof track.getCapabilities !== "function") return false;
  try {
    const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
    return Boolean(caps.torch);
  } catch {
    return false;
  }
}

export async function setCameraTorch(
  stream: MediaStream | null,
  enabled: boolean
): Promise<{ ok: boolean; supported: boolean; message: string }> {
  const track = stream?.getVideoTracks?.()[0];
  if (!track) {
    return { ok: false, supported: false, message: "Камера не активна." };
  }
  if (!isTorchCapable(stream)) {
    return {
      ok: false,
      supported: false,
      message: "Управление вспышкой не поддерживается этой камерой или браузером.",
    };
  }
  try {
    await track.applyConstraints({
      advanced: [{ torch: enabled } as MediaTrackConstraintSet],
    });
    return {
      ok: true,
      supported: true,
      message: enabled ? "Вспышка включена." : "Вспышка выключена.",
    };
  } catch {
    return {
      ok: false,
      supported: false,
      message: "Не удалось переключить вспышку на этом устройстве.",
    };
  }
}

export function captureVideoSnapshot(
  video: HTMLVideoElement,
  options?: { maxWidth?: number; quality?: number; mirrorHorizontal?: boolean }
): CapturedSnapshot | null {
  const vw = video.videoWidth || 0;
  const vh = video.videoHeight || 0;
  if (vw < 2 || vh < 2) return null;

  const maxWidth = options?.maxWidth ?? 1280;
  const quality = options?.quality ?? 0.85;
  const scale = vw > maxWidth ? maxWidth / vw : 1;
  const width = Math.max(1, Math.round(vw * scale));
  const height = Math.max(1, Math.round(vh * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  if (options?.mirrorHorizontal) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, 0, 0, width, height);

  const previewUrl = canvas.toDataURL("image/jpeg", quality);
  const commaIdx = previewUrl.indexOf(",");
  if (commaIdx < 0) return null;
  const dataBase64 = previewUrl.slice(commaIdx + 1);
  if (!dataBase64) return null;

  return {
    dataBase64,
    previewUrl,
    mimeType: "image/jpeg",
    width,
    height,
    capturedAt: Date.now(),
  };
}

export function buildVisionPromptForCommand(
  cmdId: "vision_what_see" | "vision_look_at_this" | "vision_describe_scene",
  userQuestion?: string
): string {
  const extra = (userQuestion ?? "").trim();
  if (extra) return extra;
  if (cmdId === "vision_look_at_this") return VISION_PROMPT_PRESETS.lookAtThis;
  if (cmdId === "vision_describe_scene") return VISION_PROMPT_PRESETS.describeScene;
  return VISION_PROMPT_PRESETS.whatSee;
}
