import {
  initialAppData,
  type AgendaItem,
  type AppData,
  type AppSettings,
  type DailyRecord,
  type DeletedIdsMap,
  type FocusTimerState,
  type Habit,
  type Task,
  type TimerSessionEntry,
} from '../types/app'
import { normalizeAppData } from './storage'
import {
  deleteProfilePhoto,
  deleteTimerSound,
  getProfilePhoto,
  getTimerSound,
  saveProfilePhoto,
  saveTimerSound,
} from './audioStorage'

const SUPABASE_URL = 'https://mpdumvqbibevxtfzdudl.supabase.co'
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim()

const SYNC_KEY_STORAGE = 'bismillah-kelar-sync-key'
const DEVICE_ID_STORAGE = 'bismillah-kelar-device-id'
const DEVICE_NAME_STORAGE = 'bismillah-kelar-device-name'
const LAST_SYNCED_AT_STORAGE = 'bismillah-kelar-last-synced-at'
const PENDING_PUSH_STORAGE = 'bismillah-kelar-pending-push'
const LAST_MEDIA_HASH_STORAGE = 'bismillah-kelar-last-media-hash'
const SYNC_META_SNAPSHOT_STORAGE = 'bismillah-kelar-sync-meta-v2'

export interface SyncMetadata {
  syncKey: string | null
  deviceId: string
  deviceName: string
  lastSyncedAt: string | null
  hasPendingPush: boolean
  isConfigured: boolean
}

export interface PairingSessionRow {
  session_code: string
  sync_key: string | null
  target_device_name: string | null
  status: 'pending' | 'claimed'
  expires_at: string
}

interface SyncedMediaBundle {
  profilePhotoBase64?: string | null
  profilePhotoType?: string | null
  profileUpdatedAt?: number
  customSoundBase64?: string | null
  customSoundName?: string | null
  customSoundType?: string | null
  settingsUpdatedAt?: number
}

type CloudPayloadEnvelope = AppData & {
  __syncedMedia?: SyncedMediaBundle
}

interface SyncMetaSnapshot {
  profileUpdatedAt?: number
  settingsUpdatedAt?: number
  focusTimer?: FocusTimerState
  deletedIds?: DeletedIdsMap
  taskUpdatedAt?: Record<number, number>
  habitUpdatedAt?: Record<number, number>
  agendaUpdatedAt?: Record<string, Record<number, number>>
  dailyMeta?: Record<
    string,
    {
      habitStatusUpdatedAt?: Record<number, number>
      noteUpdatedAt?: number
      statsUpdatedAt?: number
      reflectionUpdatedAt?: number
      sessionHistory?: Record<string, TimerSessionEntry>
    }
  >
}

function parseDurationMinutes(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function getLocalDateKey(timestamp: number = Date.now()): string {
  const date = new Date(timestamp)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function getStartOfTodayMs(): number {
  const now = new Date()
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
}

function isTimerFromPreviousDay(timer?: FocusTimerState): boolean {
  if (!timer) return false
  if (timer.status === 'running') return false
  const ts = timer.updatedAt ?? 0
  if (ts <= 0) {
    return timer.mode === 'break'
  }
  return getLocalDateKey(ts) < getLocalDateKey()
}

function normalizeStaleTimer(
  timer: FocusTimerState | undefined,
  settings: AppSettings,
): FocusTimerState | undefined {
  if (!timer) return undefined
  if (!isTimerFromPreviousDay(timer)) return timer

  const focusMinutes = parseDurationMinutes(settings.focusDuration, 25)
  return {
    mode: 'focus',
    status: 'idle',
    endsAt: null,
    remainingSeconds: focusMinutes * 60,
    sessionMinutes: focusMinutes,
    sessionId: undefined,
    updatedAt: getStartOfTodayMs(),
  }
}

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY)
}

function getHeaders(extra?: Record<string, string>) {
  return {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
    ...extra,
  }
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs: number = 25_000,
): Promise<Response> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(
        'Koneksi ke server Supabase lambat/timeout. Pastikan proyek Supabase aktif & internet stabil.',
      )
    }
    throw err
  } finally {
    window.clearTimeout(timer)
  }
}

function generateSecureCode(length: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const array = new Uint8Array(length)
  crypto.getRandomValues(array)
  return Array.from(array, (byte) => chars[byte % chars.length]).join('')
}

export function detectDeviceName(): string {
  const existing = localStorage.getItem(DEVICE_NAME_STORAGE)
  if (existing) return existing

  const ua = navigator.userAgent
  let label = 'Perangkat Web'

  if (/Android/i.test(ua)) label = 'HP Android'
  else if (/iPhone|iPad/i.test(ua)) label = 'iPhone / iPad'
  else if (/Windows/i.test(ua)) label = 'Laptop Windows'
  else if (/Macintosh/i.test(ua)) label = 'MacBook / Mac'
  else if (/Linux/i.test(ua)) label = 'Laptop Linux'

  localStorage.setItem(DEVICE_NAME_STORAGE, label)
  return label
}

export function getOrCreateDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_STORAGE)
  if (!id) {
    id = `DEV-${generateSecureCode(10)}`
    localStorage.setItem(DEVICE_ID_STORAGE, id)
  }
  return id
}

export function getSyncMetadata(): SyncMetadata {
  return {
    syncKey: localStorage.getItem(SYNC_KEY_STORAGE),
    deviceId: getOrCreateDeviceId(),
    deviceName: detectDeviceName(),
    lastSyncedAt: localStorage.getItem(LAST_SYNCED_AT_STORAGE),
    hasPendingPush: localStorage.getItem(PENDING_PUSH_STORAGE) === 'true',
    isConfigured: isSupabaseConfigured(),
  }
}

