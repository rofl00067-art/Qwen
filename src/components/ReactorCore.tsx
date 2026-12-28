import { useEffect, useRef, useState } from "react";
import type { CoreState, VoiceLoopState } from "../types";
import { UltronReactor3D } from "./UltronReactor3D";
import { HolographicAudioWave } from "./HolographicAudioWave";

interface ReactorCoreProps {
  state: CoreState;
  size?: "lg" | "sm";
  audioLevel?: number; // 0..1 live mic level
  voiceLoopState?: VoiceLoopState;
  readMicTimeDomain?: (outSamples: number[]) => { available: boolean; rms: number };
  showAudioWave?: boolean;
  hideCaption?: boolean;
  onClick?: () => void;
  ariaLabel?: string;
}

const STATE_META: Record<CoreState, { label: string; coreColor: string; midColor: string; glowColor: string }> = {
  idle: {
    label: "Ожидание",
    coreColor: "#ff1010",
    midColor: "#990000",
    glowColor: "rgba(255, 16, 16, 0.32)",
  },
  listening: {
    label: "Прослушивание",
    coreColor: "#ff3535",
    midColor: "#dc2626",
    glowColor: "rgba(255, 16, 16, 0.58)",
  },
  thinking: {
    label: "Анализ",
    coreColor: "#ff3535",
    midColor: "#b91c1c",
    glowColor: "rgba(220, 38, 38, 0.52)",
  },
  speaking: {
    label: "Речь",
    coreColor: "#ff2e2e",
    midColor: "#990000",
    glowColor: "rgba(255, 30, 30, 0.65)",
  },
  error: {
    label: "Ошибка канала",
    coreColor: "#ff3535",
    midColor: "#7f1d1d",
    glowColor: "rgba(185, 28, 28, 0.45)",
  },
};

