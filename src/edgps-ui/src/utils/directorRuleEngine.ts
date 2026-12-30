import type {
  AppSettings,
  DirectorActionId,
  DirectorAutomationRule,
  DirectorConditionId,
  DirectorRuleScope,
  DirectorTriggerId
} from '../types';

export interface DirectorCatalogItem<T extends string> {
  id: T;
  label: string;
  shortLabel: string;
  description: string;
}

export const DIRECTOR_TRIGGERS: DirectorCatalogItem<DirectorTriggerId>[] = [
  {
    id: 'dss_entered',
    label: 'DSS Probe Mode Activated',
    shortLabel: 'DSS_ENTERED',
    description: 'Fires when you enter Detailed Surface Scanner (SAA) mode around a world or ring.'
  },
  {
    id: 'dss_exited',
    label: 'DSS Probe Mode Exited',
    shortLabel: 'DSS_EXITED',
    description: 'Fires when you exit Detailed Surface Scanner (SAA) mode back to cockpit.'
  },
  {
    id: 'dss_scan_complete',
    label: 'DSS Surface Scan Complete',
    shortLabel: 'SAA_COMPLETE',
    description: 'Fires when Elite logs SAAScanComplete (100% mapped) for a planet or ring.'
  },
  {
    id: 'fss_entered',
    label: 'FSS Mode Activated',
    shortLabel: 'FSS_ENTERED',
    description: 'Fires when you open the Full Spectrum System Scanner.'
  },
  {
    id: 'fss_exited',
    label: 'FSS Mode Exited',
    shortLabel: 'FSS_EXITED',
    description: 'Fires when you close the Full Spectrum System Scanner.'
  },
  {
    id: 'fss_all_bodies_found',
    label: 'FSS 100% All Bodies Found',
    shortLabel: 'FSS_COMPLETE',
    description: 'Fires when FSS finishes identifying every body in the current star system.'
  },
  {
    id: 'body_target_locked',
    label: 'In-System Body Targeted',
    shortLabel: 'TARGET_LOCKED',
    description: 'Fires when you lock a planet, moon, or star inside the current system.'
  },
  {
    id: 'approach_or_touchdown',
    label: 'Planetary Approach / Touchdown',
    shortLabel: 'SURFACE_OPS',
    description: 'Fires on orbital glide approach or surface touchdown on a landable body.'
  },
  {
    id: 'fsd_arrived',
    label: 'FSD Jump Arrival',
    shortLabel: 'FSD_ARRIVED',
    description: 'Fires upon dropping into a new star system after hyperspace transit.'
  }
];

export const DIRECTOR_CONDITIONS: DirectorCatalogItem<DirectorConditionId>[] = [
  {
    id: 'always',
    label: 'Always (Unconditional)',
    shortLabel: 'ALWAYS',
    description: 'Matches every time the trigger fires.'
  },
  {
    id: 'has_survey_targets',
    label: 'Survey Targets Still Remain',
    shortLabel: 'SURVEY_REMAINING',
    description: 'Matches when unmapped high-value DSS targets, priority rings, or Genesis boosters remain.'
  },
  {
    id: 'no_survey_targets',
    label: 'No Survey Targets Remain',
    shortLabel: 'SURVEY_CLEAR',
    description: 'Matches when all high-value DSS targets and priority rings are mapped (0 remaining).'
  },
  {
    id: 'has_astro_phenomena',
    label: 'System Has Astro Phenomena',
    shortLabel: 'HAS_ASTRO',
    description: 'Matches when 1+ real/theoretical astrophysical phenomena are detected in the system.'
  },
  {
    id: 'has_genesis_candidates',
    label: 'System Has Genesis Candidates',
    shortLabel: 'HAS_GENESIS',
    description: 'Matches when 1+ Planetary Genesis formation candidates or Roche moonlets are predicted.'
  },
  {
    id: 'target_is_high_value',
    label: 'Target Body Is High-Value / Terraformable',
    shortLabel: 'HIGH_VALUE_BODY',
    description: 'Matches when the targeted/scanned body is ELW, WW, AW, Terraformable, or High-Value.'
  },
  {
    id: 'not_star_only',
    label: 'System Contains Planets (Not Star-Only)',
    shortLabel: 'HAS_PLANETS',
    description: 'Skips star-only systems with zero planets.'
  }
];