export function setSyncKey(key: string | null) {
  if (key) {
    localStorage.setItem(SYNC_KEY_STORAGE, key.trim().toUpperCase())
  } else {
    localStorage.removeItem(SYNC_KEY_STORAGE)
    localStorage.removeItem(LAST_SYNCED_AT_STORAGE)
    localStorage.removeItem(PENDING_PUSH_STORAGE)
    localStorage.removeItem(LAST_MEDIA_HASH_STORAGE)
  }
}

export function ensureSyncKey(): string {
  const existing = localStorage.getItem(SYNC_KEY_STORAGE)
  if (existing) return existing

  const newKey = `BK-${generateSecureCode(4)}-${generateSecureCode(4)}-${generateSecureCode(4)}`
  setSyncKey(newKey)
  return newKey
}

export function markPendingLocalChange() {
  if (!localStorage.getItem(SYNC_KEY_STORAGE)) return
  localStorage.setItem(PENDING_PUSH_STORAGE, 'true')
}

function readSyncMetaSnapshot(): SyncMetaSnapshot {
  try {
    const raw = localStorage.getItem(SYNC_META_SNAPSHOT_STORAGE)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as SyncMetaSnapshot) : {}
  } catch {
    return {}
  }
}

export function saveSyncMetaSnapshot(data: AppData) {
  try {
    const taskUpdatedAt: Record<number, number> = {}
    for (const task of data.tasks) {
      if (typeof task.updatedAt === 'number') {
        taskUpdatedAt[task.id] = task.updatedAt
      }
    }

    const habitUpdatedAt: Record<number, number> = {}
    for (const habit of data.habits) {
      if (typeof habit.updatedAt === 'number') {
        habitUpdatedAt[habit.id] = habit.updatedAt
      }
    }

    const agendaUpdatedAt: Record<string, Record<number, number>> = {}
    for (const [date, items] of Object.entries(data.agenda ?? {})) {
      const perDate: Record<number, number> = {}
      for (const item of items) {
        if (typeof item.updatedAt === 'number') {
          perDate[item.id] = item.updatedAt
        }
      }
      if (Object.keys(perDate).length > 0) {
        agendaUpdatedAt[date] = perDate
      }
    }

    const dailyMeta: SyncMetaSnapshot['dailyMeta'] = {}
    for (const [date, record] of Object.entries(data.dailyRecords ?? {})) {
      dailyMeta[date] = {
        habitStatusUpdatedAt: record.habitStatusUpdatedAt,
        noteUpdatedAt: record.noteUpdatedAt,
        statsUpdatedAt: record.statsUpdatedAt,
        reflectionUpdatedAt: record.reflectionUpdatedAt,
        sessionHistory: record.sessionHistory,
      }
    }

    const snapshot: SyncMetaSnapshot = {
      profileUpdatedAt: data.profile.updatedAt,
      settingsUpdatedAt: data.settingsUpdatedAt,
      focusTimer: data.focusTimer,
      deletedIds: data.deletedIds,
      taskUpdatedAt,
      habitUpdatedAt,
      agendaUpdatedAt,
      dailyMeta,
    }

    localStorage.setItem(SYNC_META_SNAPSHOT_STORAGE, JSON.stringify(snapshot))
  } catch {
    // Abaikan jika penyimpanan penuh
  }
}

function sanitizeFocusTimer(raw: unknown): FocusTimerState | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const timer = raw as Partial<FocusTimerState>
  if (
    (timer.mode !== 'focus' && timer.mode !== 'break') ||
    !['idle', 'running', 'paused'].includes(timer.status ?? '') ||
    typeof timer.remainingSeconds !== 'number'
  ) {
    return undefined
  }

  return {
    mode: timer.mode,
    status: timer.status as FocusTimerState['status'],
    endsAt: typeof timer.endsAt === 'number' ? timer.endsAt : null,
    remainingSeconds: Math.max(0, timer.remainingSeconds),
    sessionMinutes:
      typeof timer.sessionMinutes === 'number' && timer.sessionMinutes > 0
        ? timer.sessionMinutes
        : timer.mode === 'focus'
          ? 25
          : 5,
    sessionId: typeof timer.sessionId === 'string' ? timer.sessionId : undefined,
    updatedAt: typeof timer.updatedAt === 'number' ? timer.updatedAt : 0,
  }
}

function trimDeletedRecord(
  record?: Record<string, number>,
  maxEntries = 250,
): Record<string, number> | undefined {
  if (!record) return undefined
  const entries = Object.entries(record).filter(
    ([, ts]) => typeof ts === 'number' && Number.isFinite(ts),
  )
  if (entries.length === 0) return undefined
  entries.sort((a, b) => b[1] - a[1])
  return Object.fromEntries(entries.slice(0, maxEntries))
}

function sanitizeDeletedIds(raw?: DeletedIdsMap): DeletedIdsMap | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const tasks = trimDeletedRecord(raw.tasks)
  const habits = trimDeletedRecord(raw.habits)
  const agenda = trimDeletedRecord(raw.agenda)
  if (!tasks && !habits && !agenda) return undefined
  return { tasks, habits, agenda }
}