export function ReactorCore({
  state,
  size = "lg",
  audioLevel = 0,
  voiceLoopState,
  readMicTimeDomain,
  showAudioWave = false,
  hideCaption = false,
  onClick,
  ariaLabel,
}: ReactorCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<CoreState>(state);
  const levelRef = useRef<number>(audioLevel);
  const [use3D, setUse3D] = useState(true);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    levelRef.current = audioLevel;
  }, [audioLevel]);

  useEffect(() => {
    if (!use3D) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;
    let phase = 0;
    let smoothLevel = 0;

    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(rect.width, 64);
      const h = Math.max(rect.height, 64);

      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2;
      const r = Math.min(w, h) * 0.44;
      const curState = stateRef.current;
      const meta = STATE_META[curState];

      const speed =
        prefersReduced
          ? 0
          : curState === "thinking"
          ? 0.055
          : curState === "speaking"
          ? 0.048
          : curState === "listening"
          ? 0.036
          : 0.011;

      phase += speed;
      const targetLevel =
        curState === "speaking"
          ? 0.35 + Math.abs(Math.sin(phase * 3.1)) * 0.42 + Math.abs(Math.cos(phase * 5.7)) * 0.23
          : curState === "listening"
          ? Math.max(0.18, levelRef.current)
          : curState === "thinking"
          ? 0.26 + Math.sin(phase * 2.4) * 0.14
          : 0.05 + Math.sin(phase * 1.4) * 0.03;

      smoothLevel += (targetLevel - smoothLevel) * 0.18;

      // Ambient radial crimson bloom
      const ambient = ctx.createRadialGradient(cx, cy, r * 0.08, cx, cy, r * 1.15);
      ambient.addColorStop(0, meta.glowColor);
      ambient.addColorStop(0.55, "rgba(159, 18, 57, 0.12)");
      ambient.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = ambient;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 1.15, 0, Math.PI * 2);
      ctx.fill();

      // Outer calibrated tick ring
      const tickCount = size === "lg" ? 60 : 32;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(phase * 0.28);
      for (let i = 0; i < tickCount; i++) {
        const angle = (i / tickCount) * Math.PI * 2;
        const isMajor = i % (size === "lg" ? 5 : 4) === 0;
        const wave =
          curState === "speaking" || curState === "listening"
            ? Math.max(0, Math.sin(angle * 6 + phase * 4.5)) * smoothLevel * r * 0.16
            : curState === "thinking"
            ? Math.max(0, Math.sin(angle * 3 - phase * 4)) * r * 0.08
            : 0;
        const inner = r * 0.86;
        const outer = inner + (isMajor ? r * 0.085 : r * 0.04) + wave;
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
        ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
        ctx.strokeStyle = isMajor
          ? `rgba(255, 68, 92, ${0.48 + smoothLevel * 0.45})`
          : `rgba(255, 255, 255, ${0.14 + smoothLevel * 0.22})`;
        ctx.lineWidth = isMajor ? (size === "lg" ? 1.8 : 1.2) : 1;
        ctx.stroke();
      }
      ctx.restore();

      // Segmented mechanical turbine arcs
      const arcSegments = [
        { radius: 0.72, count: 3, span: 1.45, dir: -1, width: size === "lg" ? 3.5 : 2, alpha: 0.78 },
        { radius: 0.56, count: 4, span: 0.92, dir: 1.6, width: size === "lg" ? 2.5 : 1.6, alpha: 0.62 },
        { radius: 0.42, count: 2, span: 2.1, dir: -2.2, width: size === "lg" ? 2 : 1.4, alpha: 0.85 },
      ];

      arcSegments.forEach((seg, idx) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(phase * seg.dir + idx * 0.8);
        const step = (Math.PI * 2) / seg.count;
        for (let i = 0; i < seg.count; i++) {
          const start = i * step;
          const end = start + seg.span;
          ctx.beginPath();
          ctx.arc(0, 0, r * seg.radius, start, end);
          ctx.strokeStyle =
            curState === "error"
              ? `rgba(245, 158, 11, ${seg.alpha})`
              : `rgba(244, 63, 94, ${Math.min(1, seg.alpha * (0.7 + smoothLevel * 0.55))})`;
          ctx.lineWidth = seg.width;
          ctx.lineCap = "round";
          ctx.stroke();
        }
        ctx.restore();
      });

      // Harmonic voice ring when active
      if (curState === "listening" || curState === "speaking" || curState === "thinking") {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.beginPath();
        const pts = 96;
        for (let i = 0; i <= pts; i++) {
          const a = (i / pts) * Math.PI * 2;
          const n =
            Math.sin(a * 8 + phase * 6) * 0.5 +
            Math.sin(a * 13 - phase * 4.5) * 0.35 +
            Math.cos(a * 5 + phase * 3) * 0.15;
          const rad = r * (0.64 + n * smoothLevel * 0.14);
          const x = Math.cos(a) * rad;
          const y = Math.sin(a) * rad;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.strokeStyle = `rgba(255, 120, 140, ${0.28 + smoothLevel * 0.45})`;
        ctx.lineWidth = size === "lg" ? 1.5 : 1;
        ctx.stroke();
        ctx.restore();
      }

      // Inner metallic housing ring
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.31, 0, Math.PI * 2);
      ctx.fillStyle = "#08080b";
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.stroke();

      // Core pulsing singularity
      const coreR = r * (0.19 + smoothLevel * 0.085);
      const coreGrad = ctx.createRadialGradient(cx, cy, coreR * 0.08, cx, cy, coreR * 1.45);
      coreGrad.addColorStop(0, "#fff0f3");
      coreGrad.addColorStop(0.28, meta.coreColor);
      coreGrad.addColorStop(0.68, meta.midColor);
      coreGrad.addColorStop(1, "rgba(159, 18, 57, 0)");

      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, coreR * 1.45, 0, Math.PI * 2);
      ctx.fill();

      // Crisp inner iris triangle-like precision ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-phase * 1.1);
      ctx.beginPath();
      const irisR = r * 0.145;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const x = Math.cos(a) * irisR;
        const y = Math.sin(a) * irisR;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = "rgba(255, 240, 243, 0.72)";
      ctx.lineWidth = size === "lg" ? 1.2 : 0.9;
      ctx.stroke();
      ctx.restore();

      if (!prefersReduced) {
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => cancelAnimationFrame(rafId);
  }, [size, use3D]);

  const meta = STATE_META[state];

  return (
    <div
      className={`relative z-10 flex flex-col items-center overflow-visible ${
        size === "lg" ? "w-full" : "shrink-0"
      }`}
    >
      {use3D ? (
        <UltronReactor3D
          state={state}
          size={size}
          audioLevel={audioLevel}
          readMicTimeDomain={readMicTimeDomain}
          onClick={onClick}
          ariaLabel={ariaLabel}
        />
      ) : (
        <button
          type="button"
          onClick={onClick}
          aria-label={ariaLabel || `Реактор MRX: ${meta.label}`}
          className={`relative rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/80 transition-transform duration-200 ${
            onClick ? "cursor-pointer hover:scale-[1.03] active:scale-[0.97]" : "cursor-default"
          } ${size === "lg" ? "w-[240px] h-[240px] sm:w-[280px] sm:h-[280px]" : "w-14 h-14"}`}
        >
          <canvas ref={canvasRef} className="w-full h-full block" />
        </button>
      )}
      {size === "lg" && showAudioWave && (
        <div className="relative z-20 mt-2 flex justify-center w-full shrink-0 overflow-visible">
          <HolographicAudioWave
            coreState={state}
            voiceLoopState={voiceLoopState}
            micLevel={audioLevel}
            readMicTimeDomain={readMicTimeDomain}
          />
        </div>
      )}
      {size === "lg" && !hideCaption && (
        <div className="mt-2.5 flex items-center gap-2 text-xs text-zinc-400">
          <span className="font-display tracking-wide text-zinc-200">{meta.label}</span>
          <span aria-hidden="true">·</span>
          <span>
            {state === "listening"
              ? "Нажмите, чтобы остановить"
              : state === "speaking"
              ? "Нажмите, чтобы перебить"
              : "Нажмите на ядро для голоса"}
          </span>
        </div>
      )}
    </div>
  );
}
