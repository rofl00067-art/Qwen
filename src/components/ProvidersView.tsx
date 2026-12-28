import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  XCircle,
} from "lucide-react";
import type { ProviderId, ProviderStatusInfo, ProviderTestResult } from "../types";

interface ProvidersViewProps {
  providers: ProviderStatusInfo[];
  loadingStatus: boolean;
  onRefreshStatus: () => void;
  providerOrder: ProviderId[];
  onOrderChange: (order: ProviderId[]) => void;
  selectedModels: Partial<Record<ProviderId, string>>;
  onModelChange: (provider: ProviderId, modelId: string) => void;
  autoFallback: boolean;
  onAutoFallbackChange: (val: boolean) => void;
}

export function ProvidersView({
  providers,
  loadingStatus,
  onRefreshStatus,
  providerOrder,
  onOrderChange,
  selectedModels,
  onModelChange,
  autoFallback,
  onAutoFallbackChange,
}: ProvidersViewProps) {
  const [testing, setTesting] = useState<ProviderId | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<ProviderId, ProviderTestResult>>>({});

  const moveProvider = (id: ProviderId, dir: -1 | 1) => {
    const idx = providerOrder.indexOf(id);
    if (idx < 0) return;
    const target = idx + dir;
    if (target < 0 || target >= providerOrder.length) return;
    const next = [...providerOrder];
    const tmp = next[idx];
    next[idx] = next[target];
    next[target] = tmp;
    onOrderChange(next);
  };

  const handleTestProvider = async (provider: ProviderId) => {
    setTesting(provider);
    try {
      const resp = await fetch("/api/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          model: selectedModels[provider] || "",
        }),
      });
      const result = (await resp.json()) as ProviderTestResult;
      setTestResults((prev) => ({ ...prev, [provider]: result }));
    } catch {
      setTestResults((prev) => ({
        ...prev,
        [provider]: {
          ok: false,
          provider,
          latencyMs: 0,
          message: "Сетевая ошибка при проверке канала.",
        },
      }));
    } finally {
      setTesting(null);
    }
  };

  const orderedProviders = providerOrder
    .map((id) => providers.find((p) => p.id === id))
    .filter((x): x is ProviderStatusInfo => Boolean(x));

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Провайдеры и бесплатные модели
            </h1>
            <p className="text-sm text-zinc-400 mt-1 max-w-2xl">
              Все запросы проходят через серверный прокси. Ключи хранятся исключительно в защищённых переменных окружения (Settings → Secrets) и никогда не передаются в браузер.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshStatus}
            disabled={loadingStatus}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loadingStatus ? "animate-spin" : ""}`} />
            <span>Обновить статус</span>
          </button>
        </div>

        {/* Failover policy */}
        <div className="rounded-xl border border-white/10 bg-[#0e0e13] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-white">Автоматический резервный переход</div>
            <div className="text-xs text-zinc-400 mt-0.5">
              При ошибке HTTP 429, 402, таймауте или отсутствии ключа MRX автоматически переключается на следующий провайдер в очереди.
            </div>
          </div>
          <label className="flex items-center gap-2.5 cursor-pointer shrink-0">
            <span className="text-xs text-zinc-300">{autoFallback ? "Включён" : "Выключен"}</span>
            <input
              type="checkbox"
              checked={autoFallback}
              onChange={(e) => onAutoFallbackChange(e.target.checked)}
              className="w-4 h-4 accent-rose-600"
            />
          </label>
        </div>

        {/* Provider cards in priority order */}
        <div className="space-y-4">
          {orderedProviders.map((prov, index) => {
            const result = testResults[prov.id];
            const selectedModel = selectedModels[prov.id] || prov.defaultModel;

            return (
              <div
                key={prov.id}
                className="rounded-xl border border-white/10 bg-[#0e0e13] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs text-zinc-400">
                      <span className="font-mono tabular-nums text-rose-400">
                        Приоритет {index + 1}
                      </span>
                      <span>·</span>
                      <span className="font-mono">{prov.envKey}</span>
                      <span>·</span>
                      <span
                        className={
                          prov.configured ? "text-emerald-400 font-medium" : "text-zinc-500"
                        }
                      >
                        {prov.configured ? "Подключён на сервере" : "Ключ не задан"}
                      </span>
                    </div>
                    <h2 className="font-display text-lg font-semibold text-white">{prov.name}</h2>
                    <p className="text-xs text-zinc-400">{prov.rateLimitSummary}</p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => moveProvider(prov.id, -1)}
                      disabled={index === 0}
                      aria-label="Повысить приоритет"
                      className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center bg-white/6 hover:bg-white/12 text-zinc-300 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveProvider(prov.id, 1)}
                      disabled={index === orderedProviders.length - 1}
                      aria-label="Понизить приоритет"
                      className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center bg-white/6 hover:bg-white/12 text-zinc-300 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTestProvider(prov.id)}
                      disabled={testing === prov.id}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {testing === prov.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Проверить API</span>
                    </button>
                  </div>
                </div>

                <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end">
                  <div>
                    <label
                      htmlFor={`model-${prov.id}`}
                      className="block text-xs text-zinc-400 mb-1.5"
                    >
                      Бесплатная модель
                    </label>
                    <select
                      id={`model-${prov.id}`}
                      value={selectedModel}
                      onChange={(e) => onModelChange(prov.id, e.target.value)}
                      className="w-full bg-[#08080b] border border-white/12 rounded-lg px-3 py-2 text-sm text-zinc-100 focus:outline-none focus:border-rose-500"
                    >
                      {prov.models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label} {m.supportsVision ? "— фото/текст" : "— текст"}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-3 text-xs">
                    <a
                      href={prov.docsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1 text-zinc-400 hover:text-white transition-colors whitespace-nowrap py-2"
                    >
                      <span>Документация</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <a
                      href={prov.keysUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1 text-rose-400 hover:text-rose-300 transition-colors whitespace-nowrap py-2"
                    >
                      <span>Получить ключ</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>

                {!prov.configured && (
                  <div className="text-xs text-zinc-400 bg-white/[0.03] border border-white/8 rounded-lg px-3 py-2">
                    Чтобы подключить {prov.name}, получите бесплатный ключ на официальном сайте и добавьте переменную <span className="font-mono text-zinc-200">{prov.envKey}</span> в <strong className="text-zinc-200">Settings → Secrets</strong>. Приложение не запрашивает платные подписки и не сохраняет ключи в браузере.
                  </div>
                )}

                {result && (
                  <div
                    className={`rounded-lg px-3.5 py-2.5 text-xs border flex items-start gap-2.5 ${
                      result.ok
                        ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-200"
                        : "border-rose-500/30 bg-rose-500/10 text-rose-200"
                    }`}
                  >
                    {result.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                    ) : (
                      <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                    )}
                    <div className="space-y-0.5">
                      <div>
                        {result.message}
                        {result.latencyMs > 0 && (
                          <span className="font-mono tabular-nums ml-2 opacity-80">
                            {result.latencyMs} мс
                          </span>
                        )}
                      </div>
                      {result.sample && (
                        <div className="text-zinc-300 opacity-90">Ответ: «{result.sample}»</div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