// Memastikan metadata sinkronisasi (timestamp per item, riwayat sesi, timer, & tombstone) tetap utuh
export function normalizeAppDataWithSyncMeta(
  raw: AppData,
  useLocalSnapshotFallback: boolean = false,
): AppData {
  const base = normalizeAppData(raw)
  const snapshot = useLocalSnapshotFallback ? readSyncMetaSnapshot() : {}

  const rawTasksById = new Map<number, Task>()
  for (const t of raw.tasks ?? []) {
    rawTasksById.set(t.id, t)
  }

  const tasks: Task[] = base.tasks.map((task) => {
    const updatedAt =
      rawTasksById.get(task.id)?.updatedAt ??
      snapshot.taskUpdatedAt?.[task.id]
    return typeof updatedAt === 'number' ? { ...task, updatedAt } : task
  })

  const rawHabitsById = new Map<number, Habit>()
  for (const h of raw.habits ?? []) {
    rawHabitsById.set(h.id, h)
  }

  const habits: Habit[] = base.habits.map((habit) => {
    const updatedAt =
      rawHabitsById.get(habit.id)?.updatedAt ??
      snapshot.habitUpdatedAt?.[habit.id]
    return typeof updatedAt === 'number' ? { ...habit, updatedAt } : habit
  })

  const agenda: Record<string, AgendaItem[]> = {}
  for (const [date, items] of Object.entries(base.agenda ?? {})) {
    const rawItemsById = new Map<number, AgendaItem>()
    for (const item of raw.agenda?.[date] ?? []) {
      rawItemsById.set(item.id, item)
    }

    agenda[date] = items.map((item) => {
      const updatedAt =
        rawItemsById.get(item.id)?.updatedAt ??
        snapshot.agendaUpdatedAt?.[date]?.[item.id]
      return typeof updatedAt === 'number' ? { ...item, updatedAt } : item
    })
  }

  const dailyRecords: Record<string, DailyRecord> = {}
  const allRecordDates = new Set<string>([
    ...Object.keys(base.dailyRecords ?? {}),
    ...Object.keys(raw.dailyRecords ?? {}),
  ])

  for (const date of allRecordDates) {
    const baseRec = base.dailyRecords[date] ?? {
      habitStatus: {},
      note: '',
      focusSessions: 0,
      focusMinutes: 0,
    }
    const rawRec = raw.dailyRecords?.[date]
    const snapRec = snapshot.dailyMeta?.[date]

    const sessionHistory =
      rawRec?.sessionHistory ?? snapRec?.sessionHistory

    const historyValues = Object.values(sessionHistory ?? {})
    const historyFocusCount = historyValues.filter(
      (s) => s.mode === 'focus',
    ).length
    const historyFocusMinutes = historyValues
      .filter((s) => s.mode === 'focus')
      .reduce((acc, s) => acc + (s.minutes || 0), 0)
    const historyBreakCount = historyValues.filter(
      (s) => s.mode === 'break',
    ).length

    const focusSessions = Math.max(
      baseRec.focusSessions ?? 0,
      rawRec?.focusSessions ?? 0,
      historyFocusCount,
    )
    const focusMinutes = Math.max(
      baseRec.focusMinutes ?? 0,
      rawRec?.focusMinutes ?? 0,
      historyFocusMinutes,
    )
    const breakSessions = Math.max(
      baseRec.breakSessions ?? 0,
      rawRec?.breakSessions ?? 0,
      historyBreakCount,
    )

    dailyRecords[date] = {
      ...baseRec,
      habitStatusUpdatedAt:
        rawRec?.habitStatusUpdatedAt ?? snapRec?.habitStatusUpdatedAt,
      noteUpdatedAt: rawRec?.noteUpdatedAt ?? snapRec?.noteUpdatedAt,
      focusSessions,
      focusMinutes,
      breakSessions,
      statsUpdatedAt: rawRec?.statsUpdatedAt ?? snapRec?.statsUpdatedAt,
      sessionHistory,
      reflectionUpdatedAt:
        rawRec?.reflectionUpdatedAt ?? snapRec?.reflectionUpdatedAt,
    }
  }

  const profileUpdatedAt =
    raw.profile?.updatedAt ?? snapshot.profileUpdatedAt
  const settingsUpdatedAt =
    raw.settingsUpdatedAt ?? snapshot.settingsUpdatedAt
  const focusTimer = sanitizeFocusTimer(
    raw.focusTimer ?? snapshot.focusTimer,
  )
  const deletedIds = sanitizeDeletedIds(
    raw.deletedIds ?? snapshot.deletedIds,
  )

  return {
    ...base,
    profile: {
      ...base.profile,
      ...(typeof profileUpdatedAt === 'number'
        ? { updatedAt: profileUpdatedAt }
        : {}),
    },
    tasks,
    habits,
    agenda,
    dailyRecords,
    ...(typeof settingsUpdatedAt === 'number' ? { settingsUpdatedAt } : {}),
    ...(focusTimer ? { focusTimer } : {}),
    ...(deletedIds ? { deletedIds } : {}),
  }
}

function mergeDeletedMaps(
  localMap?: Record<string, number>,
  remoteMap?: Record<string, number>,
): Record<string, number> | undefined {
  const merged: Record<string, number> = {}
  for (const [k, v] of Object.entries(localMap ?? {})) {
    if (typeof v === 'number') merged[k] = v
  }
  for (const [k, v] of Object.entries(remoteMap ?? {})) {
    if (typeof v === 'number') {
      merged[k] = Math.max(merged[k] ?? 0, v)
    }
  }
  return trimDeletedRecord(merged)
}

function mergeSettings(
  local: AppSettings,
  remote: AppSettings,
  lSetTs: number,
  rSetTs: number,
): AppSettings {
  if (rSetTs > lSetTs) return remote
  if (lSetTs > rSetTs) return local

  const def = initialAppData.settings
  return {
    focusDuration:
      remote.focusDuration !== def.focusDuration &&
      local.focusDuration === def.focusDuration
        ? remote.focusDuration
        : local.focusDuration,
    breakDuration:
      remote.breakDuration !== def.breakDuration &&
      local.breakDuration === def.breakDuration
        ? remote.breakDuration
        : local.breakDuration,
    dailyTarget:
      remote.dailyTarget !== def.dailyTarget &&
      local.dailyTarget === def.dailyTarget
        ? remote.dailyTarget
        : local.dailyTarget,
    greeting:
      remote.greeting !== def.greeting && local.greeting === def.greeting
        ? remote.greeting
        : local.greeting,
    soundVolume:
      remote.soundVolume !== def.soundVolume &&
      local.soundVolume === def.soundVolume
        ? remote.soundVolume
        : local.soundVolume,
    notifications: {
      daily:
        remote.notifications.daily !== def.notifications.daily &&
        local.notifications.daily === def.notifications.daily
          ? remote.notifications.daily
          : local.notifications.daily,
      deadline:
        remote.notifications.deadline !== def.notifications.deadline &&
        local.notifications.deadline === def.notifications.deadline
          ? remote.notifications.deadline
          : local.notifications.deadline,
      focus:
        remote.notifications.focus !== def.notifications.focus &&
        local.notifications.focus === def.notifications.focus
          ? remote.notifications.focus
          : local.notifications.focus,
      reflection:
        remote.notifications.reflection !== def.notifications.reflection &&
        local.notifications.reflection === def.notifications.reflection
          ? remote.notifications.reflection
          : local.notifications.reflection,
      habits:
        remote.notifications.habits !== def.notifications.habits &&
        local.notifications.habits === def.notifications.habits
          ? remote.notifications.habits
          : local.notifications.habits,
    },
  }
}

