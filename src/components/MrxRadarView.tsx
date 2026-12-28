import { useCallback, useEffect, useRef, useState } from "react";
import {
  Compass,
  HardDrive,
  RefreshCw,
  Router,
  ShieldCheck,
  Smartphone,
  Wifi,
  X,
} from "lucide-react";
import type { CoreState } from "../types";
import {
  getNativeNetworkSnapshotViaBridge,
  hasNativeRadarBridge,
  startNativeRadarScanViaBridge,
  stopNativeRadarScanViaBridge,
} from "../utils/androidBridge";
import type { BridgeRadarDevice } from "../utils/androidBridge";
import { ReactorCore } from "./ReactorCore";

export interface NetworkDevice {
  id: string;
  name: string;
  ip: string;
  serviceType: string;
  status: "online" | "responding" | "scanned";
  rssi?: string;
  angle: number; // degrees on radar circle (0 - 360)
  distance: number; // 0.2 to 0.9 of radius
  isDemo?: boolean;
}

export interface MrxRadarViewProps {
  open: boolean;
  onClose: () => void;
  coreState: CoreState;
  scanning?: boolean;
  onScanningChange?: (scanning: boolean) => void;
  onStatusNotice?: (msg: string) => void;
  isAndroidBridgeActive?: boolean;
}

const DEMO_INITIAL_DEVICES: NetworkDevice[] = [
  {
    id: "dev-gateway",
    name: "Ultron Gateway Router",
    ip: "192.168.1.1",
    serviceType: "Gateway (HTTP / mDNS)",
    status: "online",
    rssi: "-34 dBm",
    angle: 45,
    distance: 0.35,
    isDemo: true,
  },
  {
    id: "dev-nas",
    name: "Ultron Vault NAS",
    ip: "192.168.1.15",
    serviceType: "UPnP / SMB / DLNA",
    status: "responding",
    rssi: "-52 dBm",
    angle: 120,
    distance: 0.6,
    isDemo: true,
  },
  {
    id: "dev-tv",
    name: "Command Center Display",
    ip: "192.168.1.42",
    serviceType: "mDNS / Google Cast",
    status: "online",
    rssi: "-48 dBm",
    angle: 210,
    distance: 0.75,
    isDemo: true,
  },
  {
    id: "dev-iot",
    name: "Tactical Sensor Node #7",
    ip: "192.168.1.108",
    serviceType: "MQTT / IoT Broker",
    status: "scanned",
    rssi: "-65 dBm",
    angle: 300,
    distance: 0.85,
    isDemo: true,
  },
];

const DEMO_EXTRA_DEVICES: NetworkDevice[] = [
  {
    id: "dev-mobile",
    name: "Android Tactical Terminal",
    ip: "192.168.1.88",
    serviceType: "Android NSD / mDNS",
    status: "online",
    rssi: "-41 dBm",
    angle: 175,
    distance: 0.5,
    isDemo: true,
  },
  {
    id: "dev-printer",
    name: "Tactical Matrix Printer",
    ip: "192.168.1.200",
    serviceType: "IPP / Bonjour",
    status: "scanned",
    rssi: "-72 dBm",
    angle: 330,
    distance: 0.88,
    isDemo: true,
  },
];

function mapNativeDevice(dev: BridgeRadarDevice, index: number): NetworkDevice {
  let hash = 0;
  const key = `${dev.id}:${dev.ip}`;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  const angle = (hash + index * 53) % 360;
  const distance = 0.3 + ((hash % 55) / 100);
  return {
    id: dev.id,
    name: dev.name,
    ip: dev.ip,
    serviceType: dev.serviceType,
    status: dev.status,
    rssi: dev.rssi,
    angle,
    distance: Math.min(0.88, Math.max(0.25, distance)),
    isDemo: false,
  };
}