export const DIRECTOR_ACTIONS: DirectorCatalogItem<DirectorActionId>[] = [
  {
    id: 'open_orrery_dossier',
    label: 'Open 3D Orrery + Focus Body → DOSSIER',
    shortLabel: 'ORRERY + DOSSIER',
    description: 'Opens the 3D Orrery, focuses the target/DSS body, and switches the right sidebar to DOSSIER.'
  },
  {
    id: 'open_orrery_survey',
    label: 'Open 3D Orrery → SURVEY Tab',
    shortLabel: 'ORRERY + SURVEY',
    description: 'Opens the 3D Orrery and focuses the right sidebar on the SURVEY checklist.'
  },
  {
    id: 'open_orrery_astro',
    label: 'Open 3D Orrery → ASTRO Tab',
    shortLabel: 'ORRERY + ASTRO',
    description: 'Opens the 3D Orrery and focuses the right sidebar on the ASTRO phenomena inspector.'
  },
  {
    id: 'open_orrery_genesis',
    label: 'Open 3D Orrery → GENESIS Tab',
    shortLabel: 'ORRERY + GENESIS',
    description: 'Opens the 3D Orrery, activates Genesis overlay, and switches right sidebar to GENESIS.'
  },
  {
    id: 'sidebar_dossier',
    label: 'Switch Sidebar → DOSSIER (Selected Body)',
    shortLabel: 'TAB → DOSSIER',
    description: 'Switches the right sidebar to DOSSIER (selecting the trigger body if known) without changing main view.'
  },
  {
    id: 'sidebar_survey',
    label: 'Switch Sidebar → SURVEY Checklist',
    shortLabel: 'TAB → SURVEY',
    description: 'Switches the right sidebar to SURVEY without hijacking the main view.'
  },
  {
    id: 'sidebar_astro',
    label: 'Switch Sidebar → ASTRO Inspector',
    shortLabel: 'TAB → ASTRO',
    description: 'Switches the right sidebar to ASTRO phenomena without hijacking the main view.'
  },
  {
    id: 'sidebar_genesis',
    label: 'Switch Sidebar → GENESIS Forecast',
    shortLabel: 'TAB → GENESIS',
    description: 'Switches the right sidebar to GENESIS Forecast without hijacking the main view.'
  },
  {
    id: 'return_to_galaxy',
    label: 'Return to 3D Galaxy Map Immediately',
    shortLabel: 'VIEW → GALAXY',
    description: 'Switches the main viewport back to the 3D Milky Way Galaxy Map.'
  },
  {
    id: 'return_to_galaxy_7s',
    label: 'Start 7s Return-to-Galaxy Countdown',
    shortLabel: 'GALAXY (7s)',
    description: 'Starts a cancellable 7-second countdown to smoothly return to the 3D Galaxy Map.'
  },
  {
    id: 'flush_auto_snap_plates',
    label: 'Capture Queued Auto-Snap Plates Now',
    shortLabel: 'FLUSH PLATES',
    description: 'Immediately flushes any held Telemetry Plate auto-snaps for the current system (bypasses DSS wait).'
  },
  {
    id: 'yield_to_others',
    label: 'Yield to Other Directors (No-Op)',
    shortLabel: 'YIELD',
    description: 'Explicitly does nothing and hands control to core directors (auto-return, plate capture, etc.).'
  }
];

export const DIRECTOR_SCOPES: DirectorCatalogItem<DirectorRuleScope>[] = [
  { id: 'desktop', label: 'Desktop Only', shortLabel: 'DESKTOP', description: 'Runs on your main CMDR terminal (never alters OBS Stream view).' },
  { id: 'stream', label: 'OBS Stream Only', shortLabel: 'STREAM', description: 'Runs only inside the ?stream=1 OBS broadcast view.' },
  { id: 'both', label: 'Desktop + Stream', shortLabel: 'BOTH', description: 'Runs on both your desktop terminal and OBS broadcast view.' }
];