function mergeDailyRecord(local: DailyRecord, remote: DailyRecord): DailyRecord {
  const habitIds = new Set<number>([
    ...Object.keys(local.habitStatus ?? {}).map(Number),
    ...Object.keys(remote.habitStatus ?? {}).map(Number),
    ...Object.keys(local.habitStatusUpdatedAt ?? {}).map(Number),
    ...Object.keys(remote.habitStatusUpdatedAt ?? {}).map(Number),
  ])

  const habitStatus: Record<number, boolean> = {}
  const habitStatusUpdatedAt: Record<number, number> = {}

  for (const hid of habitIds) {
    if (!Number.isFinite(hid)) continue
    const lTs = local.habitStatusUpdatedAt?.[hid] ?? 0
    const rTs = remote.habitStatusUpdatedAt?.[hid] ?? 0

    if (rTs > lTs) {
      habitStatus[hid] = Boolean(remote.habitStatus?.[hid])
      habitStatusUpdatedAt[hid] = rTs
    } else if (lTs > rTs) {
      habitStatus[hid] = Boolean(local.habitStatus?.[hid])
      habitStatusUpdatedAt[hid] = lTs
    } else {
      habitStatus[hid] = Boolean(
        local.habitStatus?.[hid] || remote.habitStatus?.[hid],
      )
      if (lTs > 0) habitStatusUpdatedAt[hid] = lTs
    }
  }

  const lNoteTs = local.noteUpdatedAt ?? 0
  const rNoteTs = remote.noteUpdatedAt ?? 0
  let note = local.note ?? ''
  let noteUpdatedAt = Math.max(lNoteTs, rNoteTs) || undefined

  if (rNoteTs > lNoteTs) {
    note = remote.note ?? ''
  } else if (lNoteTs > rNoteTs) {
    note = local.note ?? ''
  } else {
    note = remote.note?.trim() ? remote.note : (local.note ?? '')
  }

  const mergedHistory: Record<string, TimerSessionEntry> = {
    ...(local.sessionHistory ?? {}),
    ...(remote.sessionHistory ?? {}),
  }

  const localHistoryEntries = Object.values(local.sessionHistory ?? {})
  const remoteHistoryEntries = Object.values(remote.sessionHistory ?? {})
  const mergedHistoryEntries = Object.values(mergedHistory)

  const localHistoryFocus = localHistoryEntries.filter(
    (s) => s.mode === 'focus',
  ).length
  const remoteHistoryFocus = remoteHistoryEntries.filter(
    (s) => s.mode === 'focus',
  ).length
  const mergedHistoryFocus = mergedHistoryEntries.filter(
    (s) => s.mode === 'focus',
  ).length

  const localHistoryMinutes = localHistoryEntries
    .filter((s) => s.mode === 'focus')
    .reduce((sum, s) => sum + (s.minutes || 0), 0)
  const remoteHistoryMinutes = remoteHistoryEntries
    .filter((s) => s.mode === 'focus')
    .reduce((sum, s) => sum + (s.minutes || 0), 0)
  const mergedHistoryMinutes = mergedHistoryEntries
    .filter((s) => s.mode === 'focus')
    .reduce((sum, s) => sum + (s.minutes || 0), 0)

  const localHistoryBreak = localHistoryEntries.filter(
    (s) => s.mode === 'break',
  ).length
  const remoteHistoryBreak = remoteHistoryEntries.filter(
    (s) => s.mode === 'break',
  ).length
  const mergedHistoryBreak = mergedHistoryEntries.filter(
    (s) => s.mode === 'break',
  ).length

  const localLegacyFocus = Math.max(
    0,
    (local.focusSessions ?? 0) - localHistoryFocus,
  )
  const remoteLegacyFocus = Math.max(
    0,
    (remote.focusSessions ?? 0) - remoteHistoryFocus,
  )

  const localLegacyMinutes = Math.max(
    0,
    (local.focusMinutes ?? 0) - localHistoryMinutes,
  )
  const remoteLegacyMinutes = Math.max(
    0,
    (remote.focusMinutes ?? 0) - remoteHistoryMinutes,
  )

  const localLegacyBreak = Math.max(
    0,
    (local.breakSessions ?? 0) - localHistoryBreak,
  )
  const remoteLegacyBreak = Math.max(
    0,
    (remote.breakSessions ?? 0) - remoteHistoryBreak,
  )

  const focusSessions =
    Math.max(localLegacyFocus, remoteLegacyFocus) + mergedHistoryFocus
  const focusMinutes =
    Math.max(localLegacyMinutes, remoteLegacyMinutes) + mergedHistoryMinutes
  const breakSessions =
    Math.max(localLegacyBreak, remoteLegacyBreak) + mergedHistoryBreak

  const statsUpdatedAt =
    Math.max(local.statsUpdatedAt ?? 0, remote.statsUpdatedAt ?? 0) ||
    undefined

  const lRefTs = local.reflectionUpdatedAt ?? 0
  const rRefTs = remote.reflectionUpdatedAt ?? 0
  const reflection =
    rRefTs > lRefTs
      ? remote.reflection
      : lRefTs > rRefTs
        ? local.reflection
        : (remote.reflection ?? local.reflection)
  const reflectionUpdatedAt = Math.max(lRefTs, rRefTs) || undefined

  return {
    habitStatus,
    ...(Object.keys(habitStatusUpdatedAt).length > 0
      ? { habitStatusUpdatedAt }
      : {}),
    note,
    ...(noteUpdatedAt ? { noteUpdatedAt } : {}),
    focusSessions,
    focusMinutes,
    breakSessions,
    ...(statsUpdatedAt ? { statsUpdatedAt } : {}),
    ...(Object.keys(mergedHistory).length > 0
      ? { sessionHistory: mergedHistory }
      : {}),
    ...(reflection ? { reflection } : {}),
    ...(reflectionUpdatedAt ? { reflectionUpdatedAt } : {}),
  }
}

