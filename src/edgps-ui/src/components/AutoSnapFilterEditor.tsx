import React from 'react';
import { Camera, Crown, Globe, Orbit, Sparkles, Star, Trophy } from 'lucide-react';
import {
  AUTO_SNAP_CATEGORIES,
  AUTO_SNAP_PRESETS,
  type AutoSnapCategoryKey
} from '../utils/autoSnapPolicy';
import type { AutoSnapPolicy, AutoSnapRuleMode } from '../types';

interface AutoSnapFilterEditorProps {
  policy: AutoSnapPolicy;
  onChangePolicy: (next: AutoSnapPolicy) => void;
}

const GROUPS: {
  id: 'worlds' | 'stars' | 'freaks' | 'phenomena' | 'records';
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'worlds',
    title: 'HABITABLE & RARE WORLDS',
    subtitle: 'ELWs, Double-Terraformable Planet+Moon Pairs, Water/Ammonia/Rocky worlds & Ring Blueprints',
    icon: Globe
  },
  {
    id: 'stars',
    title: 'EXOTIC STARS & CLUSTERS',
    subtitle: 'Black Holes, Neutrons, White Dwarfs, Supergiants, Wolf–Rayet, Carbon & Tight Star Clusters',
    icon: Star
  },
  {
    id: 'freaks',
    title: 'ORBITAL & PLANETARY FREAKS',
    subtitle: 'Mega-Rings, Shepherd/Speed Moons, High-G Landables, Ringed Terra/Landables & Rare Giants',
    icon: Orbit
  },
  {
    id: 'phenomena',
    title: 'ASTROPHYSICAL PHENOMENA (30 REGIMES)',
    subtitle: 'Control which tiers of real & theoretical astrophysics auto-snap into Option B Blueprints',
    icon: Sparkles
  },
  {
    id: 'records',
    title: 'PERSONAL GALACTIC RECORDS',
    subtitle: 'Exploration Atlas Hall of Fame records (merged onto the single body plate when DSS-deferred)',
    icon: Trophy
  }
];

const MODE_OPTIONS: { id: AutoSnapRuleMode; label: string; activeCls: string; uniqueOnly?: boolean }[] = [
  { id: 'off', label: 'OFF', activeCls: 'bg-zinc-700/70 text-zinc-200 border-zinc-500/70' },
  { id: 'unique', label: 'UNIQUE', activeCls: 'bg-fuchsia-500/25 text-fuchsia-200 border-fuchsia-400/70', uniqueOnly: true },
  { id: 'first_discovery', label: '1ST DISC', activeCls: 'bg-amber-500/25 text-amber-200 border-amber-400/70' },
  { id: 'always', label: 'ALWAYS', activeCls: 'bg-emerald-500/25 text-emerald-200 border-emerald-400/70' }
];

