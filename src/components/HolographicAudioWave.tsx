import { useEffect, useRef } from "react";
import type { CoreState, VoiceLoopState } from "../types";
import { readActiveTtsAudio } from "../utils/voice";

export interface HolographicAudioWaveProps {
  coreState: CoreState;
  voiceLoopState?: VoiceLoopState;
  micLevel?: number; // 0..1 real RMS microphone level (from AnalyserNode or Android Bridge RMS)
  readMicTimeDomain?: (outSamples: number[]) => { available: boolean; rms: number };
}

const SAMPLE_POINTS = 72;
const RMS_NOISE_THRESHOLD = 0.015;

export function HolographicAudioWave({
  coreState,
  voiceLoopState,
  micLevel = 0,
  readMicTimeDomain,
}: HolographicAudioWaveProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const coreStateRef = useRef<CoreState>(coreState);
  const loopStateRef = useRef<VoiceLoopState | undefined>(voiceLoopState);
  const micLevelRef = useRef<number>(micLevel);
  const readMicTimeDomainRef = useRef(readMicTimeDomain);

  useEffect(() => {
    coreStateRef.current = coreState;
  }, [coreState]);

  useEffect(() => {
    loopStateRef.current = voiceLoopState;
  }, [voiceLoopState]);

  useEffect(() => {
    micLevelRef.current = micLevel;
  }, [micLevel]);

  useEffect(() => {
    readMicTimeDomainRef.current = readMicTimeDomain;
  }, [readMicTimeDomain]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const micSamples = new Array<number>(SAMPLE_POINTS).fill(0);
    const ttsSamples = new Array<number>(SAMPLE_POINTS).fill(0);
    const smoothedY = new Array<number>(SAMPLE_POINTS).fill(0);

    let rafId = 0;
    let prevTime = 0;
    let phase = 0;
    let smoothRms = 0;
    let pauseFade = 1;
    let cachedW = container.clientWidth || 256;
    let cachedH = container.clientHeight || 36;

    const syncCanvasSize = () => {
      const rect = container.getBoundingClientRect();
      cachedW = Math.max(rect.width || container.clientWidth || 256, 200);
      cachedH = Math.max(rect.height || container.clientHeight || 36, 32);
    };
    syncCanvasSize();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(syncCanvasSize);
      resizeObserver.observe(container);
    }

    const resolveEffectiveMode = ():
      | "IDLE"
      | "LISTENING"
      | "THINKING"
      | "SPEAKING"
      | "PAUSED"
      | "ERROR" => {
      const ls = loopStateRef.current;
      if (ls === "PAUSED") return "PAUSED";
      if (ls === "LISTENING") return "LISTENING";
      if (ls === "PROCESSING") return "THINKING";
      if (ls === "SPEAKING") return "SPEAKING";
      if (ls === "ERROR") return "ERROR";

      const cs = coreStateRef.current;
      if (cs === "listening") return "LISTENING";
      if (cs === "thinking") return "THINKING";
      if (cs === "speaking") return "SPEAKING";
      if (cs === "error") return "ERROR";
      return "IDLE";
    };

    const draw = (now: number) => {
      if (!prefersReduced) {
        rafId = requestAnimationFrame(draw);
      }
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        prevTime = now;
        return;
      }

      const dt = prevTime === 0 ? 16.7 : Math.min(64, Math.max(1, now - prevTime));
      prevTime = now;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = cachedW;
      const h = cachedH;

      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const mode = resolveEffectiveMode();
      const cy = h / 2;
      const maxWaveH = h * 0.44;

      // Frame-rate-independent smoothing factors:
      // - Fast attack (~35ms) when speech starts
      // - Gradual ~350-450ms return to straight line (tau = 115ms) when user stops speaking
      const attackAlpha = 1 - Math.exp(-dt / 35);
      const releaseAlpha = 1 - Math.exp(-dt / 115);

      const targetFade = mode === "PAUSED" ? 0.16 : 1.0;
      pauseFade += (targetFade - pauseFade) * (1 - Math.exp(-dt / 140));

      if (!prefersReduced) {
        phase += dt * (mode === "THINKING" ? 0.0085 : 0.0045);
      }

      // Measure real audio amplitude & waveform samples without any random/fake activity
      let targetRms = 0;
      let sampleSource: "time-domain-mic" | "scalar-rms-mic" | "time-domain-tts" | "thinking" | "straight" =
        "straight";

      if (mode === "LISTENING") {
        const td = readMicTimeDomainRef.current?.(micSamples);
        if (td?.available) {
          if (td.rms > RMS_NOISE_THRESHOLD) {
            targetRms = Math.min(1, Math.pow((td.rms - RMS_NOISE_THRESHOLD) * 4.8, 0.82));
            sampleSource = "time-domain-mic";
          } else {
            // Silent or below noise floor -> straight line
            targetRms = 0;
            sampleSource = "straight";
          }
        } else {
          // Real scalar RMS (e.g., Android native SpeechRecognizer onRmsChanged)
          const scalar = Math.max(0, Math.min(1, micLevelRef.current));
          if (scalar > 0.025) {
            targetRms = scalar;
            sampleSource = "scalar-rms-mic";
          } else {
            // Microphone unavailable or silent -> straight line
            targetRms = 0;
            sampleSource = "straight";
          }
        }
      } else if (mode === "SPEAKING") {
        const tts = readActiveTtsAudio(ttsSamples);
        if (tts.available && tts.level > 0.015) {
          targetRms = tts.level;
          sampleSource = "time-domain-tts";
        } else {
          // Browser speechSynthesis does not expose raw PCM audio -> keep calm straight neon line
          targetRms = 0;
          sampleSource = "straight";
        }
      } else if (mode === "THINKING" && !prefersReduced) {
        targetRms = 0.55;
        sampleSource = "thinking";
      } else {
        // IDLE, PAUSED, ERROR -> straight line with zero random motion
        targetRms = 0;
        sampleSource = "straight";
      }

      const rmsAlpha = targetRms > smoothRms ? attackAlpha : releaseAlpha;
      smoothRms += (targetRms - smoothRms) * rmsAlpha;

      // Update per-point vertical displacement
      for (let i = 0; i < SAMPLE_POINTS; i++) {
        const u = i / (SAMPLE_POINTS - 1); // 0..1 across horizontal span
        // Taper smoothly to 0 at left and right edges
        const edgeEnvelope = Math.pow(Math.sin(u * Math.PI), 1.2);
        let rawVal = 0;

        if (prefersReduced || sampleSource === "straight") {
          rawVal = 0;
        } else if (sampleSource === "time-domain-mic") {
          // Real microphone time-domain peaks/valleys scaled by real RMS amplitude
          const wave = micSamples[i] ?? 0;
          // Boost normalized sample proportionally to actual speech loudness (RMS)
          const loudnessGain = 0.35 + smoothRms * 1.65;
          rawVal = Math.max(-1, Math.min(1, wave * loudnessGain));
        } else if (sampleSource === "scalar-rms-mic") {
          // Android Bridge RMS scalar modulation (no raw PCM array provided by Android SpeechRecognizer)
          const carrier =
            Math.sin(u * Math.PI * 8 - phase * 2.1) * 0.65 +
            Math.sin(u * Math.PI * 13 + phase * 1.5) * 0.35;
          rawVal = carrier * smoothRms;
        } else if (sampleSource === "time-domain-tts") {
          const wave = ttsSamples[i] ?? 0;
          const loudnessGain = 0.35 + smoothRms * 1.55;
          rawVal = Math.max(-1, Math.min(1, wave * loudnessGain));
        } else if (sampleSource === "thinking") {
          // Fast symmetric crimson energy pulses radiating from center
          const distFromCenter = Math.abs(u - 0.5) * 2;
          const p1Pos = (phase * 0.55) % 1.25;
          const p2Pos = (phase * 0.55 + 0.625) % 1.25;
          const p1 = Math.exp(-Math.pow((distFromCenter - p1Pos) * 7.0, 2));
          const p2 = Math.exp(-Math.pow((distFromCenter - p2Pos) * 7.0, 2));
          rawVal = (p1 + p2 * 0.8) * Math.sin(u * Math.PI * 10 - phase * 1.8) * 0.72;
        }

        const targetY = rawVal * edgeEnvelope * maxWaveH * pauseFade;
        const pointAlpha = Math.abs(targetY) > Math.abs(smoothedY[i]) ? attackAlpha : releaseAlpha;
        smoothedY[i] += (targetY - smoothedY[i]) * pointAlpha;
        // Clamp micro-epsilon residuals (<0.03px) to exact 0 so silent line is razor straight
        if (targetY === 0 && Math.abs(smoothedY[i]) < 0.03) {
          smoothedY[i] = 0;
        }
      }

      const activeEnergy = Math.min(1, smoothRms * 1.4);
      const glowAlpha =
        (mode === "PAUSED"
          ? 0.32
          : mode === "ERROR"
          ? 0.62
          : 0.58 + activeEnergy * 0.42) * pauseFade;

      // Build smooth path along horizontal axis
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < SAMPLE_POINTS; i++) {
        const x = (i / (SAMPLE_POINTS - 1)) * w;
        const y = cy + smoothedY[i];
        if (i === 0) ctx.moveTo(x, y);
        else {
          const prevX = ((i - 1) / (SAMPLE_POINTS - 1)) * w;
          const prevY = cy + smoothedY[i - 1];
          ctx.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
        }
      }
      ctx.lineTo(w, cy + smoothedY[SAMPLE_POINTS - 1]);

      // Outer crimson neon glow stroke
      const glowGrad = ctx.createLinearGradient(0, cy, w, cy);
      glowGrad.addColorStop(0, "rgba(225, 29, 72, 0)");
      glowGrad.addColorStop(0.12, `rgba(255, 30, 66, ${glowAlpha * 0.72})`);
      glowGrad.addColorStop(
        0.5,
        mode === "ERROR"
          ? `rgba(245, 158, 11, ${glowAlpha})`
          : `rgba(255, 46, 76, ${glowAlpha})`
      );
      glowGrad.addColorStop(0.88, `rgba(255, 30, 66, ${glowAlpha * 0.72})`);
      glowGrad.addColorStop(1, "rgba(225, 29, 72, 0)");

      ctx.shadowColor =
        mode === "ERROR" ? "rgba(245, 158, 11, 0.7)" : "rgba(255, 30, 66, 0.9)";
      ctx.shadowBlur = 7 + activeEnergy * 9;
      ctx.strokeStyle = glowGrad;
      ctx.lineWidth = 1.7 + activeEnergy * 0.9;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();

      // Inner razor-thin bright crimson core
      ctx.shadowBlur = 0;
      const coreGrad = ctx.createLinearGradient(0, cy, w, cy);
      coreGrad.addColorStop(0, "rgba(255, 80, 110, 0)");
      coreGrad.addColorStop(0.2, `rgba(255, 95, 125, ${(0.45 + activeEnergy * 0.35) * pauseFade})`);
      coreGrad.addColorStop(0.5, `rgba(255, 175, 190, ${(0.65 + activeEnergy * 0.32) * pauseFade})`);
      coreGrad.addColorStop(0.8, `rgba(255, 95, 125, ${(0.45 + activeEnergy * 0.35) * pauseFade})`);
      coreGrad.addColorStop(1, "rgba(255, 80, 110, 0)");

      ctx.strokeStyle = coreGrad;
      ctx.lineWidth = 0.85;
      ctx.stroke();
      ctx.restore();
    };

    if (prefersReduced) {
      draw(0);
    } else {
      rafId = requestAnimationFrame(draw);
    }

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
    };
  }, []);

  const isPaused = voiceLoopState === "PAUSED";

  return (
    <div
      ref={containerRef}
      data-testid="mrx-audio-wave"
      className={`relative z-20 w-[250px] sm:w-[310px] h-9 sm:h-10 mx-auto flex items-center justify-center pointer-events-none select-none overflow-visible transition-opacity duration-500 ${
        isPaused ? "opacity-25" : "opacity-100"
      }`}
      aria-hidden="true"
    >
      {/* Subtle static CSS fallback hairline so a soft red glow remains visible if canvas is blocked */}
      <div className="absolute inset-x-4 top-1/2 -translate-y-1/2 h-[1px] rounded-full bg-gradient-to-r from-transparent via-rose-500/35 to-transparent shadow-[0_0_6px_rgba(225,29,72,0.4)]" />
      <canvas ref={canvasRef} className="relative z-10 w-full h-full block" />
    </div>
  );
}
