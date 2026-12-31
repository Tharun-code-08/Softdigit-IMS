import { api, unwrap } from './api';

export type PagerSettings = { emails: string[]; whatsappNumbers: string[]; repeatMinutes: number };
export type PagerView = {
  settings: PagerSettings;
  updatedAt: string | null;
  channels: { email: { ready: boolean }; whatsapp: { ready: boolean; template: string | null; why: string | null }; sms: { ready: boolean; why: string } };
};
export type ChannelResult = { channel: 'email' | 'whatsapp'; to: string; ok: boolean; error?: string };
export type ScheduleRow = {
  queue: string;
  key: string;
  name: string;
  pattern: string | null;
  everyMs: number | null;
  tz: string | null;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastState: string | null;
  lastError: string | null;
  late: boolean;
};
export type MinVersions = { android: string | null; ios: string | null; desktop: string | null };
/** A section of the phone app that is off: for every build (`below: null`), or for builds older than `below`. */
export type PhoneSwitch = { section: string; below: string | null };
export type AppVersionsPart = { versions: { version: string; devices: number }[]; devices: number; belowMinimum: number };
export type ReleasesView = {
  running: string | null;
  releases: { id: string; version: string; commitSha: string; firstSeenAt: string; lastSeenAt: string; source: 'boot' | 'admin'; notes: string | null; recordedByEmail: string | null }[];
  backups: {
    configured: boolean;
    source: string | null;
    error: string | null;
    lastBackupAt: string | null;
    lastBackupBytes: number | null;
    lastRestoreDrillAt: string | null;
    lastRestoreDrillResult: string | null;
    backupAgeHours: number | null;
    restoreDrillAgeDays: number | null;
  };
  minimumVersions: MinVersions;
  phoneSwitches: PhoneSwitch[];
  apps: { android: AppVersionsPart; ios: AppVersionsPart; desktop: { reported: boolean; why: string } };
  heartbeat: { configured: boolean; lastPingAt: string | null; lastOk: boolean | null; lastError: string | null };
  sites: { url: string; ok: boolean; detail: string; certDaysLeft: number | null }[];
};
type Reasoned = { reason: string; requestId: string };

export const monitoringApi = {
  async pager() {
    return unwrap<PagerView>((await api.get('/platform/ops/pager')).data);
  },
  async setPager(body: PagerSettings & Reasoned) {
    return unwrap<PagerView & { replayed: boolean }>((await api.put('/platform/ops/pager', body)).data);
  },
  async testPager() {
    return unwrap<{ results: ChannelResult[] }>((await api.post('/platform/ops/pager/test')).data);
  },
  async schedules() {
    return unwrap<{ at: string; schedules: ScheduleRow[] }>((await api.get('/platform/ops/schedules')).data);
  },
  async releases() {
    return unwrap<ReleasesView>((await api.get('/platform/ops/releases')).data);
  },
  async addRelease(body: { version: string; commitSha?: string; notes: string } & Reasoned) {
    return unwrap<ReleasesView & { replayed: boolean }>((await api.post('/platform/ops/releases', body)).data);
  },
  async setMinVersions(body: MinVersions & Reasoned) {
    return unwrap<{ minimumVersions: MinVersions; replayed: boolean }>((await api.put('/platform/ops/min-versions', body)).data);
  },
  /** Replaces the whole list: a section left out is on again. */
  async setPhoneSwitches(body: { switches: PhoneSwitch[] } & Reasoned) {
    return unwrap<{ phoneSwitches: PhoneSwitch[]; replayed: boolean }>((await api.put('/platform/ops/phone-switches', body)).data);
  },
};