export const AutoSnapFilterEditor: React.FC<AutoSnapFilterEditorProps> = ({
  policy,
  onChangePolicy
}) => {
  const activeCount = AUTO_SNAP_CATEGORIES.filter(c => policy[c.key] !== 'off').length;

  const setCategory = (key: AutoSnapCategoryKey, mode: AutoSnapRuleMode) => {
    onChangePolicy({ ...policy, [key]: mode });
  };

  return (
    <div className="space-y-4">
      {/* Master Header & Quick Presets */}
      <div
        className="p-3.5 rounded border bg-white/[0.025] space-y-3"
        style={{ borderColor: policy.enabled ? 'rgba(52,211,153,0.45)' : 'var(--t-border-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 font-bold text-white tracking-widest">
              <Camera className="w-4 h-4 text-emerald-300" />
              AUTO-SNAP TELEMETRY PLATE FILTER
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                  policy.enabled
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                    : 'bg-white/10 text-zinc-400'
                }`}
              >
                {policy.enabled ? `${activeCount} / ${AUTO_SNAP_CATEGORIES.length} ENABLED` : 'AUTO-SNAP OFF'}
              </span>
            </div>
            <div className="text-[11px] text-zinc-400 mt-1">
              Choose exactly which discoveries automatically capture Telemetry Plates. Use{' '}
              <strong className="text-amber-300">1ST DISC</strong> to only snap undiscovered worlds in your name
              (great for avoiding gallery clutter near Colonia or the Bubble). Manual{' '}
              <code className="text-zinc-200">PLATE</code> captures always work regardless.
            </div>
          </div>

          <button
            type="button"
            onClick={() => onChangePolicy({ ...policy, enabled: !policy.enabled })}
            className="px-3 py-1.5 rounded font-bold cursor-pointer border transition"
            style={{
              borderColor: policy.enabled ? 'rgba(52,211,153,0.6)' : 'var(--t-border-subtle)',
              background: policy.enabled ? 'rgba(16,185,129,0.2)' : 'rgba(255,255,255,0.04)',
              color: policy.enabled ? '#6ee7b7' : '#a1a1aa'
            }}
          >
            {policy.enabled ? 'AUTO-SNAP: ON' : 'AUTO-SNAP: OFF'}
          </button>
        </div>

        {/* One-Click Presets */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1">
          {AUTO_SNAP_PRESETS.map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => onChangePolicy({ ...p.policy })}
              className="p-2 rounded border text-left hover:bg-white/10 cursor-pointer transition bg-black/45"
              style={{ borderColor: 'var(--t-border-subtle)' }}
            >
              <div className="text-[10px] font-bold text-white tracking-wider">{p.label}</div>
              <div className="text-[10px] text-zinc-400 mt-0.5 leading-snug">{p.description}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Category Groups */}
      <div className="space-y-3" style={{ opacity: policy.enabled ? 1 : 0.52 }}>
        {GROUPS.map(grp => {
          const Icon = grp.icon;
          const items = AUTO_SNAP_CATEGORIES.filter(c => c.group === grp.id);
          return (
            <div
              key={grp.id}
              className="p-3.5 rounded border bg-white/[0.02] space-y-2.5"
              style={{ borderColor: 'var(--t-border-subtle)' }}
            >
              <div className="flex items-center gap-2 border-b pb-2" style={{ borderColor: 'var(--t-border-subtle)' }}>
                <Icon className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <div>
                  <div className="font-bold text-white tracking-widest text-[11px]">{grp.title}</div>
                  <div className="text-[10px] text-zinc-400">{grp.subtitle}</div>
                </div>
              </div>

              <div className="space-y-2">
                {items.map(cat => {
                  const cur = policy[cat.key];
                  return (
                    <div
                      key={cat.key}
                      className="flex flex-wrap items-center justify-between gap-2.5 py-1.5 px-2.5 rounded border bg-black/40"
                      style={{
                        borderColor:
                          cat.highlight === 'grail' && cur !== 'off'
                            ? 'rgba(251,191,36,0.35)'
                            : 'rgba(255,255,255,0.08)'
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 font-bold text-white">
                          {cat.highlight === 'grail' && <Crown className="w-3 h-3 text-amber-300 shrink-0" />}
                          <span>{cat.label}</span>
                        </div>
                        <div className="text-[10px] text-zinc-400 leading-snug mt-0.5">{cat.description}</div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {MODE_OPTIONS.filter(opt => !opt.uniqueOnly || cat.supportsUnique).map(opt => {
                          const isSelected = cur === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={!policy.enabled}
                              onClick={() => setCategory(cat.key, opt.id)}
                              className={`px-2 py-1 rounded border text-[10px] font-bold cursor-pointer transition disabled:cursor-not-allowed ${
                                isSelected
                                  ? opt.activeCls
                                  : 'bg-black/50 text-zinc-500 border-white/10 hover:text-zinc-200'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                {grp.id === 'records' && (
                  <label className="flex items-center gap-2 pt-1 px-1 text-[11px] text-zinc-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      disabled={!policy.enabled || policy.personalRecords === 'off'}
                      checked={policy.skipFarthestFromSolRecord}
                      onChange={e =>
                        onChangePolicy({ ...policy, skipFarthestFromSolRecord: e.target.checked })
                      }
                      className="accent-emerald-400"
                    />
                    Skip &ldquo;Farthest From Sol&rdquo; record auto-snaps (prevents firing a plate on every outbound jump)
                  </label>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
