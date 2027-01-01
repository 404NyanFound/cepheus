import * as signalR from '@microsoft/signalr';
import type {
  AppSettings,
  ArchiveIntegrityReport,
  ArchiveQueryRequest,
  ArchiveQueryResponse,
  ArchiveSystemLookupResponse,
  BootstrapPayload,
  CartoSnapshotRecord,
  CommanderSnapshot,
  DatabaseStats,
  DiscordStatus,
  EddnBlip,
  EddnStatusSnapshot,
  EdsmAnchorRecord,
  EdsmBulkUplinkProgress,
  EdsmRateLimitSnapshot,
  ExpeditionRecord,
  ExplorationAtlasPayload,
  ImportProgress,
  LiveEventEnvelope,
  MissionWaypointRecord,
  ShipTelemetryBundle,
  SpanshRadarSnapshot,
  StarSystemDetail,
  StarSystemSummary,
  TerminalCommand,
  TrilaterationResult,
  TwitchControlStateSnapshot,
  TwitchStatus
} from './types';

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

export const api = {
  bootstrap: () => jsonFetch<BootstrapPayload>('/api/bootstrap'),
  getSystems: () => jsonFetch<StarSystemSummary[]>('/api/systems'),
  getSystemDetail: (address: number) => jsonFetch<StarSystemDetail>(`/api/systems/${address}`),
  saveSystemNotes: (address: number, notes: string) =>
    jsonFetch<{ saved: boolean }>(`/api/systems/${address}/notes`, {
      method: 'POST',
      body: JSON.stringify({ notes })
    }),
  checkSystemEdsm: (address: number) =>
    jsonFetch<{ found: boolean; detail: StarSystemDetail }>(`/api/systems/${address}/edsm-check`, {
      method: 'POST'
    }),
  trilaterateSystemEdsm: (address: number) =>
    jsonFetch<{ result: TrilaterationResult; detail: StarSystemDetail }>(`/api/systems/${address}/edsm-trilaterate`, {
      method: 'POST'
    }),
  getAtlas: () => jsonFetch<ExplorationAtlasPayload>('/api/atlas'),
  createExpedition: (
    name: string,
    startedAt: string,
    endedAt: string | null,
    notes: string,
    closeActiveExpeditions = true
  ) =>
    jsonFetch<{ id: number; expeditions: ExpeditionRecord[] }>('/api/expeditions', {
      method: 'POST',
      body: JSON.stringify({ name, startedAt, endedAt, notes, closeActiveExpeditions })
    }),
  updateExpedition: (
    id: number,
    name: string,
    startedAt: string,
    endedAt: string | null,
    notes: string
  ) =>
    jsonFetch<{ updated: boolean; expeditions: ExpeditionRecord[] }>(`/api/expeditions/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ name, startedAt, endedAt, notes })
    }),
  deleteExpedition: (id: number) =>
    jsonFetch<{ deleted: boolean; expeditions: ExpeditionRecord[] }>(`/api/expeditions/${id}`, {
      method: 'DELETE'
    }),
  addMissionWaypoint: (systemName: string, notes = '', suggestedBy = 'CMDR', status: 'Pending' | 'Accepted' = 'Accepted') =>
    jsonFetch<{ added: boolean; id: number; message: string; missionWaypoints: MissionWaypointRecord[] }>('/api/mission-waypoints', {
      method: 'POST',
      body: JSON.stringify({ systemName, notes, suggestedBy, status })
    }),
  updateMissionWaypointStatus: (id: number, status: 'Pending' | 'Accepted' | 'Visited') =>
    jsonFetch<{ updated: boolean; missionWaypoints: MissionWaypointRecord[] }>(`/api/mission-waypoints/${id}/status`, {
      method: 'PUT',
      body: JSON.stringify({ status })
    }),
  deleteMissionWaypoint: (id: number) =>
    jsonFetch<{ deleted: boolean; missionWaypoints: MissionWaypointRecord[] }>(`/api/mission-waypoints/${id}`, {
      method: 'DELETE'
    }),
  saveCartoSnapshot: (payload: {
    systemAddress: number;
    systemName: string;
    bodyId: number | null;
    bodyName: string;
    headline: string;
    whyInteresting: string;
    tags: string[];
    isAutoCaptured: boolean;
    imagePngBase64: string;
    thumbnailWebpBase64?: string;
    width: number;
    height: number;
  }) =>
    jsonFetch<{ saved: boolean; duplicate?: boolean; id?: number; autoPostedToDiscord?: boolean; storedThumbnailKb?: number; message?: string; snapshot?: CartoSnapshotRecord }>('/api/snapshots', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  discardEphemeralSnapshot: (id: number) =>
    jsonFetch<{ discarded: boolean }>(`/api/snapshots/${id}/ephemeral-full`, {
      method: 'DELETE'
    }),
  exportSnapshotToPictures: (payload: {
    systemName: string;
    bodyName?: string;
    headline?: string;
    imagePngBase64: string;
  }) =>
    jsonFetch<{ ok: boolean; fileName?: string; filePath?: string; folderPath?: string; sizeKb?: number; message: string }>('/api/snapshots/export-pictures', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  openPicturesFolder: () =>
    jsonFetch<{ ok: boolean; folderPath: string; message?: string }>('/api/snapshots/open-pictures-folder', {
      method: 'POST'
    }),
  replaceSnapshotThumbnail: (id: number, payload: { thumbnailWebpBase64: string; width: number; height: number }) =>
    jsonFetch<{ ok: boolean; oldBytes: number; newBytes: number; savedBytes: number }>(`/api/snapshots/${id}/replace-thumbnail`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),
  postSnapshotToDiscord: (id: number, imagePngBase64?: string) =>
    jsonFetch<{ ok: boolean; message: string }>(`/api/snapshots/${id}/discord`, {
      method: 'POST',
      body: imagePngBase64 ? JSON.stringify({ imagePngBase64 }) : undefined
    }),
  deleteCartoSnapshot: (id: number) =>
    jsonFetch<{ deleted: boolean }>(`/api/snapshots/${id}`, {
      method: 'DELETE'
    }),
  reconnectTwitch: () => jsonFetch<TwitchStatus>('/api/twitch/reconnect', { method: 'POST' }),
  refreshTwitchToken: () =>
    jsonFetch<{ ok: boolean; message: string; connected: boolean; status: string }>('/api/twitch/refresh-token', {
      method: 'POST'
    }),
  backupArchive: () =>
    jsonFetch<{ filePath: string; sizeBytes: number; message: string }>('/api/archive/backup', {
      method: 'POST'
    }),
  queryArchive: (req: ArchiveQueryRequest) =>
    jsonFetch<ArchiveQueryResponse>('/api/archive/query', {
      method: 'POST',
      body: JSON.stringify(req)
    }),
  lookupArchiveSystem: (name: string, forceEdsm = false) =>
    jsonFetch<ArchiveSystemLookupResponse>(
      `/api/archive/lookup?name=${encodeURIComponent(name)}&forceEdsm=${forceEdsm ? 'true' : 'false'}`
    ),
  lookupNasaExoplanetSystem: (name: string) =>
    jsonFetch<ArchiveSystemLookupResponse>(
      `/api/archive/nasa/lookup?name=${encodeURIComponent(name)}`
    ),
  syncDiscord: () => jsonFetch<DiscordStatus>('/api/discord/sync', { method: 'POST' }),
  testDiscordWebhook: (
    webhookUrl: string,
    options?: {
      imageFormat?: 'direct_image' | 'embed';
      includeDescription?: boolean;
      autoPostPlates?: boolean;
      sendTextDiscoveries?: boolean;
      imagePngBase64?: string;
      title?: string;
      headline?: string;
      description?: string;
      fileName?: string;
    }
  ) =>
    jsonFetch<{ ok: boolean; message: string }>('/api/discord/test-webhook', {
      method: 'POST',
      body: JSON.stringify({
        webhookUrl,
        imageFormat: options?.imageFormat,
        includeDescription: options?.includeDescription,
        autoPostPlates: options?.autoPostPlates,
        sendTextDiscoveries: options?.sendTextDiscoveries,
        imagePngBase64: options?.imagePngBase64,
        title: options?.title,
        headline: options?.headline,
        description: options?.description,
        fileName: options?.fileName
      })
    }),
  saveSettings: (settings: AppSettings) =>
    jsonFetch<{ settings: AppSettings; hasEdsmApiKey: boolean }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(settings)
    }),
  importLogs: (rebuild = false) =>
    jsonFetch<{ progress: ImportProgress; stats: DatabaseStats }>(`/api/import?rebuild=${rebuild}`, {
      method: 'POST'
    }),
  testEdsm: (commanderName: string, apiKey: string) =>
    jsonFetch<{ ok: boolean; message: string }>('/api/edsm/test', {
      method: 'POST',
      body: JSON.stringify({ commanderName, apiKey })
    }),
  checkRouteEdsm: () =>
    jsonFetch<{ checkedCount: number; commander: CommanderSnapshot }>('/api/edsm/check-route', {
      method: 'POST'
    }),
  uplinkEdsmNow: () =>
    jsonFetch<{ sent: number; message: string }>('/api/edsm/uplink', {
      method: 'POST'
    }),
  importEdsmFlightLogs: () =>
    jsonFetch<{ imported: number; message: string; stats: DatabaseStats }>('/api/edsm/import-logs', {
      method: 'POST'
    }),
  bulkUplinkEdsm: (autoTrilaterateAfter: boolean) =>
    jsonFetch<{ started: boolean; message: string; progress: EdsmBulkUplinkProgress }>('/api/edsm/bulk-uplink', {
      method: 'POST',
      body: JSON.stringify({ autoTrilaterateAfter })
    }),
  syncAllEdsm: (autoTrilaterateAfter: boolean) =>
    jsonFetch<{ started: boolean; message: string; progress: EdsmBulkUplinkProgress }>('/api/edsm/sync-all', {
      method: 'POST',
      body: JSON.stringify({ autoTrilaterateAfter })
    }),
  retrilaterateLegacyEdsm: () =>
    jsonFetch<{ started: boolean; message: string; progress: EdsmBulkUplinkProgress }>('/api/edsm/retrilaterate-legacy', {
      method: 'POST'
    }),
  cancelEdsmBulk: () =>
    jsonFetch<{ cancelled: boolean; progress: EdsmBulkUplinkProgress }>('/api/edsm/bulk-cancel', {
      method: 'POST'
    }),
  pullEdsmAnchors: (count?: number) =>
    jsonFetch<{ added: number; anchors: EdsmAnchorRecord[]; message: string }>('/api/edsm/anchors/pull', {
      method: 'POST',
      body: JSON.stringify({ count: count ?? null })
    }),
  clearDynamicEdsmAnchors: () =>
    jsonFetch<{ anchors: EdsmAnchorRecord[]; message: string }>('/api/edsm/anchors/dynamic', {
      method: 'DELETE'
    }),
  reconnectEddn: () =>
    jsonFetch<EddnStatusSnapshot>('/api/eddn/reconnect', { method: 'POST' }),
  releaseTwitchControl: (clearQueue = true) =>
    jsonFetch<TwitchControlStateSnapshot>(`/api/twitch/release-control?clearQueue=${clearQueue ? 'true' : 'false'}`, {
      method: 'POST'
    }),
  getSpanshRadar: (opts?: { x?: number; y?: number; z?: number; radiusLy?: number; centerName?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.x !== undefined && opts?.y !== undefined && opts?.z !== undefined) {
      qs.set('x', String(opts.x));
      qs.set('y', String(opts.y));
      qs.set('z', String(opts.z));
    }
    if (opts?.radiusLy !== undefined) qs.set('radiusLy', String(opts.radiusLy));
    if (opts?.centerName) qs.set('centerName', opts.centerName);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return jsonFetch<SpanshRadarSnapshot>(`/api/spansh/radar${suffix}`);
  },
  sweepSpanshRadar: (opts?: number | { x?: number; y?: number; z?: number; radiusLy?: number; centerName?: string; force?: boolean }) => {
    const qs = new URLSearchParams();
    if (typeof opts === 'number') {
      qs.set('radiusLy', String(opts));
    } else if (opts) {
      if (opts.x !== undefined && opts.y !== undefined && opts.z !== undefined) {
        qs.set('x', String(opts.x));
        qs.set('y', String(opts.y));
        qs.set('z', String(opts.z));
      }
      if (opts.radiusLy !== undefined) qs.set('radiusLy', String(opts.radiusLy));
      if (opts.centerName) qs.set('centerName', opts.centerName);
      if (opts.force !== undefined) qs.set('force', String(opts.force));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return jsonFetch<SpanshRadarSnapshot>(`/api/spansh/sweep${suffix}`, { method: 'POST' });
  },
  runIntegrityCheck: (gapFill = false) =>
    jsonFetch<ArchiveIntegrityReport>(`/api/integrity/check?gapFill=${gapFill}`, { method: 'POST' }),
  getStorageInfo: () =>
    jsonFetch<{
      currentDirectory: string;
      configuredDirectory: string;
      defaultDirectory: string;
      isCustom: boolean;
      databasePath: string;
      databaseSizeBytes: number;
      snapshotsDirectory: string;
      backupsDirectory: string;
      shipsDirectory: string;
      restartRequired: boolean;
      canBrowse: boolean;
    }>('/api/storage/info'),
  openStorageFolder: (sub?: 'snapshots' | 'backups' | 'ships' | 'configured') =>
    jsonFetch<{ ok: boolean; folderPath: string; message?: string }>(
      sub ? `/api/storage/open?sub=${encodeURIComponent(sub)}` : '/api/storage/open',
      { method: 'POST' }
    ),
  pickStorageFolder: () =>
    jsonFetch<{ supported: boolean; selectedPath: string | null; message?: string }>('/api/storage/pick-folder', {
      method: 'POST'
    }),
  setStorageDirectory: (targetDirectory: string, copyExistingData = true) =>
    jsonFetch<{
      ok: boolean;
      currentDirectory: string;
      configuredDirectory: string;
      defaultDirectory: string;
      isCustom: boolean;
      restartRequired: boolean;
      copiedFiles?: number;
      message: string;
    }>('/api/storage/directory', {
      method: 'POST',
      body: JSON.stringify({ targetDirectory, copyExistingData })
    }),
  resetStorageDirectory: () =>
    jsonFetch<{
      ok: boolean;
      currentDirectory: string;
      configuredDirectory: string;
      defaultDirectory: string;
      isCustom: boolean;
      restartRequired: boolean;
      message: string;
    }>('/api/storage/reset', { method: 'POST' }),
  importBackupFolder: (folderPath: string) =>
    jsonFetch<{ progress: ImportProgress; stats: DatabaseStats }>('/api/import-folder', {
      method: 'POST',
      body: JSON.stringify({ folderPath })
    }),
  simulate: (scenario: string) =>
    jsonFetch<LiveEventEnvelope>(`/api/simulate/${scenario}`, { method: 'POST' }),
  reportActiveView: (payload: {
    mode: string;
    systemAddress?: number | null;
    systemName?: string | null;
    systemDisplayName?: string | null;
    totalEstimatedValue?: number;
    bodies?: {
      bodyId: number;
      name: string;
      displayName: string;
      displaySuffix: string;
      category: string;
      subType: string | null;
      terraformState: string | null;
      estimatedCurrentValue: number;
      estimatedPotentialDssValue: number;
      isHighValue: boolean;
      isMappedByCmdr: boolean;
    }[];
  }) =>
    fetch('/api/active-view', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(() => {})
};

export interface HubHandlers {
  onLiveEvent: (ev: LiveEventEnvelope) => void;
  onTerminalCommand: (cmd: TerminalCommand) => void;
  onImportProgress: (prog: ImportProgress) => void;
  onCommanderUpdated: (snap: CommanderSnapshot) => void;
  onShipTelemetryUpdated: (bundle: ShipTelemetryBundle) => void;
  onTwitchStatusUpdated: (status: TwitchStatus) => void;
  onTwitchControlUpdated?: (state: TwitchControlStateSnapshot) => void;
  onDiscordStatusUpdated: (status: DiscordStatus) => void;
  onEddnStatusUpdated?: (status: EddnStatusSnapshot) => void;
  onEddnBlip?: (blip: EddnBlip) => void;
  onIntegrityReportUpdated?: (report: ArchiveIntegrityReport) => void;
  onEdsmBulkProgress?: (prog: EdsmBulkUplinkProgress) => void;
  onEdsmRateLimitUpdated?: (snap: EdsmRateLimitSnapshot) => void;
  onEdsmAnchorsUpdated?: (anchors: EdsmAnchorRecord[]) => void;
  onSpanshRadarUpdated?: (snap: SpanshRadarSnapshot) => void;
  onSystemsUpdated?: () => void;
  onAtlasUpdated?: () => void;
  onSettingsUpdated: (settings: AppSettings) => void;
  onConnectionState?: (connected: boolean) => void;
}

export function createTerminalHubConnection(handlers: HubHandlers): signalR.HubConnection {
  const conn = new signalR.HubConnectionBuilder()
    .withUrl('/hub/terminal')
    .withAutomaticReconnect([0, 1500, 3000, 5000, 10000])
    .configureLogging(signalR.LogLevel.Warning)
    .build();

  conn.on('LiveEvent', handlers.onLiveEvent);
  conn.on('TerminalCommand', handlers.onTerminalCommand);
  conn.on('ImportProgress', handlers.onImportProgress);
  conn.on('CommanderUpdated', handlers.onCommanderUpdated);
  conn.on('ShipTelemetryUpdated', handlers.onShipTelemetryUpdated);
  conn.on('TwitchStatusUpdated', handlers.onTwitchStatusUpdated);
  if (handlers.onTwitchControlUpdated) conn.on('TwitchControlUpdated', handlers.onTwitchControlUpdated);
  conn.on('DiscordStatusUpdated', handlers.onDiscordStatusUpdated);
  if (handlers.onEddnStatusUpdated) conn.on('EddnStatusUpdated', handlers.onEddnStatusUpdated);
  if (handlers.onEddnBlip) conn.on('EddnBlip', handlers.onEddnBlip);
  if (handlers.onIntegrityReportUpdated) conn.on('IntegrityReportUpdated', handlers.onIntegrityReportUpdated);
  if (handlers.onEdsmBulkProgress) conn.on('EdsmBulkProgress', handlers.onEdsmBulkProgress);
  if (handlers.onEdsmRateLimitUpdated) conn.on('EdsmRateLimitUpdated', handlers.onEdsmRateLimitUpdated);
  if (handlers.onEdsmAnchorsUpdated) conn.on('EdsmAnchorsUpdated', handlers.onEdsmAnchorsUpdated);
  if (handlers.onSpanshRadarUpdated) conn.on('SpanshRadarUpdated', handlers.onSpanshRadarUpdated);
  if (handlers.onSystemsUpdated) conn.on('SystemsUpdated', handlers.onSystemsUpdated);
  if (handlers.onAtlasUpdated) conn.on('AtlasUpdated', handlers.onAtlasUpdated);
  conn.on('SettingsUpdated', handlers.onSettingsUpdated);

  conn.onreconnecting(() => handlers.onConnectionState?.(false));
  conn.onreconnected(() => handlers.onConnectionState?.(true));
  conn.onclose(() => handlers.onConnectionState?.(false));

  return conn;
}