export function mergeAppData(localRaw: AppData, remoteRaw: AppData): AppData {
  const local = normalizeAppDataWithSyncMeta(localRaw)
  const remote = normalizeAppDataWithSyncMeta(remoteRaw)

  const deletedTasks = mergeDeletedMaps(
    local.deletedIds?.tasks,
    remote.deletedIds?.tasks,
  )
  const deletedHabits = mergeDeletedMaps(
    local.deletedIds?.habits,
    remote.deletedIds?.habits,
  )
  const deletedAgenda = mergeDeletedMaps(
    local.deletedIds?.agenda,
    remote.deletedIds?.agenda,
  )

  const deletedIds: DeletedIdsMap | undefined =
    deletedTasks || deletedHabits || deletedAgenda
      ? {
          ...(deletedTasks ? { tasks: deletedTasks } : {}),
          ...(deletedHabits ? { habits: deletedHabits } : {}),
          ...(deletedAgenda ? { agenda: deletedAgenda } : {}),
        }
      : undefined

  // 1. Profile
  const lProfTs = local.profile.updatedAt ?? 0
  const rProfTs = remote.profile.updatedAt ?? 0
  const localHasName = Boolean(local.profile.name.trim())
  const remoteHasName = Boolean(remote.profile.name.trim())

  let chosenProfile = local.profile
  if (rProfTs > lProfTs) {
    chosenProfile = remote.profile
  } else if (lProfTs === rProfTs && !localHasName && remoteHasName) {
    chosenProfile = remote.profile
  }
  const mergedProfileTs = Math.max(lProfTs, rProfTs)

  // 2. Tasks
  const localTaskMap = new Map<number, Task>(
    local.tasks.map((t) => [t.id, t]),
  )
  const remoteTaskMap = new Map<number, Task>(
    remote.tasks.map((t) => [t.id, t]),
  )
  const allTaskIds = new Set<number>([
    ...localTaskMap.keys(),
    ...remoteTaskMap.keys(),
  ])

  const tasks: Task[] = []
  for (const id of allTaskIds) {
    const l = localTaskMap.get(id)
    const r = remoteTaskMap.get(id)
    let winner: Task
    if (l && r) {
      const lTs = l.updatedAt ?? l.id
      const rTs = r.updatedAt ?? r.id
      if (rTs > lTs) winner = r
      else if (lTs > rTs) winner = l
      else winner = r.status === 'done' ? r : l
    } else {
      winner = (l ?? r)!
    }

    const deletedAt = deletedTasks?.[String(id)] ?? 0
    const winnerTs = winner.updatedAt ?? winner.id
    if (deletedAt > winnerTs) continue

    tasks.push(winner)
  }

  // 3. Habits
  const localHabitMap = new Map<number, Habit>(
    local.habits.map((h) => [h.id, h]),
  )
  const remoteHabitMap = new Map<number, Habit>(
    remote.habits.map((h) => [h.id, h]),
  )
  const allHabitIds = new Set<number>([
    ...localHabitMap.keys(),
    ...remoteHabitMap.keys(),
  ])

  const habits: Habit[] = []
  for (const id of allHabitIds) {
    const l = localHabitMap.get(id)
    const r = remoteHabitMap.get(id)
    let winner: Habit
    if (l && r) {
      const lTs = l.updatedAt ?? 0
      const rTs = r.updatedAt ?? 0
      winner = rTs > lTs ? r : l
    } else {
      winner = (l ?? r)!
    }

    const deletedAt = deletedHabits?.[String(id)] ?? 0
    const winnerTs = winner.updatedAt ?? 0
    if (deletedAt > winnerTs) continue

    habits.push(winner)
  }

  // 4. Agenda
  const allAgendaDates = new Set<string>([
    ...Object.keys(local.agenda ?? {}),
    ...Object.keys(remote.agenda ?? {}),
  ])
  const agenda: Record<string, AgendaItem[]> = {}
  for (const date of allAgendaDates) {
    const lMap = new Map<number, AgendaItem>(
      (local.agenda[date] ?? []).map((item) => [item.id, item]),
    )
    const rMap = new Map<number, AgendaItem>(
      (remote.agenda[date] ?? []).map((item) => [item.id, item]),
    )
    const ids = new Set<number>([...lMap.keys(), ...rMap.keys()])
    const mergedItems: AgendaItem[] = []

    for (const id of ids) {
      const l = lMap.get(id)
      const r = rMap.get(id)
      let winner: AgendaItem
      if (l && r) {
        const lTs = l.updatedAt ?? l.id
        const rTs = r.updatedAt ?? r.id
        if (rTs > lTs) winner = r
        else if (lTs > rTs) winner = l
        else winner = r.done ? r : l
      } else {
        winner = (l ?? r)!
      }

      const deletedAt = deletedAgenda?.[`${date}:${id}`] ?? 0
      const winnerTs = winner.updatedAt ?? winner.id
      if (deletedAt > winnerTs) continue

      mergedItems.push(winner)
    }

    if (mergedItems.length > 0) {
      agenda[date] = mergedItems
    }
  }

  // 5. DailyRecords
  const allRecordDates = new Set<string>([
    ...Object.keys(local.dailyRecords ?? {}),
    ...Object.keys(remote.dailyRecords ?? {}),
  ])
  const dailyRecords: Record<string, DailyRecord> = {}
  for (const date of allRecordDates) {
    const l = local.dailyRecords[date]
    const r = remote.dailyRecords[date]
    if (l && r) {
      dailyRecords[date] = mergeDailyRecord(l, r)
    } else if (l || r) {
      const single = (l ?? r)!
      dailyRecords[date] = mergeDailyRecord(single, single)
    }
  }

  // 6. Settings
  const lSetTs = local.settingsUpdatedAt ?? 0
  const rSetTs = remote.settingsUpdatedAt ?? 0
  const settings = mergeSettings(
    local.settings,
    remote.settings,
    lSetTs,
    rSetTs,
  )
  const settingsUpdatedAt = Math.max(lSetTs, rSetTs) || undefined

  // 7. Focus & Break Timer (reset otomatis ke Mode Fokus jika berasal dari hari sebelumnya)
  const lTimer = normalizeStaleTimer(local.focusTimer, settings)
  const rTimer = normalizeStaleTimer(remote.focusTimer, settings)
  let rawWinningTimer: FocusTimerState | undefined
  if (lTimer && rTimer) {
    const lTimerTs = lTimer.updatedAt ?? 0
    const rTimerTs = rTimer.updatedAt ?? 0
    if (rTimerTs > lTimerTs) {
      rawWinningTimer = rTimer
    } else if (lTimerTs > rTimerTs) {
      rawWinningTimer = lTimer
    } else if (rTimer.status !== 'idle' && lTimer.status === 'idle') {
      rawWinningTimer = rTimer
    } else if (lTimer.status !== 'idle' && rTimer.status === 'idle') {
      rawWinningTimer = lTimer
    } else if (lTimer.mode === 'focus' && rTimer.mode !== 'focus') {
      rawWinningTimer = lTimer
    } else if (rTimer.mode === 'focus' && lTimer.mode !== 'focus') {
      rawWinningTimer = rTimer
    } else {
      rawWinningTimer = rSetTs >= lSetTs ? rTimer : lTimer
    }
  } else {
    rawWinningTimer = lTimer ?? rTimer
  }

  let focusTimer: FocusTimerState | undefined = rawWinningTimer
  if (focusTimer && focusTimer.status === 'idle') {
    const expectedMinutes = parseDurationMinutes(
      focusTimer.mode === 'focus'
        ? settings.focusDuration
        : settings.breakDuration,
      focusTimer.mode === 'focus' ? 25 : 5,
    )
    if (
      focusTimer.sessionMinutes !== expectedMinutes ||
      focusTimer.remainingSeconds !== expectedMinutes * 60
    ) {
      focusTimer = {
        ...focusTimer,
        sessionMinutes: expectedMinutes,
        remainingSeconds: expectedMinutes * 60,
      }
    }
  }

  return {
    profile: {
      ...chosenProfile,
      ...(mergedProfileTs > 0 ? { updatedAt: mergedProfileTs } : {}),
    },
    tasks,
    agenda,
    habits,
    dailyRecords,
    settings,
    ...(settingsUpdatedAt ? { settingsUpdatedAt } : {}),
    ...(focusTimer ? { focusTimer } : {}),
    ...(deletedIds ? { deletedIds } : {}),
  }
}

