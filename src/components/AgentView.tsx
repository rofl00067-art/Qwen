import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  Loader2,
  Play,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import type { AgentPlan, AgentStep, CodeCheckResult, ProviderId } from "../types";
import { downloadTextFile } from "../utils/storage";
import { MessageContent } from "./MessageContent";

interface AgentViewProps {
  plans: AgentPlan[];
  onPlansChange: (plans: AgentPlan[]) => void;
  providerOrder: ProviderId[];
  selectedModels: Partial<Record<ProviderId, string>>;
  autoFallback: boolean;
}

const ACTION_LABEL: Record<string, string> = {
  analyze: "Анализ",
  generate_file: "Создание файла",
  verify_code: "Проверка кода",
  report: "Отчёт",
  dangerous_action: "Опасное действие",
};

export function AgentView({
  plans,
  onPlansChange,
  providerOrder,
  selectedModels,
  autoFallback,
}: AgentViewProps) {
  const [goalInput, setGoalInput] = useState("");
  const [planning, setPlanning] = useState(false);
  const [error, setError] = useState("");
  const [activePlanId, setActivePlanId] = useState<string>(plans[0]?.id ?? "");
  const [confirmStep, setConfirmStep] = useState<AgentStep | null>(null);
  const [runningStepId, setRunningStepId] = useState<string | null>(null);
  const [checkingFile, setCheckingFile] = useState<string | null>(null);

  const activePlan = plans.find((p) => p.id === activePlanId) ?? plans[0] ?? null;

  const updatePlan = (planId: string, updater: (p: AgentPlan) => AgentPlan) => {
    const next = plans.map((p) => (p.id === planId ? updater(p) : p));
    onPlansChange(next);
  };

  const handleCreatePlan = async () => {
    const goal = goalInput.trim();
    if (!goal || planning) return;
    setPlanning(true);
    setError("");

    try {
      const resp = await fetch("/api/agent/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal,
          preferredProvider: providerOrder[0],
          fallbackOrder: providerOrder,
          selectedModels,
          autoFallback,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Ошибка создания плана.");
      }

      const newPlan: AgentPlan = {
        id: `plan-${Date.now()}`,
        goal,
        title: data.title || "План выполнения",
        summary: data.summary || "",
        steps: Array.isArray(data.steps) ? data.steps : [],
        createdAt: Date.now(),
        provider: data.provider,
        modelUsed: data.modelUsed,
        fallbackLog: data.fallbackLog,
      };
      onPlansChange([newPlan, ...plans]);
      setActivePlanId(newPlan.id);
      setGoalInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось построить план.");
    } finally {
      setPlanning(false);
    }
  };

  const executeStepNow = async (plan: AgentPlan, step: AgentStep) => {
    setRunningStepId(step.id);
    setError("");
    updatePlan(plan.id, (p) => ({
      ...p,
      steps: p.steps.map((s) => (s.id === step.id ? { ...s, status: "running" } : s)),
    }));

    const priorContext = plan.steps
      .filter((s) => s.status === "done" && s.output)
      .slice(-3)
      .map((s) => `${s.title}: ${(s.output ?? "").slice(0, 600)}`)
      .join("\n\n");

    try {
      const resp = await fetch("/api/agent/execute-step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          goal: plan.goal,
          step,
          priorContext,
          preferredProvider: providerOrder[0],
          fallbackOrder: providerOrder,
          selectedModels,
          autoFallback,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Ошибка выполнения шага.");
      }

      updatePlan(plan.id, (p) => ({
        ...p,
        steps: p.steps.map((s) =>
          s.id === step.id
            ? {
                ...s,
                status: "done",
                output: data.output,
                testNotes: data.testNotes,
                artifact: data.artifact ?? null,
                provider: data.provider,
                modelUsed: data.modelUsed,
              }
            : s
        ),
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Ошибка выполнения.";
      setError(msg);
      updatePlan(plan.id, (p) => ({
        ...p,
        steps: p.steps.map((s) =>
          s.id === step.id ? { ...s, status: "error", output: msg } : s
        ),
      }));
    } finally {
      setRunningStepId(null);
    }
  };

  const handleRunStepClick = (plan: AgentPlan, step: AgentStep) => {
    if (runningStepId) return;
    if (step.requiresConfirmation) {
      setConfirmStep(step);
      return;
    }
    void executeStepNow(plan, step);
  };

  const handleSkipStep = (plan: AgentPlan, stepId: string) => {
    updatePlan(plan.id, (p) => ({
      ...p,
      steps: p.steps.map((s) => (s.id === stepId ? { ...s, status: "skipped" } : s)),
    }));
  };

  const handleRecheckCode = async (plan: AgentPlan, step: AgentStep) => {
    if (!step.artifact) return;
    setCheckingFile(step.id);
    try {
      const resp = await fetch("/api/agent/check-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: step.artifact.filename,
          content: step.artifact.content,
        }),
      });
      const check = (await resp.json()) as CodeCheckResult;
      updatePlan(plan.id, (p) => ({
        ...p,
        steps: p.steps.map((s) =>
          s.id === step.id && s.artifact
            ? { ...s, artifact: { ...s.artifact, check } }
            : s
        ),
      }));
    } finally {
      setCheckingFile(null);
    }
  };

  const handleDownloadReport = (plan: AgentPlan) => {
    const lines = [
      `# Отчёт MRX ULTRA X: ${plan.title}`,
      `Задача: ${plan.goal}`,
      `Краткое описание: ${plan.summary}`,
      "",
      ...plan.steps.map((s, i) => [
        `## ${i + 1}. ${s.title} (${s.status})`,
        s.output || "(не выполнено)",
        s.artifact ? `\nФайл: ${s.artifact.filename}\nПроверка: ${s.artifact.check?.summary || "—"}` : "",
        "",
      ]).flat(),
    ];
    downloadTextFile(`mrx-agent-report-${plan.id}.md`, lines.join("\n"));
  };

  const handleDeletePlan = (planId: string) => {
    const remaining = plans.filter((p) => p.id !== planId);
    onPlansChange(remaining);
    if (activePlanId === planId) {
      setActivePlanId(remaining[0]?.id ?? "");
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Автономный агент
          </h1>
          <p className="text-sm text-zinc-400 mt-1 max-w-2xl">
            Разбивает задачу на этапы, создаёт готовые файлы, выполняет статическую проверку синтаксиса и запрашивает подтверждение перед потенциально опасными шагами.
          </p>
        </div>

        {/* New Goal Composer */}
        <div className="rounded-xl border border-white/10 bg-[#0e0e13] p-4 sm:p-5 space-y-3">
          <label htmlFor="agent-goal" className="block text-sm font-medium text-zinc-200">
            Поставьте задачу
          </label>
          <textarea
            id="agent-goal"
            rows={3}
            value={goalInput}
            onChange={(e) => setGoalInput(e.target.value)}
            placeholder="Например: Создай Kotlin-модуль для кэширования ответов ИИ в Room, проверь баланс скобок и подготовь чек-лист тестов."
            className="w-full rounded-lg bg-[#08080b] border border-white/10 px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-rose-500 resize-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-zinc-500">
              Активный маршрут: {providerOrder.join(" → ")}
              {autoFallback ? " (авторезерв включён)" : ""}
            </span>
            <button
              type="button"
              onClick={handleCreatePlan}
              disabled={!goalInput.trim() || planning}
              className="flex items-center gap-2 px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {planning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              <span>{planning ? "Планирование..." : "Составить план"}</span>
            </button>
          </div>
          {error && (
            <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">
              {error}
            </div>
          )}
        </div>

        {/* Saved Plan Tabs */}
        {plans.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {plans.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setActivePlanId(p.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activePlan?.id === p.id
                    ? "bg-white/12 text-white"
                    : "text-zinc-400 hover:text-zinc-200 hover:bg-white/6"
                }`}
              >
                {p.title.slice(0, 34)}
              </button>
            ))}
          </div>
        )}

        {/* Active Plan Execution */}
        {activePlan ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/8 pb-4">
              <div>
                <h2 className="font-display text-xl font-semibold text-white">
                  {activePlan.title}
                </h2>
                <p className="text-sm text-zinc-400 mt-1">{activePlan.summary}</p>
                <p className="text-xs text-zinc-500 mt-2">
                  Провайдер: {activePlan.provider || "—"}
                  {activePlan.modelUsed ? ` · ${activePlan.modelUsed}` : ""}
                  {" · "}
                  Выполнено: {activePlan.steps.filter((s) => s.status === "done").length}/{activePlan.steps.length}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadReport(activePlan)}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium text-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Отчёт (.md)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeletePlan(activePlan.id)}
                  aria-label="Удалить план"
                  className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-zinc-500 hover:text-rose-400 hover:bg-white/6 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {activePlan.steps.map((step, idx) => (
                <div
                  key={step.id}
                  className="rounded-xl border border-white/8 bg-[#0e0e13] p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs text-zinc-400">
                        <span className="font-mono tabular-nums text-zinc-500">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <span>·</span>
                        <span>{ACTION_LABEL[step.actionType] || step.actionType}</span>
                        {step.requiresConfirmation && (
                          <>
                            <span>·</span>
                            <span className="text-amber-300 flex items-center gap-1">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              Требуется подтверждение
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="font-medium text-white text-base">{step.title}</h3>
                      <p className="text-sm text-zinc-400">{step.description}</p>
                      {step.targetFile && (
                        <div className="text-xs font-mono text-zinc-500">
                          Целевой файл: {step.targetFile}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {step.status === "done" ? (
                        <span className="flex items-center gap-1.5 text-xs text-emerald-400 px-2.5 py-1.5">
                          <CheckCircle2 className="w-4 h-4" />
                          Готово
                        </span>
                      ) : step.status === "skipped" ? (
                        <span className="text-xs text-zinc-500 px-2.5 py-1.5">Пропущено</span>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSkipStep(activePlan, step.id)}
                            disabled={runningStepId === step.id}
                            className="px-3 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white hover:bg-white/6 transition-colors cursor-pointer"
                          >
                            Пропустить
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRunStepClick(activePlan, step)}
                            disabled={Boolean(runningStepId)}
                            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium text-white transition-colors cursor-pointer disabled:opacity-40 ${
                              step.requiresConfirmation
                                ? "bg-amber-600 hover:bg-amber-500"
                                : "bg-rose-600 hover:bg-rose-500"
                            }`}
                          >
                            {runningStepId === step.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                            <span>{runningStepId === step.id ? "Выполнение..." : "Выполнить"}</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {step.output && (
                    <div className="pt-3 border-t border-white/8">
                      <MessageContent content={step.output} />
                    </div>
                  )}

                  {step.artifact && (
                    <div className="rounded-lg border border-white/10 bg-[#08080b] overflow-hidden">
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-white/8 text-xs">
                        <div className="flex items-center gap-2 text-zinc-200 font-mono">
                          <FileCode2 className="w-4 h-4 text-rose-400" />
                          <span>{step.artifact.filename}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleRecheckCode(activePlan, step)}
                            disabled={checkingFile === step.id}
                            className="px-2.5 py-1 rounded bg-white/8 hover:bg-white/14 text-zinc-200 transition-colors cursor-pointer"
                          >
                            {checkingFile === step.id ? "Проверка..." : "Проверить синтаксис"}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadTextFile(step.artifact!.filename, step.artifact!.content)
                            }
                            className="flex items-center gap-1 px-2.5 py-1 rounded bg-white/8 hover:bg-white/14 text-white transition-colors cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Скачать</span>
                          </button>
                        </div>
                      </div>
                      <pre className="p-3 text-xs font-mono text-zinc-300 overflow-x-auto max-h-72">
                        <code>{step.artifact.content}</code>
                      </pre>
                      {step.artifact.check && (
                        <div
                          className={`px-3 py-2 text-xs border-t border-white/8 ${
                            step.artifact.check.passed ? "text-emerald-300" : "text-amber-300"
                          }`}
                        >
                          <div className="font-medium">{step.artifact.check.summary}</div>
                          {step.artifact.check.issues.map((iss, k) => (
                            <div key={k} className="text-zinc-400 mt-0.5">
                              {iss.severity === "error" ? "Ошибка: " : iss.severity === "warn" ? "Предупреждение: " : ""}
                              {iss.message}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {step.testNotes && (
                    <div className="text-xs text-zinc-400 pt-1">
                      Заметки проверки: {step.testNotes}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-white/12 p-10 text-center text-zinc-500 text-sm">
            Создайте первый план выше — MRX разобьёт задачу на шаги, сгенерирует файлы и проверит синтаксис.
          </div>
        )}
      </div>

      {/* Confirmation modal for dangerous actions */}
      {confirmStep && activePlan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-xl border border-amber-500/35 bg-[#0e0e13] p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="font-display text-lg font-semibold text-white">
                  Подтверждение действия
                </h3>
                <p className="text-sm text-zinc-300 mt-1">{confirmStep.title}</p>
                <p className="text-xs text-amber-200/90 mt-2">
                  {confirmStep.riskNote || "Этот шаг помечен как потенциально опасный. Выполнять только после проверки описания."}
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmStep(null)}
                className="px-4 py-2 rounded-lg text-sm text-zinc-300 hover:bg-white/8 transition-colors cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="button"
                onClick={() => {
                  const s = confirmStep;
                  setConfirmStep(null);
                  void executeStepNow(activePlan, s);
                }}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-sm font-medium text-white transition-colors cursor-pointer"
              >
                Подтвердить и выполнить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
