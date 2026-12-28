// UltronReactor3D component for MRX ULTRA X — Volumetric Crimson Holographic Particle Sphere.
// Structure:
// - Pure 3D volumetric particle sphere (NO solid sphere, NO metallic rings, NO electrons, NO plasma disks).
// - Dense orderly dotted spherical lattice across inner & main spherical surfaces with front/back depth dimming.
// - Layered circular wave interference patterns + organic wave distortions traveling across the mesh.
// - Irregular flowing wavy particle bands hugging and orbiting the outer spherical surface independently.
// - Exact MRX red-on-black palette: #FF1010 (main), #FF3535 (highlights), #990000 (secondary), #030303 (bg).
// - Real voice reactivity (mic RMS + TTS amplitude) and 2-draw-call GPU shader architecture for Android.

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { CoreState } from "../types";
import { readActiveTtsAudio } from "../utils/voice";

interface UltronReactor3DProps {
  state: CoreState;
  size?: "lg" | "sm";
  audioLevel?: number; // 0..1 live mic level
  readMicTimeDomain?: (outSamples: number[]) => { available: boolean; rms: number };
  onClick?: () => void;
  ariaLabel?: string;
}

const _tmpSamples = new Array<number>(64).fill(0);

function detectSoftwareWebGl(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2") || probe.getContext("webgl");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || "");
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function deterministicHash(index: number, salt: number): number {
  const x = Math.sin(index * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

const SPHERE_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uWaveSpeed;
  uniform float uWaveAmp;
  uniform float uAudioAmp;
  uniform float uPulsePhase;
  uniform float uPulseStrength;
  uniform float uBurst;
  uniform float uPointScale;

  attribute float aSize;
  attribute float aPhase;
  attribute float aLayer;
  attribute float aHeat;

  varying float vHeat;
  varying float vGlow;
  varying float vDepth;

  void main() {
    vec3 dir = normalize(position);
    float baseR = length(position);

    // Layered circular wave patterns radiating across the spherical particle mesh
    vec3 c1 = normalize(vec3(0.55, 0.72, 0.42));
    vec3 c2 = normalize(vec3(-0.68, -0.35, 0.64));
    vec3 c3 = normalize(vec3(0.18, -0.82, -0.54));

    float arc1 = acos(clamp(dot(dir, c1), -1.0, 1.0));
    float arc2 = acos(clamp(dot(dir, c2), -1.0, 1.0));
    float arc3 = acos(clamp(dot(dir, c3), -1.0, 1.0));

    float ringWave1 = sin(arc1 * 13.0 - uTime * uWaveSpeed * 1.35);
    float ringWave2 = sin(arc2 * 10.5 - uTime * uWaveSpeed * 1.05 + 1.4);
    float ringWave3 = sin(arc3 * 8.5 + uTime * uWaveSpeed * 0.85);

    // Organic traveling mesh distortion
    float organic =
      sin(dir.x * 5.2 + dir.y * 3.8 + uTime * uWaveSpeed * 0.9) *
      cos(dir.z * 4.6 - dir.y * 3.2 - uTime * uWaveSpeed * 0.7);

    float layeredWave = ringWave1 * 0.42 + ringWave2 * 0.30 + ringWave3 * 0.16 + organic * 0.32;

    // Traveling spherical energy pulse sweep
    float pulseSweep = exp(-pow(dir.y - uPulsePhase, 2.0) * 10.0) * uPulseStrength;

    float radialDisp =
      layeredWave * (uWaveAmp + uAudioAmp * 0.14) * (0.75 + aLayer * 0.35) +
      pulseSweep * (0.045 + uBurst * 0.08) +
      uAudioAmp * 0.07 * (0.5 + 0.5 * ringWave1) +
      uBurst * 0.055;

    vec3 displaced = dir * (baseR + radialDisp);
    vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // Volumetric depth falloff: front hemisphere bright, rear hemisphere darker for crisp 3D read
    float zView = -mvPosition.z;
    float frontFactor = clamp((6.8 - zView) / 2.9, 0.0, 1.0);
    vDepth = mix(0.24, 1.0, pow(frontFactor, 1.25));

    float crest = max(0.0, layeredWave);
    vHeat = clamp(
      aHeat * 0.58 +
      crest * (0.34 + uAudioAmp * 0.42) +
      pulseSweep * 0.65 +
      uBurst * 0.38,
      0.0,
      1.0
    );

    vGlow = clamp(
      (0.75 + crest * 0.55 + pulseSweep * 0.7 + uAudioAmp * 0.55 + uBurst * 0.55) * (0.55 + 0.45 * frontFactor),
      0.32,
      1.75
    );

    float perspectiveScale = uPointScale / max(1.0, zView);
    gl_PointSize = clamp(
      aSize * perspectiveScale * (0.85 + 0.25 * frontFactor + crest * 0.25 + pulseSweep * 0.35 + uAudioAmp * 0.32),
      1.4,
      34.0
    );
  }
`;

const BANDS_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSpeedMul;
  uniform float uAudioAmp;
  uniform float uBurst;
  uniform float uPointScale;

  attribute float aAngle;
  attribute float aRadius;
  attribute float aTiltX;
  attribute float aTiltY;
  attribute float aTiltZ;
  attribute float aBandSpeed;
  attribute float aSize;
  attribute float aWaveFreq;
  attribute float aRibbonPhase;
  attribute float aHeat;

  varying float vHeat;
  varying float vGlow;
  varying float vDepth;

  mat3 rotX(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(1.0, 0.0, 0.0, 0.0, c, -s, 0.0, s, c);
  }

  mat3 rotY(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c);
  }

  mat3 rotZ(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(c, -s, 0.0, s, c, 0.0, 0.0, 0.0, 1.0);
  }

  void main() {
    float theta = aAngle + uTime * aBandSpeed * uSpeedMul;

    // Irregular flowing wavy undulations hugging the outer sphere surface
    float w1 = sin(theta * aWaveFreq + uTime * 1.6 + aRibbonPhase);
    float w2 = cos(theta * (aWaveFreq + 2.0) - uTime * 1.15 + aRibbonPhase * 1.7);
    float radialRipple = (w1 * 0.065 + w2 * 0.038) * (1.0 + uAudioAmp * 1.45) + uBurst * 0.065;
    float latRipple = (sin(theta * (aWaveFreq - 1.0) - uTime * 1.35 + aRibbonPhase) * 0.16 + w2 * 0.08) * (1.0 + uAudioAmp * 0.9);

    float r = aRadius + radialRipple;
    vec3 localPos = vec3(cos(theta) * r, latRipple, sin(theta) * r);
    vec3 rotated = rotZ(aTiltZ) * (rotY(aTiltY + uTime * aBandSpeed * 0.18 * uSpeedMul) * (rotX(aTiltX) * localPos));

    vec4 mvPosition = modelViewMatrix * vec4(rotated, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float zView = -mvPosition.z;
    float frontFactor = clamp((6.9 - zView) / 3.1, 0.0, 1.0);
    vDepth = mix(0.26, 1.0, pow(frontFactor, 1.2));

    float pulse = 0.5 + 0.5 * sin(theta * 3.0 - uTime * 2.6 + aRibbonPhase);
    vHeat = clamp(aHeat * 0.6 + pulse * 0.35 + uAudioAmp * 0.4 + uBurst * 0.35, 0.0, 1.0);
    vGlow = clamp((0.72 + pulse * 0.58 + uAudioAmp * 0.55 + uBurst * 0.55) * (0.55 + 0.45 * frontFactor), 0.32, 1.7);

    float perspectiveScale = uPointScale / max(1.0, zView);
    gl_PointSize = clamp(
      aSize * perspectiveScale * (0.85 + 0.25 * frontFactor + pulse * 0.25 + uAudioAmp * 0.3),
      1.3,
      30.0
    );
  }
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColorSecondary;
  uniform vec3 uColorMain;
  uniform vec3 uColorHighlight;
  uniform float uOpacity;

  varying float vHeat;
  varying float vGlow;
  varying float vDepth;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float dist = length(uv) * 2.0;
    if (dist > 1.0) discard;

    // Crisp dot core + soft glowing bloom halo
    float core = 1.0 - smoothstep(0.0, 0.36, dist);
    float halo = exp(-dist * dist * 5.8);
    float alpha = (core * 0.96 + halo * 0.55) * uOpacity * vDepth;

    vec3 col = mix(uColorSecondary, uColorMain, smoothstep(0.08, 0.62, vHeat));
    col = mix(col, uColorHighlight, smoothstep(0.58, 1.0, vHeat) * (0.55 + 0.45 * core));

    gl_FragColor = vec4(col * vGlow, clamp(alpha, 0.0, 1.0));
  }
`;

const SPARKS_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSpeedMul;
  uniform float uActivity;
  uniform float uAudioAmp;
  uniform float uSparkThreshold;
  uniform float uBurst;
  uniform float uPointScale;

  attribute float aAngle;
  attribute float aBaseRadius;
  attribute float aExcursion;
  attribute float aTiltX;
  attribute float aTiltY;
  attribute float aTiltZ;
  attribute float aOrbitSpeed;
  attribute float aRadialFreq;
  attribute float aPhase;
  attribute float aTrailIndex;
  attribute float aSize;
  attribute float aBrightness;
  attribute float aActiveOrder;

  varying float vTrail;
  varying float vHeat;
  varying float vAlpha;
  varying float vDepth;

  mat3 rotX(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(1.0, 0.0, 0.0, 0.0, c, -s, 0.0, s, c);
  }

  mat3 rotY(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c);
  }

  mat3 rotZ(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(c, -s, 0.0, s, c, 0.0, 0.0, 0.0, 1.0);
  }

  void main() {
    float activeMask = smoothstep(aActiveOrder - 0.14, aActiveOrder + 0.06, uSparkThreshold);
    float trailNorm = aTrailIndex / 6.0;
    float trailLag = (0.026 + uActivity * 0.015 + uAudioAmp * 0.012) * aTrailIndex;
    float t = uTime * uSpeedMul - trailLag;

    float theta = aAngle + t * aOrbitSpeed;
    // Smooth outward surge and graceful return toward the sphere
    float outCycle = 0.5 + 0.5 * sin(t * aRadialFreq + aPhase);
    float flyOut = pow(outCycle, 3.0) * aExcursion * (0.68 + uActivity * 0.52 + uAudioAmp * 0.65 + uBurst * 0.35);
    float latWobble = sin(t * (aRadialFreq * 1.25) + aPhase * 1.7) * 0.22;

    float r = min(aBaseRadius + flyOut, 2.06);
    vec3 localPos = vec3(cos(theta) * r, latWobble * r * 0.38, sin(theta) * r);
    vec3 rotated = rotZ(aTiltZ) * (rotY(aTiltY + t * aOrbitSpeed * 0.14) * (rotX(aTiltX) * localPos));

    vec4 mvPosition = modelViewMatrix * vec4(rotated, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float zView = -mvPosition.z;
    float frontFactor = clamp((7.4 - zView) / 3.4, 0.0, 1.0);
    vDepth = mix(0.32, 1.0, pow(frontFactor, 1.15));

    // Organic time-varying shimmer per spark
    float energyShimmer = 0.72 + 0.28 * sin(uTime * 2.4 + aPhase * 2.3);
    float trailFade = pow(1.0 - trailNorm, 1.75);

    vTrail = trailNorm;
    vHeat = clamp((1.0 - trailNorm * 0.85) * (0.52 + 0.32 * outCycle + uAudioAmp * 0.38 + uBurst * 0.3), 0.0, 1.0);
    vAlpha = activeMask * trailFade * aBrightness * energyShimmer * (0.72 + uActivity * 0.42 + uAudioAmp * 0.45);

    float perspectiveScale = uPointScale / max(1.0, zView);
    float sizeFactor = mix(1.05, 0.34, trailNorm);
    gl_PointSize = clamp(
      aSize * sizeFactor * perspectiveScale * (0.82 + 0.24 * frontFactor + uAudioAmp * 0.32 + outCycle * 0.2),
      1.1,
      32.0
    );
  }
`;

const SPARK_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColorSecondary;
  uniform vec3 uColorMain;
  uniform vec3 uColorHighlight;
  uniform float uOpacity;

  varying float vTrail;
  varying float vHeat;
  varying float vAlpha;
  varying float vDepth;

  void main() {
    if (vAlpha <= 0.01) discard;
    vec2 uv = gl_PointCoord - vec2(0.5);
    float dist = length(uv) * 2.0;
    if (dist > 1.0) discard;

    float coreSharpness = mix(0.42, 0.18, vTrail);
    float core = 1.0 - smoothstep(0.0, coreSharpness, dist);
    float halo = exp(-dist * dist * mix(4.6, 3.2, vTrail));
    float alpha = (core * 0.98 + halo * 0.58) * vAlpha * vDepth * uOpacity;

    vec3 col = mix(uColorSecondary, uColorMain, smoothstep(0.05, 0.55, vHeat));
    col = mix(col, uColorHighlight, smoothstep(0.55, 1.0, vHeat) * (0.45 + 0.55 * core));

    gl_FragColor = vec4(col * (1.15 + core * 0.65), clamp(alpha, 0.0, 1.0));
  }
`;

const FLASHES_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSpeedMul;
  uniform float uSparkThreshold;
  uniform float uFlashIntensity;
  uniform float uAudioAmp;
  uniform float uBurst;
  uniform float uPointScale;

  attribute float aAngle;
  attribute float aBaseRadius;
  attribute float aTiltX;
  attribute float aTiltY;
  attribute float aTiltZ;
  attribute float aOrbitSpeed;
  attribute float aFlashFreq;
  attribute float aPhase;
  attribute float aSize;
  attribute float aActiveOrder;

  varying float vFlash;
  varying float vAlpha;
  varying float vDepth;

  mat3 rotX(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(1.0, 0.0, 0.0, 0.0, c, -s, 0.0, s, c);
  }

  mat3 rotY(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(c, 0.0, s, 0.0, 1.0, 0.0, -s, 0.0, c);
  }

  mat3 rotZ(float a) {
    float c = cos(a);
    float s = sin(a);
    return mat3(c, -s, 0.0, s, c, 0.0, 0.0, 0.0, 1.0);
  }

  void main() {
    float activeMask = smoothstep(aActiveOrder - 0.15, aActiveOrder + 0.08, uSparkThreshold + 0.14);
    float t = uTime * (0.45 + uSpeedMul * 0.35);
    float theta = aAngle + t * aOrbitSpeed;
    float r = aBaseRadius + sin(t * 0.95 + aPhase) * 0.09;

    vec3 localPos = vec3(cos(theta) * r, sin(t * 0.7 + aPhase) * 0.16, sin(theta) * r);
    vec3 rotated = rotZ(aTiltZ) * (rotY(aTiltY) * (rotX(aTiltX) * localPos));

    vec4 mvPosition = modelViewMatrix * vec4(rotated, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float zView = -mvPosition.z;
    float frontFactor = clamp((7.4 - zView) / 3.4, 0.0, 1.0);
    vDepth = mix(0.35, 1.0, frontFactor);

    // Sharp intermittent micro energy flash pulse
    float pulseWave = 0.5 + 0.5 * sin(uTime * aFlashFreq + aPhase * 3.7);
    float flash = pow(pulseWave, 20.0);

    vFlash = flash;
    vAlpha = activeMask * flash * (uFlashIntensity + uAudioAmp * 0.75 + uBurst * 0.8);

    float perspectiveScale = uPointScale / max(1.0, zView);
    gl_PointSize = clamp(
      aSize * perspectiveScale * (0.55 + flash * 1.65 + uAudioAmp * 0.35),
      1.0,
      30.0
    );
  }
`;

const FLASH_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColorMain;
  uniform vec3 uColorHighlight;
  uniform float uOpacity;

  varying float vFlash;
  varying float vAlpha;
  varying float vDepth;

  void main() {
    if (vAlpha <= 0.015) discard;
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv) * 2.0;
    if (d > 1.0) discard;

    float core = 1.0 - smoothstep(0.0, 0.34, d);
    float crossFlare =
      exp(-abs(uv.x) * 22.0) * exp(-abs(uv.y) * 5.0) +
      exp(-abs(uv.y) * 22.0) * exp(-abs(uv.x) * 5.0);
    float halo = exp(-d * d * 5.0);

    float alpha = (core * 0.96 + crossFlare * 0.42 + halo * 0.48) * vAlpha * vDepth * uOpacity;
    vec3 col = mix(uColorMain, uColorHighlight, clamp(core + crossFlare * 0.55 + vFlash * 0.25, 0.0, 1.0));

    gl_FragColor = vec4(col * (1.25 + core * 0.75), clamp(alpha, 0.0, 1.0));
  }
`;

function buildOrderlyParticleSphere(isLarge: boolean, isSoftwareGl: boolean): THREE.BufferGeometry {
  // 1. Orderly latitude-longitude dotted main outer spherical mesh
  const latRows = isLarge ? (isSoftwareGl ? 32 : 42) : 16;
  const maxLonPts = isLarge ? (isSoftwareGl ? 64 : 84) : 32;
  const outerRadius = 1.48;

  // 2. Orderly inner spherical particle shell for volumetric depth
  const innerLatRows = isLarge ? (isSoftwareGl ? 18 : 24) : 10;
  const innerMaxLon = isLarge ? (isSoftwareGl ? 36 : 48) : 20;
  const innerRadius = 1.16;

  // Pre-collect coordinates so spacing stays even across poles and equator
  const pts: Array<{
    x: number;
    y: number;
    z: number;
    size: number;
    phase: number;
    layer: number;
    heat: number;
  }> = [];

  const appendOrderlyShell = (
    rows: number,
    maxCols: number,
    radius: number,
    layerVal: number,
    sizeBase: number,
    heatBase: number
  ) => {
    for (let r = 1; r < rows; r++) {
      const phi = (r / rows) * Math.PI;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);
      const cols = Math.max(8, Math.round(maxCols * sinPhi));
      for (let c = 0; c < cols; c++) {
        const theta = (c / cols) * Math.PI * 2 + (r % 2 === 0 ? 0 : Math.PI / cols);
        const h1 = deterministicHash(r * 131 + c, layerVal * 10 + 1);
        const h2 = deterministicHash(r * 131 + c, layerVal * 10 + 2);
        const rad = radius + (h1 - 0.5) * 0.02;

        pts.push({
          x: sinPhi * Math.cos(theta) * rad,
          y: cosPhi * rad,
          z: sinPhi * Math.sin(theta) * rad,
          size: sizeBase * (0.8 + h1 * 0.45),
          phase: theta + phi * 1.5 + h2 * 0.4,
          layer: layerVal,
          heat: heatBase + h2 * 0.25,
        });
      }
    }
  };

  appendOrderlyShell(latRows, maxLonPts, outerRadius, 0.85, isLarge ? 1.85 : 1.45, 0.55);
  appendOrderlyShell(innerLatRows, innerMaxLon, innerRadius, 0.35, isLarge ? 1.35 : 1.15, 0.25);

  const count = pts.length;
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);
  const layers = new Float32Array(count);
  const heats = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const p = pts[i];
    positions[i * 3] = p.x;
    positions[i * 3 + 1] = p.y;
    positions[i * 3 + 2] = p.z;
    sizes[i] = p.size;
    phases[i] = p.phase;
    layers[i] = p.layer;
    heats[i] = p.heat;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  geo.setAttribute("aLayer", new THREE.BufferAttribute(layers, 1));
  geo.setAttribute("aHeat", new THREE.BufferAttribute(heats, 1));
  return geo;
}

function buildFlowingWavyBands(isLarge: boolean, isSoftwareGl: boolean): THREE.BufferGeometry {
  // Irregular flowing wavy particle bands wrapping closely around the outer spherical surface (r ~ 1.54 - 1.70)
  const bandConfigs = isLarge
    ? [
        { radius: 1.56, count: isSoftwareGl ? 240 : 380, tiltX: 0.36, tiltY: 0.2, tiltZ: 0.22, speed: 0.36, freq: 3.0, spread: 0.11 },
        { radius: 1.60, count: isSoftwareGl ? 240 : 380, tiltX: -0.62, tiltY: 1.05, tiltZ: 0.48, speed: -0.30, freq: 4.0, spread: 0.12 },
        { radius: 1.64, count: isSoftwareGl ? 220 : 350, tiltX: 0.94, tiltY: -0.75, tiltZ: -0.38, speed: 0.26, freq: 3.0, spread: 0.13 },
        { radius: 1.67, count: isSoftwareGl ? 210 : 330, tiltX: -1.12, tiltY: 0.45, tiltZ: -0.78, speed: -0.22, freq: 5.0, spread: 0.11 },
        { radius: 1.59, count: isSoftwareGl ? 200 : 320, tiltX: 0.18, tiltY: 2.1, tiltZ: 1.15, speed: 0.32, freq: 4.0, spread: 0.10 },
        { radius: 1.69, count: isSoftwareGl ? 190 : 300, tiltX: 1.38, tiltY: -1.45, tiltZ: 0.62, speed: -0.19, freq: 3.0, spread: 0.12 },
      ]
    : [
        { radius: 1.58, count: 120, tiltX: 0.42, tiltY: 0.3, tiltZ: 0.24, speed: 0.35, freq: 3.0, spread: 0.11 },
        { radius: 1.64, count: 120, tiltX: -0.78, tiltY: 1.1, tiltZ: 0.55, speed: -0.28, freq: 4.0, spread: 0.12 },
        { radius: 1.68, count: 110, tiltX: 1.12, tiltY: -0.8, tiltZ: -0.45, speed: 0.24, freq: 3.0, spread: 0.11 },
      ];

  const total = bandConfigs.reduce((sum, b) => sum + b.count, 0);
  const positions = new Float32Array(total * 3);
  const angles = new Float32Array(total);
  const radii = new Float32Array(total);
  const tiltsX = new Float32Array(total);
  const tiltsY = new Float32Array(total);
  const tiltsZ = new Float32Array(total);
  const speeds = new Float32Array(total);
  const sizes = new Float32Array(total);
  const freqs = new Float32Array(total);
  const phases = new Float32Array(total);
  const heats = new Float32Array(total);

  let ptr = 0;
  bandConfigs.forEach((cfg, bIdx) => {
    for (let i = 0; i < cfg.count; i++) {
      const h1 = deterministicHash(i + bIdx * 700, 19);
      const h2 = deterministicHash(i + bIdx * 700, 23);
      const h3 = deterministicHash(i + bIdx * 700, 29);

      // Multi-strand organic band ribbon
      const angle = (i / cfg.count) * Math.PI * 2 + (h1 - 0.5) * 0.05;
      const rad = cfg.radius + (h2 - 0.5) * cfg.spread;

      positions[ptr * 3] = Math.cos(angle) * rad;
      positions[ptr * 3 + 1] = 0;
      positions[ptr * 3 + 2] = Math.sin(angle) * rad;

      angles[ptr] = angle;
      radii[ptr] = rad;
      tiltsX[ptr] = cfg.tiltX + (h1 - 0.5) * 0.09;
      tiltsY[ptr] = cfg.tiltY + (h2 - 0.5) * 0.09;
      tiltsZ[ptr] = cfg.tiltZ + (h3 - 0.5) * 0.09;
      speeds[ptr] = cfg.speed;
      sizes[ptr] = (isLarge ? 1.45 : 1.2) + h3 * 1.35;
      freqs[ptr] = cfg.freq;
      phases[ptr] = bIdx * 1.35 + h2 * 1.2;
      heats[ptr] = 0.35 + h1 * 0.55;
      ptr += 1;
    }
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("aAngle", new THREE.BufferAttribute(angles, 1));
  geo.setAttribute("aRadius", new THREE.BufferAttribute(radii, 1));
  geo.setAttribute("aTiltX", new THREE.BufferAttribute(tiltsX, 1));
  geo.setAttribute("aTiltY", new THREE.BufferAttribute(tiltsY, 1));
  geo.setAttribute("aTiltZ", new THREE.BufferAttribute(tiltsZ, 1));
  geo.setAttribute("aBandSpeed", new THREE.BufferAttribute(speeds, 1));
  geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute("aWaveFreq", new THREE.BufferAttribute(freqs, 1));
  geo.setAttribute("aRibbonPhase", new THREE.BufferAttribute(phases, 1));
  geo.setAttribute("aHeat", new THREE.BufferAttribute(heats, 1));
  return geo;
}

function buildEnergySparksAndTrails(isLarge: boolean, isSoftwareGl: boolean): THREE.BufferGeometry {
  const sparkCount = isLarge ? (isSoftwareGl ? 36 : 56) : 18;
  const trailSteps = 7; // 0 = head, 1..6 = fading glowing trail
  const total = sparkCount * trailSteps;

  const positions = new Float32Array(total * 3);
  const angles = new Float32Array(total);
  const baseRadii = new Float32Array(total);
  const excursions = new Float32Array(total);
  const tiltsX = new Float32Array(total);
  const tiltsY = new Float32Array(total);
  const tiltsZ = new Float32Array(total);
  const orbitSpeeds = new Float32Array(total);
  const radialFreqs = new Float32Array(total);
  const phases = new Float32Array(total);
  const trailIndices = new Float32Array(total);
  const sizes = new Float32Array(total);
  const brightnesses = new Float32Array(total);
  const activeOrders = new Float32Array(total);

  let ptr = 0;
  for (let s = 0; s < sparkCount; s++) {
    const h1 = deterministicHash(s, 31);
    const h2 = deterministicHash(s, 37);
    const h3 = deterministicHash(s, 41);
    const h4 = deterministicHash(s, 43);
    const h5 = deterministicHash(s, 47);
    const h6 = deterministicHash(s, 53);

    const angle = h1 * Math.PI * 2;
    const baseRadius = 1.56 + h2 * 0.24; // Close outer orbit around sphere
    const excursion = 0.09 + h3 * 0.24;  // Outward fly-out & return amplitude
    const tiltX = (h4 - 0.5) * Math.PI * 1.45;
    const tiltY = (h5 - 0.5) * Math.PI * 2.0;
    const tiltZ = (h6 - 0.5) * Math.PI * 1.1;
    const dir = s % 2 === 0 ? 1 : -1;
    const orbitSpeed = dir * (0.42 + h2 * 0.78);
    const radialFreq = 0.55 + h4 * 0.95;
    const phase = h5 * Math.PI * 2;
    const size = (isLarge ? 1.35 : 1.05) + h3 * (isLarge ? 1.65 : 0.9);
    const brightness = 0.72 + h1 * 0.48;
    const activeOrder = s / Math.max(1, sparkCount - 1);

    for (let t = 0; t < trailSteps; t++) {
      positions[ptr * 3] = Math.cos(angle) * baseRadius;
      positions[ptr * 3 + 1] = 0;
      positions[ptr * 3 + 2] = Math.sin(angle) * baseRadius;

      angles[ptr] = angle;
      baseRadii[ptr] = baseRadius;
      excursions[ptr] = excursion;
      tiltsX[ptr] = tiltX;
      tiltsY[ptr] = tiltY;
      tiltsZ[ptr] = tiltZ;
      orbitSpeeds[ptr] = orbitSpeed;
      radialFreqs[ptr] = radialFreq;
      phases[ptr] = phase;
      trailIndices[ptr] = t;
      sizes[ptr] = size;
      brightnesses[ptr] = brightness;
      activeOrders[ptr] = activeOrder;
      ptr += 1;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("aAngle", new THREE.BufferAttribute(angles, 1));
  geo.setAttribute("aBaseRadius", new THREE.BufferAttribute(baseRadii, 1));
  geo.setAttribute("aExcursion", new THREE.BufferAttribute(excursions, 1));
  geo.setAttribute("aTiltX", new THREE.BufferAttribute(tiltsX, 1));
  geo.setAttribute("aTiltY", new THREE.BufferAttribute(tiltsY, 1));
  geo.setAttribute("aTiltZ", new THREE.BufferAttribute(tiltsZ, 1));
  geo.setAttribute("aOrbitSpeed", new THREE.BufferAttribute(orbitSpeeds, 1));
  geo.setAttribute("aRadialFreq", new THREE.BufferAttribute(radialFreqs, 1));
  geo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  geo.setAttribute("aTrailIndex", new THREE.BufferAttribute(trailIndices, 1));
  geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute("aBrightness", new THREE.BufferAttribute(brightnesses, 1));
  geo.setAttribute("aActiveOrder", new THREE.BufferAttribute(activeOrders, 1));
  return geo;
}

function buildEnergyFlashes(isLarge: boolean, isSoftwareGl: boolean): THREE.BufferGeometry {
  const count = isLarge ? (isSoftwareGl ? 24 : 38) : 10;

  const positions = new Float32Array(count * 3);
  const angles = new Float32Array(count);
  const baseRadii = new Float32Array(count);
  const tiltsX = new Float32Array(count);
  const tiltsY = new Float32Array(count);
  const tiltsZ = new Float32Array(count);
  const orbitSpeeds = new Float32Array(count);
  const flashFreqs = new Float32Array(count);
  const phases = new Float32Array(count);
  const sizes = new Float32Array(count);
  const activeOrders = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const h1 = deterministicHash(i, 61);
    const h2 = deterministicHash(i, 67);
    const h3 = deterministicHash(i, 71);
    const h4 = deterministicHash(i, 73);
    const h5 = deterministicHash(i, 79);

    const angle = h1 * Math.PI * 2;
    const baseRadius = 1.54 + h2 * 0.36;

    positions[i * 3] = Math.cos(angle) * baseRadius;
    positions[i * 3 + 1] = 0;
    positions[i * 3 + 2] = Math.sin(angle) * baseRadius;

    angles[i] = angle;
    baseRadii[i] = baseRadius;
    tiltsX[i] = (h3 - 0.5) * Math.PI * 1.4;
    tiltsY[i] = (h4 - 0.5) * Math.PI * 2.0;
    tiltsZ[i] = (h5 - 0.5) * Math.PI;
    orbitSpeeds[i] = (i % 2 === 0 ? 1 : -1) * (0.24 + h3 * 0.45);
    flashFreqs[i] = 0.85 + h4 * 1.45;
    phases[i] = h5 * Math.PI * 2;
    sizes[i] = (isLarge ? 2.1 : 1.4) + h2 * 1.8;
    activeOrders[i] = i / Math.max(1, count - 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("aAngle", new THREE.BufferAttribute(angles, 1));
  geo.setAttribute("aBaseRadius", new THREE.BufferAttribute(baseRadii, 1));
  geo.setAttribute("aTiltX", new THREE.BufferAttribute(tiltsX, 1));
  geo.setAttribute("aTiltY", new THREE.BufferAttribute(tiltsY, 1));
  geo.setAttribute("aTiltZ", new THREE.BufferAttribute(tiltsZ, 1));
  geo.setAttribute("aOrbitSpeed", new THREE.BufferAttribute(orbitSpeeds, 1));
  geo.setAttribute("aFlashFreq", new THREE.BufferAttribute(flashFreqs, 1));
  geo.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  geo.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute("aActiveOrder", new THREE.BufferAttribute(activeOrders, 1));
  return geo;
}

export function UltronReactor3D({
  state,
  size = "lg",
  audioLevel = 0,
  readMicTimeDomain,
  onClick,
  ariaLabel,
}: UltronReactor3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webGlFailed, setWebGlFailed] = useState(false);
  const [burstActive, setBurstActive] = useState(false);
  const stateRef = useRef<CoreState>(state);
  const levelRef = useRef<number>(audioLevel);
  const readMicRef = useRef(readMicTimeDomain);
  const burstRef = useRef<number>(0);

  useEffect(() => {
    stateRef.current = state;
    if (state === "listening" || state === "speaking" || state === "thinking") {
      burstRef.current = 1.0;
      setBurstActive(true);
      const t = setTimeout(() => setBurstActive(false), 450);
      return () => clearTimeout(t);
    }
  }, [state]);

  useEffect(() => {
    levelRef.current = audioLevel;
  }, [audioLevel]);

  useEffect(() => {
    readMicRef.current = readMicTimeDomain;
  }, [readMicTimeDomain]);

  const handleReactorClick = () => {
    burstRef.current = 1.3;
    setBurstActive(true);
    setTimeout(() => setBurstActive(false), 500);
    onClick?.();
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container || webGlFailed) return;

    const isLarge = size === "lg";
    const isSoftwareGl = detectSoftwareWebGl();
    const width = container.clientWidth || (isLarge ? 320 : 56);
    const height = container.clientHeight || (isLarge ? 320 : 56);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebGlFailed(true);
      return;
    }

    const pixelRatio = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height);
    renderer.setClearColor(0x030303, 0);

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 40);
    camera.position.set(0, 0, 6.1);

    const sphereGroup = new THREE.Group();
    scene.add(sphereGroup);

    // Exact reference red-on-black color tokens
    const colorSecondary = new THREE.Color(0x990000);
    const colorMain = new THREE.Color(0xff1010);
    const colorHighlight = new THREE.Color(0xff3535);

    // 1. Dense, orderly dotted spherical surface + inner particle lattice (pure particles, no solid sphere)
    const sphereGeo = buildOrderlyParticleSphere(isLarge, isSoftwareGl);
    const sphereMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uWaveSpeed: { value: 1.25 },
        uWaveAmp: { value: 0.032 },
        uAudioAmp: { value: 0.0 },
        uPulsePhase: { value: -1.5 },
        uPulseStrength: { value: 0.25 },
        uBurst: { value: 0.0 },
        uPointScale: { value: (isLarge ? 23.8 : 10.8) * pixelRatio },
        uColorSecondary: { value: colorSecondary.clone() },
        uColorMain: { value: colorMain.clone() },
        uColorHighlight: { value: colorHighlight.clone() },
        uOpacity: { value: 0.94 },
      },
      vertexShader: SPHERE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const spherePoints = new THREE.Points(sphereGeo, sphereMat);
    spherePoints.frustumCulled = false;
    sphereGroup.add(spherePoints);

    // 2. Irregular, flowing, wavy outer particle bands wrapping the sphere surface
    const bandsGeo = buildFlowingWavyBands(isLarge, isSoftwareGl);
    const bandsMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSpeedMul: { value: 1.0 },
        uAudioAmp: { value: 0.0 },
        uBurst: { value: 0.0 },
        uPointScale: { value: (isLarge ? 21.8 : 9.8) * pixelRatio },
        uColorSecondary: { value: colorSecondary.clone() },
        uColorMain: { value: colorMain.clone() },
        uColorHighlight: { value: colorHighlight.clone() },
        uOpacity: { value: 0.88 },
      },
      vertexShader: BANDS_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const bandsPoints = new THREE.Points(bandsGeo, bandsMat);
    bandsPoints.frustumCulled = false;
    sphereGroup.add(bandsPoints);

    // 3. Red energy particle sparks + glowing trails orbiting & surging outward/inward around the sphere
    const sparksGeo = buildEnergySparksAndTrails(isLarge, isSoftwareGl);
    const sparksMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSpeedMul: { value: 0.7 },
        uActivity: { value: 0.35 },
        uAudioAmp: { value: 0.0 },
        uSparkThreshold: { value: 0.38 },
        uBurst: { value: 0.0 },
        uPointScale: { value: (isLarge ? 22.0 : 10.0) * pixelRatio },
        uColorSecondary: { value: colorSecondary.clone() },
        uColorMain: { value: colorMain.clone() },
        uColorHighlight: { value: colorHighlight.clone() },
        uOpacity: { value: 0.95 },
      },
      vertexShader: SPARKS_VERTEX_SHADER,
      fragmentShader: SPARK_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sparksPoints = new THREE.Points(sparksGeo, sparksMat);
    sparksPoints.frustumCulled = false;
    sphereGroup.add(sparksPoints);

    // 4. Occasional tiny red energy flashes around the outer aura
    const flashesGeo = buildEnergyFlashes(isLarge, isSoftwareGl);
    const flashesMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSpeedMul: { value: 0.7 },
        uSparkThreshold: { value: 0.38 },
        uFlashIntensity: { value: 0.45 },
        uAudioAmp: { value: 0.0 },
        uBurst: { value: 0.0 },
        uPointScale: { value: (isLarge ? 23.0 : 10.5) * pixelRatio },
        uColorMain: { value: colorMain.clone() },
        uColorHighlight: { value: colorHighlight.clone() },
        uOpacity: { value: 0.95 },
      },
      vertexShader: FLASHES_VERTEX_SHADER,
      fragmentShader: FLASH_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const flashesPoints = new THREE.Points(flashesGeo, flashesMat);
    flashesPoints.frustumCulled = false;
    sphereGroup.add(flashesPoints);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let disposed = false;
    let frameId = 0;
    let lastClockMs = performance.now();
    let simTime = 0;
    let sparkTime = 0;
    let smoothSpeed = 0.7;
    let smoothWaveAmp = 0.032;
    let smoothAudio = 0.0;
    let smoothPulseStrength = 0.25;
    let smoothSparkThreshold = 0.38;
    let smoothSparkActivity = 0.32;
    let smoothSparkSpeed = 0.65;
    let smoothFlashIntensity = 0.45;
    let pulseSweep = 0;

    const afterDraw = (cb: () => void) => {
      try {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        if (typeof gl.fenceSync === "function") {
          const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          const poll = () => {
            if (disposed) return;
            const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
            if (status === gl.UNSIGNALED) {
              frameId = window.setTimeout(poll, 5);
            } else {
              if (sync) gl.deleteSync(sync);
              frameId = window.setTimeout(cb, 80);
            }
          };
          frameId = window.setTimeout(poll, 5);
          return;
        }
      } catch {
        // Fallback timer
      }
      frameId = window.setTimeout(cb, 80);
    };

    const tick = (nowMs: number = performance.now()) => {
      if (disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastClockMs) / 1000));
      lastClockMs = nowMs;

      const curState = stateRef.current;

      // Real voice reactivity (no fake random audio)
      let realAudio = 0;
      if (curState === "listening") {
        const micRead = readMicRef.current?.(_tmpSamples);
        if (micRead?.available) {
          realAudio = micRead.rms < 0.015 ? 0 : Math.min(1, (micRead.rms - 0.015) * 4.5);
        } else {
          realAudio = Math.max(0, Math.min(1, levelRef.current));
        }
      } else if (curState === "speaking") {
        const ttsRead = readActiveTtsAudio();
        if (ttsRead.available) {
          realAudio = ttsRead.level;
        } else {
          realAudio = 0.22 + 0.12 * (0.5 + 0.5 * Math.sin(simTime * 5.0));
        }
      }

      if (burstRef.current > 0) {
        burstRef.current = Math.max(0, burstRef.current - dt * 2.1);
      }
      const bVal = burstRef.current;

      const targetSpeed =
        curState === "thinking"
          ? 2.15
          : curState === "speaking"
          ? 1.55 + realAudio * 0.85
          : curState === "listening"
          ? 1.15 + realAudio * 1.1
          : curState === "error"
          ? 0.45
          : 0.72;

      const targetWaveAmp =
        curState === "thinking"
          ? 0.058
          : curState === "speaking"
          ? 0.036 + realAudio * 0.048
          : curState === "listening"
          ? 0.028 + realAudio * 0.068
          : 0.028;

      const targetPulseStrength =
        curState === "thinking"
          ? 0.78
          : curState === "speaking"
          ? 0.5 + realAudio * 0.6
          : curState === "listening"
          ? 0.35 + realAudio * 0.7
          : 0.24;

      smoothSpeed = THREE.MathUtils.damp(smoothSpeed, targetSpeed, 6, dt);
      smoothWaveAmp = THREE.MathUtils.damp(smoothWaveAmp, targetWaveAmp, 7, dt);
      smoothAudio = THREE.MathUtils.damp(smoothAudio, realAudio, 12, dt);
      smoothPulseStrength = THREE.MathUtils.damp(smoothPulseStrength, targetPulseStrength, 6, dt);

      const targetSparkThreshold =
        curState === "thinking"
          ? 0.96
          : curState === "listening"
          ? 0.76 + realAudio * 0.24
          : curState === "speaking"
          ? 0.74 + realAudio * 0.26
          : curState === "error"
          ? 0.25
          : 0.38;

      const targetSparkActivity =
        curState === "thinking"
          ? 0.95
          : curState === "speaking"
          ? 0.62 + realAudio * 0.75
          : curState === "listening"
          ? 0.64 + realAudio * 0.62
          : curState === "error"
          ? 0.22
          : 0.32;

      const targetSparkSpeed =
        curState === "thinking"
          ? 1.85
          : curState === "speaking"
          ? 1.2 + realAudio * 0.85
          : curState === "listening"
          ? 1.1 + realAudio * 0.8
          : curState === "error"
          ? 0.45
          : 0.65;

      const targetFlashIntensity =
        curState === "thinking"
          ? 1.05
          : curState === "speaking"
          ? 0.7 + realAudio * 0.65
          : curState === "listening"
          ? 0.75 + realAudio * 0.45
          : curState === "error"
          ? 0.3
          : 0.45;

      smoothSparkThreshold = THREE.MathUtils.damp(smoothSparkThreshold, targetSparkThreshold, 5, dt);
      smoothSparkActivity = THREE.MathUtils.damp(smoothSparkActivity, targetSparkActivity, 6, dt);
      smoothSparkSpeed = THREE.MathUtils.damp(smoothSparkSpeed, targetSparkSpeed, 6, dt);
      smoothFlashIntensity = THREE.MathUtils.damp(smoothFlashIntensity, targetFlashIntensity, 6, dt);

      simTime += dt * smoothSpeed;
      sparkTime += dt;
      pulseSweep = (pulseSweep + dt * (curState === "thinking" ? 0.85 : 0.4)) % 1;
      const pulseY = -1.4 + pulseSweep * 2.8;

      const stateOpacity = curState === "error" ? 0.62 : 0.94;
      sphereMat.uniforms.uOpacity.value = stateOpacity;
      bandsMat.uniforms.uOpacity.value = curState === "error" ? 0.55 : 0.88;
      sparksMat.uniforms.uOpacity.value = curState === "error" ? 0.5 : 0.95;
      flashesMat.uniforms.uOpacity.value = curState === "error" ? 0.45 : 0.95;

      sphereMat.uniforms.uTime.value = simTime;
      sphereMat.uniforms.uWaveSpeed.value = 1.3;
      sphereMat.uniforms.uWaveAmp.value = smoothWaveAmp;
      sphereMat.uniforms.uAudioAmp.value = smoothAudio;
      sphereMat.uniforms.uPulsePhase.value = pulseY;
      sphereMat.uniforms.uPulseStrength.value = smoothPulseStrength;
      sphereMat.uniforms.uBurst.value = bVal;

      bandsMat.uniforms.uTime.value = simTime;
      bandsMat.uniforms.uSpeedMul.value = 1.0 + smoothAudio * 0.5;
      bandsMat.uniforms.uAudioAmp.value = smoothAudio;
      bandsMat.uniforms.uBurst.value = bVal;

      sparksMat.uniforms.uTime.value = sparkTime;
      sparksMat.uniforms.uSpeedMul.value = smoothSparkSpeed;
      sparksMat.uniforms.uActivity.value = smoothSparkActivity;
      sparksMat.uniforms.uAudioAmp.value = smoothAudio;
      sparksMat.uniforms.uSparkThreshold.value = smoothSparkThreshold;
      sparksMat.uniforms.uBurst.value = bVal;

      flashesMat.uniforms.uTime.value = sparkTime;
      flashesMat.uniforms.uSpeedMul.value = smoothSparkSpeed;
      flashesMat.uniforms.uSparkThreshold.value = smoothSparkThreshold;
      flashesMat.uniforms.uFlashIntensity.value = smoothFlashIntensity;
      flashesMat.uniforms.uAudioAmp.value = smoothAudio;
      flashesMat.uniforms.uBurst.value = bVal;

      // Smooth continuous 3D rotation
      sphereGroup.rotation.y += dt * (0.16 * smoothSpeed + bVal * 0.45);
      sphereGroup.rotation.x = Math.sin(simTime * 0.22) * 0.18;
      sphereGroup.rotation.z = Math.cos(simTime * 0.18) * 0.08;

      const breath = 1.0 + smoothAudio * 0.065 + bVal * 0.06;
      sphereGroup.scale.setScalar(breath);

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(() => tick(performance.now()));
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    if (isSoftwareGl) {
      tick(performance.now());
    } else {
      frameId = requestAnimationFrame(tick);
    }

    const handleResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || width;
      const h = container.clientHeight || height;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };

    window.addEventListener("resize", handleResize);
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(handleResize);
      resizeObserver.observe(container);
    }

    return () => {
      disposed = true;
      window.removeEventListener("resize", handleResize);
      resizeObserver?.disconnect();
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      try {
        sphereGeo.dispose();
        sphereMat.dispose();
        bandsGeo.dispose();
        bandsMat.dispose();
        sparksGeo.dispose();
        sparksMat.dispose();
        flashesGeo.dispose();
        flashesMat.dispose();
        renderer.dispose();
        if (container.contains(renderer.domElement)) {
          container.removeChild(renderer.domElement);
        }
      } catch {
        // cleanup safety
      }
    };
  }, [size, webGlFailed]);

  const dimClass =
    size === "lg"
      ? "w-[260px] h-[260px] sm:w-[320px] sm:h-[320px] lg:w-[360px] lg:h-[360px] xl:w-[410px] xl:h-[410px]"
      : "w-12 h-12";

  if (webGlFailed) {
    return (
      <div className="flex flex-col items-center">
        <button
          type="button"
          onClick={handleReactorClick}
          aria-label={ariaLabel || "Реактор MRX (CSS Fallback)"}
          className={`relative rounded-full bg-[#030303] border border-[#FF1010]/40 shadow-[0_0_40px_rgba(255,16,16,0.4)] flex items-center justify-center transition-transform cursor-pointer ${dimClass}`}
        >
          <div className="w-4/5 h-4/5 rounded-full border border-dashed border-[#FF3535]/70 animate-spin" />
          <div className="absolute w-1/2 h-1/2 rounded-full border border-dotted border-[#990000]" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center">
      <div
        ref={containerRef}
        onClick={handleReactorClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleReactorClick();
          }
        }}
        role="button"
        tabIndex={0}
        aria-label={ariaLabel || "Holographic Crimson Particle Sphere"}
        className={`relative rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF1010]/70 transition-transform duration-200 bg-[radial-gradient(circle_at_center,rgba(153,0,0,0.14)_0%,#030303_56%,transparent_76%)] ${
          burstActive ? "scale-105" : ""
        } ${onClick ? "cursor-pointer hover:scale-[1.02] active:scale-[0.98]" : "cursor-default"} ${dimClass}`}
      />
    </div>
  );
}