export function areAppDataSyncEqual(aRaw: AppData, bRaw: AppData): boolean {
  const a = normalizeAppDataWithSyncMeta(aRaw)
  const b = normalizeAppDataWithSyncMeta(bRaw)

  const canonical = (d: AppData) =>
    JSON.stringify({
      profile: {
        name: d.profile.name,
        updatedAt: d.profile.updatedAt ?? 0,
      },
      tasks: d.tasks,
      agenda: d.agenda,
      habits: d.habits,
      dailyRecords: d.dailyRecords,
      settings: d.settings,
      settingsUpdatedAt: d.settingsUpdatedAt ?? 0,
      focusTimer: d.focusTimer ?? null,
      deletedIds: d.deletedIds ?? null,
    })

  return canonical(a) === canonical(b)
}

function compressImageToDataUrl(blob: Blob, maxDim = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(blob)
    img.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        reject(new Error('Canvas tidak tersedia'))
        return
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      resolve(canvas.toDataURL('image/jpeg', 0.8))
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Gagal memproses gambar'))
    }
    img.src = url
  })
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Gagal membaca file media.'))
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

async function base64ToBlob(dataUrl: string, fallbackType: string): Promise<Blob> {
  const res = await fetch(dataUrl)
  const blob = await res.blob()
  return blob.type ? blob : new Blob([blob], { type: fallbackType })
}

async function packLocalMedia(payload: AppData): Promise<SyncedMediaBundle> {
  const bundle: SyncedMediaBundle = {
    profilePhotoBase64: null,
    profilePhotoType: null,
    profileUpdatedAt: payload.profile.updatedAt ?? 0,
    customSoundBase64: null,
    customSoundName: null,
    customSoundType: null,
    settingsUpdatedAt: payload.settingsUpdatedAt ?? 0,
  }

  try {
    const photoBlob = await getProfilePhoto()
    if (photoBlob) {
      bundle.profilePhotoBase64 = await compressImageToDataUrl(photoBlob, 256)
      bundle.profilePhotoType = 'image/jpeg'
    }
  } catch {
    // Abaikan jika foto gagal dikompresi
  }

  try {
    const soundRecord = await getTimerSound()
    if (soundRecord?.blob && soundRecord.blob.size <= 1.5 * 1024 * 1024) {
      bundle.customSoundBase64 = await blobToBase64(soundRecord.blob)
      bundle.customSoundName = soundRecord.name
      bundle.customSoundType = soundRecord.blob.type || 'audio/mpeg'
    }
  } catch {
    // Abaikan jika audio gagal dibaca
  }

  return bundle
}