export const DEFAULT_DIRECTOR_RULES: DirectorAutomationRule[] = [
  {
    id: 'builtin_dss_enter_dossier',
    name: 'DSS Active → Body Dossier',
    enabled: true,
    trigger: 'dss_entered',
    condition: 'always',
    action: 'open_orrery_dossier',
    scope: 'desktop',
    stopPropagation: true
  },
  {
    id: 'builtin_dss_exit_survey',
    name: 'DSS Exited → Back to Survey (Targets Remaining)',
    enabled: true,
    trigger: 'dss_exited',
    condition: 'has_survey_targets',
    action: 'sidebar_survey',
    scope: 'desktop',
    stopPropagation: true
  },
  {
    id: 'builtin_dss_exit_yield',
    name: 'DSS Exited → Yield When Survey Clear',
    enabled: true,
    trigger: 'dss_exited',
    condition: 'no_survey_targets',
    action: 'yield_to_others',
    scope: 'desktop',
    stopPropagation: false
  },
  {
    id: 'builtin_fss_complete_survey',
    name: 'FSS 100% Complete → Open Survey Checklist',
    enabled: true,
    trigger: 'fss_all_bodies_found',
    condition: 'has_survey_targets',
    action: 'sidebar_survey',
    scope: 'desktop',
    stopPropagation: true
  },
  {
    id: 'builtin_fss_complete_astro',
    name: 'FSS 100% Complete → Inspect Astro Phenomena',
    enabled: false,
    trigger: 'fss_all_bodies_found',
    condition: 'has_astro_phenomena',
    action: 'sidebar_astro',
    scope: 'desktop',
    stopPropagation: true
  },
  {
    id: 'builtin_surface_dossier',
    name: 'Surface Approach / Touchdown → Body Dossier',
    enabled: true,
    trigger: 'approach_or_touchdown',
    condition: 'always',
    action: 'open_orrery_dossier',
    scope: 'desktop',
    stopPropagation: true
  }
];

export const DIRECTOR_RULE_TEMPLATES: Omit<DirectorAutomationRule, 'id'>[] = [
  {
    name: 'DSS Active → Body Dossier',
    enabled: true,
    trigger: 'dss_entered',
    condition: 'always',
    action: 'open_orrery_dossier',
    scope: 'desktop',
    stopPropagation: true
  },
  {
    name: 'DSS Exited → Survey (If Remaining)',
    enabled: true,
    trigger: 'dss_exited',
    condition: 'has_survey_targets',
    action: 'sidebar_survey',
    scope: 'desktop',
    stopPropagation: true
  },
  {
    name: 'DSS Complete → Galaxy (7s) When Clear',
    enabled: true,
    trigger: 'dss_exited',
    condition: 'no_survey_targets',
    action: 'return_to_galaxy_7s',
    scope: 'both',
    stopPropagation: true
  },
  {
    name: 'Target High-Value World → Dossier',
    enabled: true,
    trigger: 'body_target_locked',
    condition: 'target_is_high_value',
    action: 'open_orrery_dossier',
    scope: 'desktop',
    stopPropagation: true
  },
  {
    name: 'FSS Complete → Genesis Nursery',
    enabled: true,
    trigger: 'fss_all_bodies_found',
    condition: 'has_genesis_candidates',
    action: 'sidebar_genesis',
    scope: 'desktop',
    stopPropagation: true
  },
  {
    name: 'FSS Complete → Astro Phenomena',
    enabled: true,
    trigger: 'fss_all_bodies_found',
    condition: 'has_astro_phenomena',
    action: 'sidebar_astro',
    scope: 'desktop',
    stopPropagation: true
  }
];

export interface DirectorEvalContext {
  isStreamMode: boolean;
  hasSurveyTargets: boolean;
  hasAstroPhenomena: boolean;
  hasGenesisCandidates: boolean;
  targetIsHighValue: boolean;
  isStarOnly: boolean;
}

export interface DirectorEvalResult {
  matchedRules: DirectorAutomationRule[];
  actions: DirectorActionId[];
  yielded: boolean;
}

export interface DirectorExecutionTrace {
  timestampIso: string;
  trigger: DirectorTriggerId;
  ruleId: string;
  ruleName: string;
  action: DirectorActionId;
  bodyLabel?: string | null;
  isTest?: boolean;
}