export function MrxRadarView({
  open,
  onClose,
  coreState,
  scanning: controlledScanning,
  onScanningChange,
  onStatusNotice,
  isAndroidBridgeActive,
}: MrxRadarViewProps) {
  const [uncontrolledScanning, setUncontrolledScanning] = useState<boolean>(true);
  const scanning = controlledScanning ?? uncontrolledScanning;

  const setScanning = useCallback(
    (next: boolean) => {
      if (controlledScanning === undefined) {
        setUncontrolledScanning(next);
      }
      onScanningChange?.(next);
    },
    [controlledScanning, onScanningChange]
  );

  const nativeRadarAvailable = Boolean(isAndroidBridgeActive && hasNativeRadarBridge());
  const isDemoMode = !nativeRadarAvailable;

  const [devices, setDevices] = useState<NetworkDevice[]>(() =>
    nativeRadarAvailable ? [] : DEMO_INITIAL_DEVICES
  );
  const [sweepAngle, setSweepAngle] = useState<number>(0);
  const [selectedDevice, setSelectedDevice] = useState<NetworkDevice | null>(null);
  const [networkInfo, setNetworkInfo] = useState(() =>
    nativeRadarAvailable
      ? {
          ssid: "Detecting Wi-Fi...",
          localIp: "—",
          gateway: "—",
          subnet: "—",
          protocol: "Android NSD / Wi-Fi",
        }
      : {
          ssid: "Ultron_Secure_5G (DEMO)",
          localIp: "192.168.1.145",
          gateway: "192.168.1.1",
          subnet: "255.255.255.0",
          protocol: "DEMO Simulation (Browser Sandbox)",
        }
  );

  const animRef = useRef<number | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const nativeScanActiveRef = useRef<boolean>(false);

  // Rotating beam animation
  useEffect(() => {
    if (!open || !scanning) {
      if (animRef.current !== null) {
        cancelAnimationFrame(animRef.current);
        animRef.current = null;
      }
      return;
    }
    let lastTime = performance.now();
    const animate = (time: number) => {
      const dt = time - lastTime;
      lastTime = time;
      setSweepAngle((prev) => (prev + dt * 0.08) % 360);
      animRef.current = requestAnimationFrame(animate);
    };
    animRef.current = requestAnimationFrame(animate);
    return () => {
      if (animRef.current !== null) {
        cancelAnimationFrame(animRef.current);
        animRef.current = null;
      }
    };
  }, [open, scanning]);

  // Single scan poll / refresh (real Android NSD bridge vs clearly marked DEMO browser simulation)
  const runScanCycle = useCallback(() => {
    if (nativeRadarAvailable) {
      const snapshot = getNativeNetworkSnapshotViaBridge();
      if (snapshot) {
        setNetworkInfo({
          ssid: snapshot.ssid || "Android Wi-Fi",
          localIp: snapshot.localIp || "—",
          gateway: snapshot.gateway || "—",
          subnet: snapshot.subnet || "—",
          protocol: snapshot.protocol || "Android NSD / Wi-Fi",
        });
        if (Array.isArray(snapshot.devices)) {
          setDevices(snapshot.devices.map((d, idx) => mapNativeDevice(d, idx)));
        }
      }
      onStatusNotice?.("MRX Radar: обновление данных Android NSD / Wi-Fi.");
      return;
    }

    onStatusNotice?.(
      "MRX Radar (DEMO): браузер не имеет доступа к локальному Wi-Fi/NSD; показана демонстрационная симуляция."
    );
    setDevices((prev) => {
      const existingIds = new Set(prev.map((d) => d.id));
      const added = DEMO_EXTRA_DEVICES.filter((d) => !existingIds.has(d.id));
      if (added.length > 0) {
        return [...prev, ...added];
      }
      return prev;
    });
  }, [nativeRadarAvailable, onStatusNotice]);

  // Manage single scan session lifecycle (guards against duplicate intervals & duplicate native scans)
  useEffect(() => {
    if (!open || !scanning) {
      if (scanTimerRef.current !== null) {
        window.clearInterval(scanTimerRef.current);
        scanTimerRef.current = null;
      }
      if (nativeScanActiveRef.current) {
        nativeScanActiveRef.current = false;
        stopNativeRadarScanViaBridge();
      }
      return;
    }

    if (nativeRadarAvailable && !nativeScanActiveRef.current) {
      const res = startNativeRadarScanViaBridge();
      if (res.started) {
        nativeScanActiveRef.current = true;
      }
    }

    runScanCycle();

    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
    }
    scanTimerRef.current = window.setInterval(() => {
      runScanCycle();
    }, nativeRadarAvailable ? 3000 : 6000);

    return () => {
      if (scanTimerRef.current !== null) {
        window.clearInterval(scanTimerRef.current);
        scanTimerRef.current = null;
      }
      if (nativeScanActiveRef.current) {
        nativeScanActiveRef.current = false;
        stopNativeRadarScanViaBridge();
      }
    };
  }, [nativeRadarAvailable, open, runScanCycle, scanning]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-[#050507]/98 backdrop-blur-2xl flex flex-col justify-between p-3.5 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-label="MRX ULTRA X — MRX RADAR"
    >
      {/* Top HUD Bar */}
      <div className="w-full max-w-6xl mx-auto flex items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          <Compass
            className={`w-5 h-5 text-rose-500 shrink-0 ${scanning ? "animate-spin" : ""}`}
            style={{ animationDuration: "12s" }}
          />
          <span className="font-display text-sm sm:text-base font-bold tracking-wider text-white">
            MRX <span className="text-rose-500">RADAR</span>
          </span>

          <span
            data-testid="radar-status-badge"
            className={`inline-flex items-center gap-1.5 font-mono text-[10px] tracking-widest px-2.5 py-0.5 rounded border ${
              scanning
                ? "border-rose-500/60 bg-rose-500/20 text-rose-200"
                : "border-zinc-500/40 bg-zinc-800/40 text-zinc-400"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                scanning ? "bg-rose-400 animate-ping" : "bg-zinc-500"
              }`}
            />
            {scanning ? "SCANNING ACTIVE" : "SCANNING STOPPED"}
          </span>

          {isDemoMode ? (
            <span
              data-testid="radar-demo-badge"
              className="inline-flex items-center gap-1 font-mono text-[10px] tracking-widest px-2 py-0.5 rounded border border-amber-500/60 bg-amber-500/15 text-amber-300"
            >
              DEMO · BROWSER SIMULATION
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-mono text-[10px] tracking-widest px-2 py-0.5 rounded border border-emerald-500/50 bg-emerald-500/15 text-emerald-300">
              ANDROID NSD / WI-FI
            </span>
          )}

          <span className="hidden sm:inline font-mono text-[10px] tracking-wider text-zinc-400">
            DEVICES FOUND: {devices.length}
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="CLOSE RADAR"
          className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/12 hover:bg-rose-500/24 text-[11px] font-semibold tracking-wider text-rose-100 transition-colors cursor-pointer whitespace-nowrap"
        >
          <X className="w-4 h-4" />
          <span>CLOSE RADAR</span>
        </button>
      </div>

      {/* Main Grid: Radar Screen (Left) + Network & Device Panel (Right) */}
      <div className="w-full max-w-6xl mx-auto flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 py-4 min-h-0">
        {/* Radar Circular Display */}
        <div className="lg:col-span-7 relative rounded-2xl overflow-hidden border border-rose-500/35 bg-[#08080c] min-h-[340px] sm:min-h-[440px] flex flex-col items-center justify-center p-4">
          {/* Holographic grid lines */}
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(225,29,72,0.12)_0%,transparent_70%)] pointer-events-none" />
          <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:24px_24px] pointer-events-none" />

          {/* Circular Radar Container */}
          <div className="relative w-64 h-64 sm:w-80 sm:h-80 rounded-full border-2 border-rose-500/40 bg-[#040406]/90 flex items-center justify-center shadow-[0_0_40px_rgba(225,29,72,0.2)]">
            {/* Concentric distance circles */}
            <div className="absolute w-3/4 h-3/4 rounded-full border border-rose-500/20" />
            <div className="absolute w-1/2 h-1/2 rounded-full border border-rose-500/20" />
            <div className="absolute w-1/4 h-1/4 rounded-full border border-rose-500/25" />

            {/* Crosshairs */}
            <div className="absolute inset-x-0 h-[1px] bg-rose-500/20" />
            <div className="absolute inset-y-0 w-[1px] bg-rose-500/20" />

            {/* Rotating Scanner Beam */}
            {scanning && (
              <div
                className="absolute inset-0 rounded-full pointer-events-none origin-center"
                style={{
                  transform: `rotate(${sweepAngle}deg)`,
                  background:
                    "conic-gradient(from 0deg at 50% 50%, rgba(225, 29, 72, 0.35) 0deg, rgba(225, 29, 72, 0) 60deg, transparent 360deg)",
                }}
              />
            )}

            {/* Center Node (Local Phone / Gateway) */}
            <div className="absolute w-4 h-4 rounded-full bg-rose-500 shadow-[0_0_12px_rgba(225,29,72,0.9)] z-20 flex items-center justify-center">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
            </div>

            {/* Device Blips on Radar */}
            {devices.map((dev) => {
              const rad = (dev.angle * Math.PI) / 180;
              const radiusPx = dev.distance * 120;
              const x = Math.cos(rad) * radiusPx;
              const y = Math.sin(rad) * radiusPx;
              const isSelected = selectedDevice?.id === dev.id;

              return (
                <button
                  key={dev.id}
                  type="button"
                  onClick={() => setSelectedDevice(dev)}
                  className={`absolute z-30 w-5 h-5 -ml-2.5 -mt-2.5 rounded-full flex items-center justify-center transition-transform hover:scale-125 cursor-pointer ${
                    isSelected
                      ? "ring-2 ring-white bg-rose-500 shadow-[0_0_15px_rgba(225,29,72,1)]"
                      : dev.status === "online"
                      ? "bg-rose-600/90 shadow-[0_0_8px_rgba(225,29,72,0.7)]"
                      : "bg-amber-600/80 shadow-[0_0_6px_rgba(245,158,11,0.6)]"
                  }`}
                  style={{
                    transform: `translate(${x}px, ${y}px)`,
                  }}
                  title={`${dev.name} (${dev.ip})${dev.isDemo ? " [DEMO]" : ""}`}
                >
                  <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                </button>
              );
            })}
          </div>

          {/* Radar bottom caption */}
          <div className="mt-4 flex items-center justify-between w-full max-w-sm px-2 text-[11px] font-mono text-zinc-400">
            <span>{isDemoMode ? "DEMO SWEEP: SIMULATED LAN" : "RADAR FREQUENCY: 2.4 / 5 GHz"}</span>
            <span className="text-rose-400">SWEEP: {Math.round(sweepAngle)}°</span>
          </div>
        </div>

        {/* Right Panel: Network Details & Discovered Devices */}
        <div className="lg:col-span-5 flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0b0b10]/95 p-4">
          <div className="flex items-center justify-between pb-3 border-b border-white/8">
            <div className="flex items-center gap-2.5">
              <ReactorCore state={scanning ? "listening" : coreState} size="sm" />
              <div>
                <div className="font-display text-xs font-bold tracking-wider text-white">
                  LOCAL NETWORK INTELLIGENCE
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5" data-testid="radar-scan-state-text">
                  {scanning
                    ? nativeRadarAvailable
                      ? "Сканирование активно · Android NSD / Wi-Fi"
                      : "Сканирование активно · DEMO-режим (браузер)"
                    : nativeRadarAvailable
                    ? "Сканирование остановлено · Android NSD / Wi-Fi"
                    : "Сканирование остановлено · DEMO-режим (браузер)"}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={runScanCycle}
              className="p-2 rounded-lg bg-white/6 hover:bg-white/12 text-zinc-300 hover:text-white transition-colors cursor-pointer"
              title="Обновить список"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          {/* Wi-Fi Connection Card */}
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/8 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-200 min-w-0">
                <Wifi className="w-4 h-4 text-rose-400 shrink-0" />
                <span className="truncate">SSID: {networkInfo.ssid}</span>
              </div>
              <span
                className={`font-mono text-[10px] px-2 py-0.5 rounded border shrink-0 ${
                  isDemoMode
                    ? "text-amber-300 bg-amber-500/15 border-amber-500/40"
                    : "text-rose-300 bg-rose-500/20 border-rose-500/30"
                }`}
              >
                {isDemoMode ? "DEMO" : "NATIVE"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-zinc-300 pt-1 border-t border-rose-500/20">
              <div>IP: <span className="text-white">{networkInfo.localIp}</span></div>
              <div>Gateway: <span className="text-white">{networkInfo.gateway}</span></div>
              <div>Subnet: <span className="text-white">{networkInfo.subnet}</span></div>
              <div className="truncate">Proto: <span className="text-rose-300">{isDemoMode ? "DEMO" : networkInfo.protocol}</span></div>
            </div>
          </div>

          {/* Discovered Devices List */}
          <div className="flex-1 min-h-[160px] max-h-[220px] overflow-y-auto space-y-2 pr-1">
            <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 px-1">
              <span>
                {isDemoMode ? "DEMO УСТРОЙСТВА" : "ОБНАРУЖЕННЫЕ УСТРОЙСТВА"} ({devices.length})
              </span>
              <span>СТАТУС</span>
            </div>

            {devices.length === 0 && !isDemoMode && (
              <div className="rounded-xl border border-white/10 bg-[#101017] p-4 text-center text-xs text-zinc-400">
                {scanning
                  ? "Выполняется поиск локальных устройств через Android NSD..."
                  : "Нажмите START SCAN для запуска локального сканирования."}
              </div>
            )}

            {devices.map((dev) => {
              const isSelected = selectedDevice?.id === dev.id;
              return (
                <button
                  key={dev.id}
                  type="button"
                  onClick={() => setSelectedDevice(dev)}
                  className={`w-full text-left rounded-xl p-2.5 border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                    isSelected
                      ? "border-rose-500 bg-rose-500/15 text-white shadow-[0_0_12px_rgba(225,29,72,0.25)]"
                      : "border-white/10 bg-[#101017] hover:border-rose-500/40 text-zinc-200"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {dev.id.includes("gateway") ? (
                      <Router className="w-4 h-4 text-rose-400 shrink-0" />
                    ) : dev.id.includes("nas") || dev.id.includes("printer") ? (
                      <HardDrive className="w-4 h-4 text-amber-400 shrink-0" />
                    ) : (
                      <Smartphone className="w-4 h-4 text-rose-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-semibold truncate">
                        <span className="truncate">{dev.name}</span>
                        {dev.isDemo && (
                          <span className="font-mono text-[9px] px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35 shrink-0">
                            DEMO
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[10px] text-zinc-400 truncate">
                        {dev.ip} · {dev.serviceType}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`inline-block font-mono text-[9px] px-2 py-0.5 rounded border ${
                        dev.status === "online"
                          ? "border-rose-500/40 bg-rose-500/20 text-rose-200"
                          : "border-amber-500/40 bg-amber-500/20 text-amber-200"
                      }`}
                    >
                      {dev.status.toUpperCase()}
                    </span>
                    {dev.rssi && <div className="font-mono text-[9px] text-zinc-400 mt-0.5">{dev.rssi}</div>}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Device Details / Info Box */}
          {selectedDevice && (
            <div className="rounded-xl border border-rose-500/40 bg-[#12121c] p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-bold text-white truncate">{selectedDevice.name}</span>
                  {selectedDevice.isDemo && (
                    <span className="font-mono text-[9px] px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35 shrink-0">
                      DEMO
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDevice(null)}
                  className="text-zinc-400 hover:text-white text-[10px]"
                >
                  ✕
                </button>
              </div>
              <div className="text-[11px] text-zinc-300 grid grid-cols-2 gap-1 font-mono">
                <div>IP: <span className="text-rose-300">{selectedDevice.ip}</span></div>
                <div>Signal: <span className="text-rose-300">{selectedDevice.rssi ?? "N/A"}</span></div>
                <div className="col-span-2">Service: <span className="text-zinc-200">{selectedDevice.serviceType}</span></div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Control Bar */}
      <div className="w-full max-w-6xl mx-auto pt-3 border-t border-white/10 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <ShieldCheck className="w-4 h-4 text-rose-500 shrink-0" />
          <span>
            {isDemoMode
              ? "DEMO-симуляция в веб-браузере (реальное обнаружение работает через MrxAndroidBridge на Android)."
              : "Безопасный режим локальной сети (без внешнего сканирования и уязвимостей)."}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setScanning(!scanning)}
            className={`px-5 py-2.5 rounded-xl text-xs font-bold tracking-wider text-white transition-all cursor-pointer ${
              scanning
                ? "bg-amber-600 hover:bg-amber-500 shadow-[0_0_16px_rgba(245,158,11,0.4)]"
                : "bg-rose-600 hover:bg-rose-500 shadow-[0_0_16px_rgba(225,29,72,0.4)]"
            }`}
          >
            {scanning ? "STOP SCAN" : "START SCAN"}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-white/12 bg-white/6 hover:bg-white/12 text-xs font-semibold tracking-wider text-zinc-200 transition-colors cursor-pointer"
          >
            CLOSE
          </button>
        </div>
      </div>
    </div>
  );
}