async function unpackRemoteMedia(
  bundle: SyncedMediaBundle | undefined,
  localData: AppData,
  remoteData: AppData,
): Promise<boolean> {
  if (!bundle) return false
  let photoUpdated = false

  const localProfileTs = localData.profile.updatedAt ?? 0
  const remoteProfileTs =
    bundle.profileUpdatedAt ?? remoteData.profile.updatedAt ?? 0
  const localPhoto = await getProfilePhoto().catch(() => null)

  const shouldApplyRemotePhoto =
    remoteProfileTs > localProfileTs ||
    (!localPhoto && Boolean(bundle.profilePhotoBase64))

  if (shouldApplyRemotePhoto) {
    try {
      if (bundle.profilePhotoBase64) {
        const photoBlob = await base64ToBlob(
          bundle.profilePhotoBase64,
          bundle.profilePhotoType || 'image/jpeg',
        )
        const photoFile = new File([photoBlob], 'synced-profile-photo.jpg', {
          type: bundle.profilePhotoType || 'image/jpeg',
        })
        await saveProfilePhoto(photoFile)
        photoUpdated = true
      } else if (
        bundle.profilePhotoBase64 === null &&
        remoteData.profile.photo === null &&
        localPhoto
      ) {
        await deleteProfilePhoto()
        photoUpdated = true
      }
    } catch {
      // Abaikan jika gagal menyimpan foto ke IndexedDB
    }
  }

  const localSettingsTs = localData.settingsUpdatedAt ?? 0
  const remoteSettingsTs =
    bundle.settingsUpdatedAt ?? remoteData.settingsUpdatedAt ?? 0

  if (remoteSettingsTs >= localSettingsTs) {
    try {
      if (bundle.customSoundBase64 && bundle.customSoundName) {
        const soundBlob = await base64ToBlob(
          bundle.customSoundBase64,
          bundle.customSoundType || 'audio/mpeg',
        )
        const file = new File([soundBlob], bundle.customSoundName, {
          type: bundle.customSoundType || 'audio/mpeg',
        })
        await saveTimerSound(file)
      } else if (bundle.customSoundBase64 === null) {
        await deleteTimerSound()
      }
    } catch {
      // Abaikan jika gagal menyimpan MP3 ke IndexedDB
    }
  }

  return photoUpdated
}

export async function createDynamicPairingSession(
  currentData?: AppData,
): Promise<{
  sessionCode: string
  expiresAt: number
}> {
  if (!isSupabaseConfigured()) {
    throw new Error(
      'Variabel VITE_SUPABASE_ANON_KEY belum terbaca. Periksa pengaturan Vercel.',
    )
  }

  const existingSyncKey = localStorage.getItem(SYNC_KEY_STORAGE)
  if (existingSyncKey && currentData) {
    await syncBidirectionalWithCloud(existingSyncKey, currentData).catch(
      () => {},
    )
  }

  const sessionCode = `PAIR-${generateSecureCode(6)}`
  const expiresAtMs = Date.now() + 60_000
  const expiresAtIso = new Date(expiresAtMs).toISOString()

  const response = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/pairing_sessions`,
    {
      method: 'POST',
      headers: getHeaders({ Prefer: 'return=minimal' }),
      body: JSON.stringify({
        session_code: sessionCode,
        sync_key: existingSyncKey || null,
        target_device_name: detectDeviceName(),
        status: 'pending',
        expires_at: expiresAtIso,
      }),
    },
    20_000,
  )

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(
      `Supabase error (${response.status}): ${detail || 'Tabel pairing_sessions belum siap.'}`,
    )
  }

  return { sessionCode, expiresAt: expiresAtMs }
}

export async function pollPairingSession(
  sessionCode: string,
): Promise<PairingSessionRow | null> {
  if (!isSupabaseConfigured()) return null

  const response = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/pairing_sessions?session_code=eq.${encodeURIComponent(
      sessionCode,
    )}&select=*`,
    {
      method: 'GET',
      headers: getHeaders(),
    },
    10_000,
  ).catch(() => null)

  if (!response || !response.ok) return null
  const rows = (await response.json()) as PairingSessionRow[]
  return rows[0] ?? null
}

export async function deletePairingSession(sessionCode: string): Promise<void> {
  if (!isSupabaseConfigured()) return
  await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/pairing_sessions?session_code=eq.${encodeURIComponent(
      sessionCode,
    )}`,
    {
      method: 'DELETE',
      headers: getHeaders(),
    },
    8_000,
  ).catch(() => {})
}

export async function approvePairingSession(
  rawScannedCode: string,
  currentData: AppData,
): Promise<{
  syncKey: string
  targetDevice: string
  mergedData: AppData
  mediaUpdated: boolean
}> {
  if (!isSupabaseConfigured()) {
    throw new Error('Konfigurasi Supabase belum diisi.')
  }

  const cleaned = rawScannedCode.trim().toUpperCase()
  const sessionCode = cleaned.startsWith('PAIR-')
    ? cleaned
    : `PAIR-${cleaned}`

  const session = await pollPairingSession(sessionCode)
  if (!session) {
    throw new Error('Kode QR tidak ditemukan atau sudah kedaluwarsa.')
  }

  if (session.status !== 'pending') {
    throw new Error('Kode QR ini sudah pernah digunakan.')
  }

  if (new Date(session.expires_at).getTime() <= Date.now()) {
    await deletePairingSession(sessionCode)
    throw new Error('Kode QR sudah kedaluwarsa (melewati 60 detik).')
  }

  const localExistingKey = localStorage.getItem(SYNC_KEY_STORAGE)
  const activeSyncKey =
    session.sync_key || localExistingKey || ensureSyncKey()
  setSyncKey(activeSyncKey)

  let mergedData = normalizeAppDataWithSyncMeta(currentData, true)
  let mediaUpdated = false

  if (session.sync_key) {
    const targetCloud = await pullDataFromCloud(
      session.sync_key,
      true,
      mergedData,
    ).catch(() => null)
    if (targetCloud?.payload) {
      mergedData = mergeAppData(mergedData, targetCloud.payload)
      mediaUpdated = mediaUpdated || targetCloud.mediaUpdated
    }
  }

  if (localExistingKey && localExistingKey !== session.sync_key) {
    const localCloud = await pullDataFromCloud(
      localExistingKey,
      true,
      mergedData,
    ).catch(() => null)
    if (localCloud?.payload) {
      mergedData = mergeAppData(mergedData, localCloud.payload)
      mediaUpdated = mediaUpdated || localCloud.mediaUpdated
    }
  }

  await pushDataToCloud(activeSyncKey, mergedData)

  const patchRes = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/pairing_sessions?session_code=eq.${encodeURIComponent(
      sessionCode,
    )}`,
    {
      method: 'PATCH',
      headers: getHeaders({ Prefer: 'return=minimal' }),
      body: JSON.stringify({
        sync_key: activeSyncKey,
        status: 'claimed',
      }),
    },
    15_000,
  )

  if (!patchRes.ok) {
    throw new Error('Gagal menautkan perangkat tujuan.')
  }

  return {
    syncKey: activeSyncKey,
    targetDevice: session.target_device_name || 'Perangkat Tujuan',
    mergedData,
    mediaUpdated,
  }
}

