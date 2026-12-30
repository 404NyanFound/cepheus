import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Play,
  Plus,
  RotateCcw,
  Terminal,
  Trash2,
  Zap
} from 'lucide-react';
import {
  cloneDefaultDirectorRules,
  DIRECTOR_ACTIONS,
  DIRECTOR_CONDITIONS,
  DIRECTOR_RULE_TEMPLATES,
  DIRECTOR_SCOPES,
  DIRECTOR_TRIGGERS,
  formatDirectorRuleScript,
  type DirectorExecutionTrace
} from '../utils/directorRuleEngine';
import type {
  DirectorActionId,
  DirectorAutomationRule,
  DirectorConditionId,
  DirectorRuleScope,
  DirectorTriggerId
} from '../types';

interface DirectorRulesEditorProps {
  enabled: boolean;
  rules: DirectorAutomationRule[];
  lastTrace?: DirectorExecutionTrace | null;
  onToggleEnabled: (enabled: boolean) => void;
  onChangeRules: (next: DirectorAutomationRule[]) => void;
  onTestRule?: (rule: DirectorAutomationRule) => void;
}

export const DirectorRulesEditor: React.FC<DirectorRulesEditorProps> = ({
  enabled,
  rules,
  lastTrace = null,
  onToggleEnabled,
  onChangeRules,
  onTestRule
}) => {
  const activeCount = rules.filter(r => r.enabled).length;

  const updateRule = (id: string, patch: Partial<DirectorAutomationRule>) => {
    onChangeRules(rules.map(r => (r.id === id ? { ...r, ...patch } : r)));
  };

  const moveRule = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= rules.length) return;
    const next = [...rules];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    onChangeRules(next);
  };

  const duplicateRule = (index: number) => {
    const src = rules[index];
    if (!src) return;
    const copy: DirectorAutomationRule = {
      ...src,
      id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `${src.name} (Copy)`
    };
    const next = [...rules];
    next.splice(index + 1, 0, copy);
    onChangeRules(next);
  };

  const deleteRule = (id: string) => {
    onChangeRules(rules.filter(r => r.id !== id));
  };

  const addBlankRule = () => {
    const nextRule: DirectorAutomationRule = {
      id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `Custom Rule #${rules.length + 1}`,
      enabled: true,
      trigger: 'dss_entered',
      condition: 'always',
      action: 'open_orrery_dossier',
      scope: 'desktop',
      stopPropagation: true
    };
    onChangeRules([...rules, nextRule]);
  };

  const addFromTemplate = (tpl: Omit<DirectorAutomationRule, 'id'>) => {
    onChangeRules([
      ...rules,
      {
        ...tpl,
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      }
    ]);
  };

  return (
    <div className="space-y-4">
      {/* Master Header & Controls */}
      <div
        className="p-3.5 rounded border bg-white/[0.025] space-y-3"
        style={{ borderColor: enabled ? 'rgba(56,189,248,0.45)' : 'var(--t-border-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 font-bold text-white tracking-widest">
              <Terminal className="w-4 h-4 text-sky-300" />
              DIRECTOR AUTOMATION SCRIPTS
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                  enabled
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                    : 'bg-white/10 text-zinc-400'
                }`}
              >
                {enabled ? `${activeCount} / ${rules.length} ACTIVE` : 'PAUSED'}
              </span>
            </div>
            <div className="text-[11px] text-zinc-400 mt-1">
              Build priority-ordered <strong className="text-sky-300">WHEN</strong> ·{' '}
              <strong className="text-amber-300">IF</strong> ·{' '}
              <strong className="text-emerald-300">THEN</strong> rules to automate view switches, sidebar tabs
              (<code className="text-zinc-200">DOSSIER</code>, <code className="text-zinc-200">SURVEY</code>,{' '}
              <code className="text-zinc-200">ASTRO</code>, <code className="text-zinc-200">GENESIS</code>), and
              return-to-galaxy handoffs. Rules run top-to-bottom.
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleEnabled(!enabled)}
              className="px-3 py-1.5 rounded font-bold cursor-pointer border transition"
              style={{
                borderColor: enabled ? 'rgba(52,211,153,0.6)' : 'var(--t-border-subtle)',
                background: enabled ? 'rgba(16,185,129,0.2)' : 'rgba(255,255,255,0.04)',
                color: enabled ? '#6ee7b7' : '#a1a1aa'
              }}
            >
              {enabled ? 'ENGINE: ON' : 'ENGINE: OFF'}
            </button>
            <button
              type="button"
              onClick={addBlankRule}
              className="flex items-center gap-1 px-3 py-1.5 rounded font-bold text-white cursor-pointer"
              style={{ background: 'var(--t-accent)' }}
            >
              <Plus className="w-3.5 h-3.5" /> NEW RULE
            </button>
            <button
              type="button"
              onClick={() => onChangeRules(cloneDefaultDirectorRules())}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded border text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer"
              style={{ borderColor: 'var(--t-border-subtle)' }}
              title="Restore built-in default Director automation scripts"
            >
              <RotateCcw className="w-3.5 h-3.5" /> DEFAULTS
            </button>
          </div>
        </div>

        {/* Live Execution Trace */}
        <div
          className="px-3 py-2 rounded border bg-black/70 flex flex-wrap items-center justify-between gap-2 text-[11px]"
          style={{ borderColor: 'var(--t-border-subtle)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Zap className={`w-3.5 h-3.5 shrink-0 ${lastTrace ? 'text-amber-300' : 'text-zinc-500'}`} />
            {lastTrace ? (
              <span className="text-zinc-200 truncate">
                <strong className="text-amber-300">{lastTrace.isTest ? 'TEST RUN' : 'LAST FIRED'}:</strong>{' '}
                <span className="text-white font-bold">{lastTrace.ruleName}</span>
                <span className="text-zinc-400">
                  {' '}
                  · {lastTrace.trigger} → {lastTrace.action}
                  {lastTrace.bodyLabel ? ` (${lastTrace.bodyLabel})` : ''}
                </span>
              </span>
            ) : (
              <span className="text-zinc-500">
                No automation rule fired this session yet — enter DSS, finish FSS, target a world, or click{' '}
                <strong className="text-zinc-300">▶ TEST</strong> on any rule below.
              </span>
            )}
          </div>
          {lastTrace && (
            <span className="text-[10px] text-zinc-500 shrink-0">
              {new Date(lastTrace.timestampIso).toLocaleTimeString()}
            </span>
          )}
        </div>

        {/* Quick Starter Templates */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[10px] text-zinc-500 tracking-wider mr-1">QUICK ADD:</span>
          {DIRECTOR_RULE_TEMPLATES.map((tpl, i) => (
            <button
              key={i}
              type="button"
              onClick={() => addFromTemplate(tpl)}
              className="px-2 py-0.5 rounded border text-[10px] text-zinc-300 hover:text-white hover:bg-white/10 cursor-pointer transition"
              style={{ borderColor: 'var(--t-border-subtle)' }}
            >
              + {tpl.name}
            </button>
          ))}
        </div>
      </div>

      {/* Priority-Ordered Rule Script Cards */}
      {rules.length === 0 ? (
        <div
          className="p-6 rounded border border-dashed text-center text-zinc-400 space-y-2"
          style={{ borderColor: 'var(--t-border-subtle)' }}
        >
          <div>No automation rules configured.</div>
          <div className="text-[11px] text-zinc-500">
            Click <strong className="text-white">+ NEW RULE</strong> or{' '}
            <strong className="text-white">DEFAULTS</strong> above to create your first Director script.
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {rules.map((rule, idx) => {
            const trigMeta = DIRECTOR_TRIGGERS.find(x => x.id === rule.trigger);
            const condMeta = DIRECTOR_CONDITIONS.find(x => x.id === rule.condition);
            const actMeta = DIRECTOR_ACTIONS.find(x => x.id === rule.action);
            const num = String(idx + 1).padStart(2, '0');

            return (
              <div
                key={rule.id}
                className="p-3.5 rounded border bg-white/[0.025] space-y-3 transition"
                style={{
                  borderColor: rule.enabled && enabled ? 'rgba(255,255,255,0.18)' : 'var(--t-border-subtle)',
                  opacity: rule.enabled && enabled ? 1 : 0.62
                }}
              >
                {/* Card Top Row: Priority, Toggle, Name, Order & Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1 min-w-[220px]">
                    <span
                      className="px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wider shrink-0"
                      style={{ background: 'var(--t-accent-soft)', color: 'var(--t-accent)' }}
                    >
                      #{num}
                    </span>
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={e => updateRule(rule.id, { enabled: e.target.checked })}
                      className="accent-emerald-400 cursor-pointer shrink-0"
                      title="Enable or disable this rule"
                    />
                    <input
                      value={rule.name}
                      onChange={e => updateRule(rule.id, { name: e.target.value })}
                      placeholder="Rule name..."
                      className="flex-1 min-w-[160px] px-2.5 py-1 rounded border bg-black/80 text-white font-bold outline-none"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    {onTestRule && (
                      <button
                        type="button"
                        onClick={() => onTestRule(rule)}
                        className="flex items-center gap-1 px-2 py-1 rounded border text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                        style={{ borderColor: 'rgba(52,211,153,0.45)' }}
                        title="Execute this rule's action right now against the current system to preview it"
                      >
                        <Play className="w-3 h-3" /> TEST
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveRule(idx, -1)}
                      className="p-1 rounded border text-zinc-400 hover:text-white disabled:opacity-30 cursor-pointer"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                      title="Move up (higher priority)"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === rules.length - 1}
                      onClick={() => moveRule(idx, 1)}
                      className="p-1 rounded border text-zinc-400 hover:text-white disabled:opacity-30 cursor-pointer"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                      title="Move down (lower priority)"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => duplicateRule(idx)}
                      className="p-1 rounded border text-zinc-400 hover:text-white cursor-pointer"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                      title="Duplicate rule"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteRule(rule.id)}
                      className="p-1 rounded border text-zinc-400 hover:text-red-400 cursor-pointer"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                      title="Delete rule"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* WHEN / IF / THEN Script Clauses */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold tracking-wider text-sky-300">
                      WHEN (TRIGGER)
                    </label>
                    <select
                      value={rule.trigger}
                      onChange={e => updateRule(rule.id, { trigger: e.target.value as DirectorTriggerId })}
                      className="w-full px-2.5 py-1.5 rounded border bg-black text-white outline-none cursor-pointer"
                      style={{ borderColor: 'rgba(56,189,248,0.4)' }}
                    >
                      {DIRECTOR_TRIGGERS.map(t => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                    <div className="text-[10px] text-zinc-500 leading-snug">{trigMeta?.description}</div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold tracking-wider text-amber-300">
                      IF (CONDITION)
                    </label>
                    <select
                      value={rule.condition}
                      onChange={e => updateRule(rule.id, { condition: e.target.value as DirectorConditionId })}
                      className="w-full px-2.5 py-1.5 rounded border bg-black text-white outline-none cursor-pointer"
                      style={{ borderColor: 'rgba(251,191,36,0.4)' }}
                    >
                      {DIRECTOR_CONDITIONS.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <div className="text-[10px] text-zinc-500 leading-snug">{condMeta?.description}</div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold tracking-wider text-emerald-300">
                      THEN (ACTION)
                    </label>
                    <select
                      value={rule.action}
                      onChange={e => updateRule(rule.id, { action: e.target.value as DirectorActionId })}
                      className="w-full px-2.5 py-1.5 rounded border bg-black text-white outline-none cursor-pointer"
                      style={{ borderColor: 'rgba(52,211,153,0.4)' }}
                    >
                      {DIRECTOR_ACTIONS.map(a => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                    <div className="text-[10px] text-zinc-500 leading-snug">{actMeta?.description}</div>
                  </div>
                </div>

                {/* Bottom Row: Scope, Propagation & Live Script Preview */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                  <div className="px-2.5 py-1 rounded bg-black/80 border border-white/10 text-[10px] text-zinc-300 font-mono truncate max-w-full">
                    {formatDirectorRuleScript(rule)}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={rule.scope}
                      onChange={e => updateRule(rule.id, { scope: e.target.value as DirectorRuleScope })}
                      className="px-2 py-1 rounded border bg-black text-[10px] text-zinc-200 outline-none cursor-pointer"
                      style={{ borderColor: 'var(--t-border-subtle)' }}
                      title="Where this rule is allowed to run"
                    >
                      {DIRECTOR_SCOPES.map(s => (
                        <option key={s.id} value={s.id}>
                          Scope: {s.label}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => updateRule(rule.id, { stopPropagation: !rule.stopPropagation })}
                      className="px-2 py-1 rounded border text-[10px] font-bold cursor-pointer transition"
                      style={{
                        borderColor: rule.stopPropagation ? 'rgba(244,63,94,0.45)' : 'rgba(56,189,248,0.45)',
                        background: rule.stopPropagation ? 'rgba(244,63,94,0.12)' : 'rgba(56,189,248,0.12)',
                        color: rule.stopPropagation ? '#fda4af' : '#7dd3fc'
                      }}
                      title={
                        rule.stopPropagation
                          ? 'STOP: Once this rule matches, skip lower-priority rules for the same trigger'
                          : 'CONTINUE: After running this rule, also evaluate lower-priority rules for the same trigger'
                      }
                    >
                      {rule.stopPropagation ? 'FLOW: STOP' : 'FLOW: CONTINUE'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