const VALID_TRIGGERS = new Set<string>(DIRECTOR_TRIGGERS.map(x => x.id));
const VALID_CONDITIONS = new Set<string>(DIRECTOR_CONDITIONS.map(x => x.id));
const VALID_ACTIONS = new Set<string>(DIRECTOR_ACTIONS.map(x => x.id));
const VALID_SCOPES = new Set<string>(DIRECTOR_SCOPES.map(x => x.id));

export function cloneDefaultDirectorRules(): DirectorAutomationRule[] {
  return DEFAULT_DIRECTOR_RULES.map(r => ({ ...r }));
}

export function resolveDirectorRules(
  autoDirector?: AppSettings['autoDirector'] | null
): DirectorAutomationRule[] {
  const raw = autoDirector?.automationRules;
  if (!Array.isArray(raw)) {
    return cloneDefaultDirectorRules();
  }
  return raw
    .filter((r): r is DirectorAutomationRule => Boolean(r && typeof r === 'object'))
    .map((r, idx) => ({
      id: typeof r.id === 'string' && r.id.trim() ? r.id : `rule_${idx + 1}`,
      name: typeof r.name === 'string' && r.name.trim() ? r.name : `Director Rule #${idx + 1}`,
      enabled: r.enabled !== false,
      trigger: (VALID_TRIGGERS.has(r.trigger) ? r.trigger : 'dss_entered') as DirectorTriggerId,
      condition: (VALID_CONDITIONS.has(r.condition) ? r.condition : 'always') as DirectorConditionId,
      action: (VALID_ACTIONS.has(r.action) ? r.action : 'yield_to_others') as DirectorActionId,
      scope: (VALID_SCOPES.has(r.scope) ? r.scope : 'desktop') as DirectorRuleScope,
      stopPropagation: r.stopPropagation !== false
    }));
}

export function matchesDirectorCondition(
  condition: DirectorConditionId,
  ctx: DirectorEvalContext
): boolean {
  switch (condition) {
    case 'always':
      return true;
    case 'has_survey_targets':
      return ctx.hasSurveyTargets;
    case 'no_survey_targets':
      return !ctx.hasSurveyTargets;
    case 'has_astro_phenomena':
      return ctx.hasAstroPhenomena;
    case 'has_genesis_candidates':
      return ctx.hasGenesisCandidates;
    case 'target_is_high_value':
      return ctx.targetIsHighValue;
    case 'not_star_only':
      return !ctx.isStarOnly;
    default:
      return false;
  }
}

export function evaluateDirectorRules(
  rules: DirectorAutomationRule[],
  trigger: DirectorTriggerId,
  ctx: DirectorEvalContext
): DirectorEvalResult {
  const matchedRules: DirectorAutomationRule[] = [];
  const actions: DirectorActionId[] = [];
  let yielded = false;

  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.trigger !== trigger) continue;
    if (rule.scope === 'desktop' && ctx.isStreamMode) continue;
    if (rule.scope === 'stream' && !ctx.isStreamMode) continue;
    if (!matchesDirectorCondition(rule.condition, ctx)) continue;

    matchedRules.push(rule);
    if (rule.action === 'yield_to_others') {
      yielded = true;
    } else {
      actions.push(rule.action);
    }

    if (rule.stopPropagation) {
      break;
    }
  }

  return { matchedRules, actions, yielded };
}

export function formatDirectorRuleScript(rule: DirectorAutomationRule): string {
  const t = DIRECTOR_TRIGGERS.find(x => x.id === rule.trigger)?.shortLabel ?? rule.trigger;
  const c = DIRECTOR_CONDITIONS.find(x => x.id === rule.condition)?.shortLabel ?? rule.condition;
  const a = DIRECTOR_ACTIONS.find(x => x.id === rule.action)?.shortLabel ?? rule.action;
  const s = DIRECTOR_SCOPES.find(x => x.id === rule.scope)?.shortLabel ?? rule.scope;
  const flow = rule.stopPropagation ? 'STOP' : 'CONTINUE';
  return `WHEN ${t}  IF ${c}  THEN ${a}  [${s} · ${flow}]`;
}