export async function pushDataToCloud(
  syncKey: string,
  payload: AppData,
): Promise<string> {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase belum dikonfigurasi.')
  }

  const cleanPayload = normalizeAppDataWithSyncMeta(payload)
  const nowIso = new Date().toISOString()
  const mediaBundle = await packLocalMedia(cleanPayload)
  const envelope: CloudPayloadEnvelope = {
    ...cleanPayload,
    __syncedMedia: mediaBundle,
  }

  const response = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/user_sync_data`,
    {
      method: 'POST',
      headers: getHeaders({
        Prefer: 'resolution=merge-duplicates,return=minimal',
      }),
      body: JSON.stringify({
        sync_key: syncKey,
        payload: envelope,
        updated_at: nowIso,
        updated_by_device: detectDeviceName(),
      }),
    },
    25_000,
  )

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`Gagal mengunggah (${response.status}): ${detail}`)
  }

  saveSyncMetaSnapshot(cleanPayload)
  localStorage.setItem(LAST_SYNCED_AT_STORAGE, nowIso)
  localStorage.removeItem(PENDING_PUSH_STORAGE)
  return nowIso
}

export async function pullDataFromCloud(
  syncKey: string,
  force: boolean = false,
  localDataForMedia?: AppData,
): Promise<{
  payload: AppData
  updatedAt: string
  mediaUpdated: boolean
} | null> {
  if (!isSupabaseConfigured()) return null

  const response = await fetchWithTimeout(
    `${SUPABASE_URL}/rest/v1/user_sync_data?sync_key=eq.${encodeURIComponent(
      syncKey,
    )}&select=payload,updated_at`,
    {
      method: 'GET',
      headers: getHeaders(),
    },
    25_000,
  )

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`Gagal mengambil data (${response.status}): ${detail}`)
  }

  const rows = (await response.json()) as {
    payload: CloudPayloadEnvelope
    updated_at: string
  }[]

  if (!rows[0]) return null

  const lastLocalSync = localStorage.getItem(LAST_SYNCED_AT_STORAGE)
  if (!force && lastLocalSync && rows[0].updated_at <= lastLocalSync) {
    return null
  }

  const { __syncedMedia, ...rawRemoteData } = rows[0].payload
  const cleanRemoteData = normalizeAppDataWithSyncMeta(rawRemoteData as AppData)
  const mediaUpdated = localDataForMedia
    ? await unpackRemoteMedia(
        __syncedMedia,
        localDataForMedia,
        cleanRemoteData,
      )
    : false

  localStorage.setItem(LAST_SYNCED_AT_STORAGE, rows[0].updated_at)

  return {
    payload: cleanRemoteData,
    updatedAt: rows[0].updated_at,
    mediaUpdated,
  }
}

export async function syncBidirectionalWithCloud(
  syncKey: string,
  localData: AppData,
): Promise<{
  mergedData: AppData
  localChanged: boolean
  cloudUpdated: boolean
  mediaUpdated: boolean
}> {
  const normalizedLocalBase = normalizeAppDataWithSyncMeta(localData, true)
  const normalizedLocalTimer = normalizeStaleTimer(
    normalizedLocalBase.focusTimer,
    normalizedLocalBase.settings,
  )
  const normalizedLocal: AppData = {
    ...normalizedLocalBase,
    ...(normalizedLocalTimer ? { focusTimer: normalizedLocalTimer } : {}),
  }

  const remote = await pullDataFromCloud(syncKey, true, normalizedLocal)

  if (!remote) {
    await pushDataToCloud(syncKey, normalizedLocal)
    return {
      mergedData: normalizedLocal,
      localChanged: false,
      cloudUpdated: true,
      mediaUpdated: false,
    }
  }

  const mergedData = mergeAppData(normalizedLocal, remote.payload)
  const localChanged = !areAppDataSyncEqual(mergedData, normalizedLocal)
  const cloudNeedsUpdate = !areAppDataSyncEqual(mergedData, remote.payload)

  if (cloudNeedsUpdate) {
    await pushDataToCloud(syncKey, mergedData)
  } else {
    saveSyncMetaSnapshot(mergedData)
    localStorage.setItem(LAST_SYNCED_AT_STORAGE, remote.updatedAt)
    localStorage.removeItem(PENDING_PUSH_STORAGE)
  }

  return {
    mergedData,
    localChanged,
    cloudUpdated: cloudNeedsUpdate,
    mediaUpdated: remote.mediaUpdated,
  }
}