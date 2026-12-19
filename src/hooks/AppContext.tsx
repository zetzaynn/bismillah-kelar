import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import {
  type AppData,
  type UserProfile,
  type Task,
  type AgendaItem,
  type Habit,
  type AppSettings,
  type DailyRecord,
  type FocusTimerState,
  type TimerSessionEntry,
} from '../types/app'

import {
  getAppData,
  saveAppData,
} from '../lib/storage'

import {
  primeTimerEndSound,
  playTimerEndSound,
  stopTimerEndSound,
  startBackgroundTimerKeepAlive,
  pauseBackgroundTimerKeepAlive,
  stopBackgroundTimerKeepAlive,
  syncTimerMediaSession,
  saveProfilePhoto,
  getProfilePhoto,
  deleteProfilePhoto,
} from '../lib/audioStorage'

import {
  getSyncMetadata,
  markPendingLocalChange,
  normalizeAppDataWithSyncMeta,
  saveSyncMetaSnapshot,
  syncBidirectionalWithCloud,
} from '../lib/cloudSync'

const FOCUS_TIMER_STORAGE_KEY = 'bismillah-kelar-focus-timer'
const SENT_REMINDERS_STORAGE_KEY = 'bismillah-kelar-sent-reminders'
const TIMER_NOTIFICATION_TAG = 'bismillah-kelar-timer'

const ALLOWED_PROFILE_PHOTO_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
]

type StoredFocusTimer = FocusTimerState & {
  dateKey?: string
}

function getMinutes(value: string, fallback: number) {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

function formatDateKey(timestamp: number = Date.now()) {
  const date = new Date(timestamp)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

function getStartOfTodayMs() {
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
  return formatDateKey(ts) < formatDateKey()
}

function createSessionId(timestamp: number = Date.now()) {
  return `SES-${timestamp}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`
}

function getDefaultFocusTimer(
  focusDuration: string,
  updatedAt: number = 0,
): FocusTimerState {
  const defaultMinutes = getMinutes(focusDuration, 25)

  return {
    mode: 'focus',
    status: 'idle',
    endsAt: null,
    remainingSeconds: defaultMinutes * 60,
    sessionMinutes: defaultMinutes,
    updatedAt,
  }
}

function getInitialFocusTimer(
  focusDuration: string,
  syncedTimer?: FocusTimerState,
): FocusTimerState {
  const defaultTimer = getDefaultFocusTimer(focusDuration, getStartOfTodayMs())
  const todayKey = formatDateKey()

  let localTimer: FocusTimerState = defaultTimer

  try {
    const saved = localStorage.getItem(FOCUS_TIMER_STORAGE_KEY)

    if (saved) {
      const parsed = JSON.parse(saved) as Partial<StoredFocusTimer>

      if (
        (parsed.mode === 'focus' || parsed.mode === 'break') &&
        ['idle', 'running', 'paused'].includes(parsed.status ?? '') &&
        typeof parsed.remainingSeconds === 'number' &&
        (parsed.dateKey === todayKey || parsed.status === 'running') &&
        (parsed.status !== 'running' || typeof parsed.endsAt === 'number')
      ) {
        const parsedMinutes =
          typeof parsed.sessionMinutes === 'number' &&
          parsed.sessionMinutes > 0
            ? parsed.sessionMinutes
            : defaultTimer.sessionMinutes

        const effectiveMinutes =
          parsed.status === 'idle' && parsed.mode === 'focus'
            ? defaultTimer.sessionMinutes
            : parsedMinutes

        const effectiveRemaining =
          parsed.status === 'idle' && parsed.mode === 'focus'
            ? defaultTimer.remainingSeconds
            : Math.max(0, parsed.remainingSeconds)

        const candidate: FocusTimerState = {
          mode: parsed.mode,
          status: parsed.status as FocusTimerState['status'],
          endsAt:
            typeof parsed.endsAt === 'number' ? parsed.endsAt : null,
          remainingSeconds: effectiveRemaining,
          sessionMinutes: effectiveMinutes,
          sessionId:
            typeof parsed.sessionId === 'string'
              ? parsed.sessionId
              : undefined,
          updatedAt:
            typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
        }

        if (!isTimerFromPreviousDay(candidate)) {
          localTimer = candidate
        }
      }
    }
  } catch {
    localTimer = defaultTimer
  }

  if (
    syncedTimer &&
    !isTimerFromPreviousDay(syncedTimer) &&
    (syncedTimer.updatedAt ?? 0) >= (localTimer.updatedAt ?? 0)
  ) {
    if (
      syncedTimer.status === 'running' &&
      typeof syncedTimer.endsAt === 'number'
    ) {
      return {
        ...syncedTimer,
        remainingSeconds: Math.max(
          0,
          Math.ceil((syncedTimer.endsAt - Date.now()) / 1000),
        ),
      }
    }
    return syncedTimer
  }

  return localTimer
}

function formatTimeHHMM(date: Date) {
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}

function parseTimeToMinutes(timeStr: string): number | null {
  const match = timeStr.match(/(\d{1,2}):(\d{2})/)
  if (!match) return null

  const hours = Number(match[1])
  const minutes = Number(match[2])

  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return null
  }

  return hours * 60 + minutes
}

function getSentReminders(): Set<string> {
  try {
    const raw = localStorage.getItem(SENT_REMINDERS_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set()
  } catch {
    return new Set()
  }
}

function markReminderSent(key: string) {
  try {
    const sent = getSentReminders()
    sent.add(key)
    const trimmed = Array.from(sent).slice(-200)
    localStorage.setItem(
      SENT_REMINDERS_STORAGE_KEY,
      JSON.stringify(trimmed),
    )
  } catch {
    // Abaikan jika penyimpanan penuh.
  }
}

function getAudioContextClass() {
  if (typeof window === 'undefined') return undefined

  return (
    window.AudioContext ||
    (
      window as typeof window & {
        webkitAudioContext?: typeof AudioContext
      }
    ).webkitAudioContext
  )
}

let sharedAudioContext: AudioContext | null = null
let fallbackAudioTimeout: number | null = null
let fallbackAudioInterval: number | null = null
let fallbackPlaybackCallback: ((playing: boolean) => void) | null = null

function unlockFallbackAudioContext() {
  try {
    const AudioContextClass = getAudioContextClass()
    if (!AudioContextClass) return

    if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
      sharedAudioContext = new AudioContextClass()
    }

    if (sharedAudioContext.state === 'suspended') {
      void sharedAudioContext.resume().catch(() => {})
    }
  } catch {
    // Abaikan jika perangkat membatasi AudioContext.
  }
}

function stopTimerSound() {
  if (fallbackAudioInterval !== null) {
    window.clearInterval(fallbackAudioInterval)
    fallbackAudioInterval = null
  }

  if (fallbackAudioTimeout !== null) {
    window.clearTimeout(fallbackAudioTimeout)
    fallbackAudioTimeout = null
  }

  const callback = fallbackPlaybackCallback
  fallbackPlaybackCallback = null
  callback?.(false)
}

function playTimerSound(
  volume: number = 1,
  onPlaybackChange?: (playing: boolean) => void,
  loop: boolean = false,
) {
  try {
    stopTimerSound()

    const safeVolume = Number.isFinite(volume)
      ? Math.max(0, Math.min(1, volume))
      : 1

    if (safeVolume <= 0) {
      onPlaybackChange?.(false)
      return
    }

    const AudioContextClass = getAudioContextClass()
    if (!AudioContextClass) return

    if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
      sharedAudioContext = new AudioContextClass()
    }

    const audioContext = sharedAudioContext

    if (audioContext.state === 'suspended') {
      void audioContext.resume().catch(() => {})
    }

    fallbackPlaybackCallback = onPlaybackChange ?? null
    onPlaybackChange?.(true)

    const peakGain = 0.28 * safeVolume

    const playTone = (
      frequency: number,
      startTime: number,
      duration: number,
    ) => {
      const oscillator = audioContext.createOscillator()
      const gain = audioContext.createGain()

      oscillator.type = 'sine'
      oscillator.frequency.value = frequency

      gain.gain.setValueAtTime(0, startTime)
      gain.gain.linearRampToValueAtTime(
        peakGain,
        startTime + 0.03,
      )
      gain.gain.setValueAtTime(
        peakGain,
        startTime + duration - 0.05,
      )
      gain.gain.linearRampToValueAtTime(
        0,
        startTime + duration,
      )

      oscillator.connect(gain)
      gain.connect(audioContext.destination)

      oscillator.start(startTime)
      oscillator.stop(startTime + duration)

      oscillator.onended = () => {
        oscillator.disconnect()
        gain.disconnect()
      }
    }

    const triggerChime = () => {
      if (audioContext.state === 'closed') return
      if (audioContext.state === 'suspended') {
        void audioContext.resume().catch(() => {})
      }

      const startTime = audioContext.currentTime
      playTone(660, startTime, 0.2)
      playTone(880, startTime + 0.25, 0.25)
      playTone(1046, startTime + 0.55, 0.4)
    }

    triggerChime()

    if (loop) {
      fallbackAudioInterval = window.setInterval(triggerChime, 1600)
    } else {
      fallbackAudioTimeout = window.setTimeout(() => {
        fallbackAudioTimeout = null
        const callback = fallbackPlaybackCallback
        fallbackPlaybackCallback = null
        callback?.(false)
      }, 1100)
    }
  } catch (error) {
    stopTimerSound()
    console.warn('Suara timer tidak dapat diputar:', error)
  }
}

export function sendDeviceNotification(
  title: string,
  body: string,
  tag?: string,
  urgent: boolean = false,
): Notification | null {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    Notification.permission !== 'granted'
  ) {
    return null
  }

  const options: NotificationOptions & {
    renotify?: boolean
    vibrate?: number[]
  } = {
    body,
    tag,
    requireInteraction: urgent,
    renotify: urgent,
    vibrate: urgent ? [400, 200, 400, 200, 600] : [200, 100, 200],
  }

  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.ready
      .then((registration) => registration.showNotification(title, options))
      .catch(() => {})
  }

  try {
    return new Notification(title, options)
  } catch {
    return null
  }
}

function createUnthrottledTicker(
  endsAt: number,
  onTick: () => void,
): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }

  const mainIntervalId = window.setInterval(onTick, 250)

  const exactDelay = Math.max(0, endsAt - Date.now()) + 20
  const exactTimeoutId = window.setTimeout(onTick, exactDelay)

  let workerCleanup: (() => void) | null = null

  if (typeof Worker !== 'undefined') {
    try {
      const workerCode = `
        let timer = null;
        self.onmessage = (e) => {
          if (e.data === 'start') {
            if (timer) clearInterval(timer);
            timer = setInterval(() => self.postMessage('tick'), 250);
          } else if (e.data === 'stop') {
            if (timer) clearInterval(timer);
            timer = null;
          }
        };
      `
      const blob = new Blob([workerCode], { type: 'application/javascript' })
      const workerUrl = URL.createObjectURL(blob)
      const worker = new Worker(workerUrl)

      const teardownWorker = () => {
        try {
          worker.postMessage('stop')
          worker.terminate()
        } catch {
          // Abaikan jika worker sudah berhenti.
        }
        URL.revokeObjectURL(workerUrl)
      }

      worker.onmessage = () => {
        onTick()
      }
      worker.onerror = () => {
        teardownWorker()
        workerCleanup = null
      }
      worker.postMessage('start')

      workerCleanup = teardownWorker
    } catch {
      workerCleanup = null
    }
  }

  return () => {
    window.clearInterval(mainIntervalId)
    window.clearTimeout(exactTimeoutId)
    workerCleanup?.()
  }
}

interface AppContextType {
  data: AppData

  isOnline: boolean
  isSyncing: boolean
  syncNow: (forcePull?: boolean) => Promise<void>

  profilePhotoUrl: string | null
  updateProfile: (updates: Partial<UserProfile>) => void
  updateProfilePhoto: (file: File) => Promise<void>
  removeProfilePhoto: () => Promise<void>

  focusTimer: FocusTimerState
  startFocusTimer: () => void
  pauseFocusTimer: () => void
  resetFocusTimer: () => void

  hasActiveCompletionAlert: boolean
  stopCompletionAlert: () => void

  addTask: (task: Task) => void
  updateTask: (id: number, updates: Partial<Task>) => void
  deleteTask: (id: number) => void
  addHabit: (habit: Omit<Habit, 'id'>) => void
  updateHabit: (id: number, updates: Partial<Habit>) => void
  deleteHabit: (id: number) => void

  addAgenda: (date: string, item: AgendaItem) => void
  updateAgenda: (
    date: string,
    id: number,
    updates: Partial<AgendaItem>,
  ) => void
  deleteAgenda: (date: string, id: number) => void

  updateDailyRecord: (
    date: string,
    updates: Partial<DailyRecord>,
  ) => void

  updateSettings: (settings: Partial<AppSettings>) => void
  replaceData: (newData: AppData) => void
}

const AppContext = createContext<AppContextType | undefined>(undefined)

export function AppProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData>(() =>
    normalizeAppDataWithSyncMeta(getAppData(), true),
  )

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  )
  const [isSyncing, setIsSyncing] = useState(false)
  const isApplyingRemoteRef = useRef(false)
  const syncInFlightRef = useRef(false)
  const syncDebounceRef = useRef<number | null>(null)
  const latestDataRef = useRef<AppData>(data)
  latestDataRef.current = data

  const [profilePhotoUrl, setProfilePhotoUrl] = useState<string | null>(null)

  const profilePhotoUrlRef = useRef<string | null>(null)

  const [focusTimer, setFocusTimer] = useState<FocusTimerState>(() =>
    getInitialFocusTimer(data.settings.focusDuration, data.focusTimer),
  )

  const focusTimerRef = useRef<FocusTimerState>(focusTimer)
  focusTimerRef.current = focusTimer

  const [timerDateKey, setTimerDateKey] = useState<string>(() =>
    formatDateKey(),
  )

  const [isCompletionSoundPlaying, setIsCompletionSoundPlaying] =
    useState(false)

  const [isCompletionNotificationActive, setIsCompletionNotificationActive] =
    useState(false)

  const completedTimerRef = useRef<number | null>(null)
  const activeNotificationRef = useRef<Notification | null>(null)
  const completionPlaybackIdRef = useRef(0)
  const alarmStartingRef = useRef(false)

  const hasActiveCompletionAlert =
    isCompletionSoundPlaying || isCompletionNotificationActive

  const hasActiveCompletionAlertRef = useRef(hasActiveCompletionAlert)
  hasActiveCompletionAlertRef.current = hasActiveCompletionAlert

  const mediaControlHandlersRef = useRef({
    onPlay: () => startFocusTimer(),
    onPause: () => pauseFocusTimer(),
    onStop: () => resetFocusTimer(),
    onStopAlert: () => stopCompletionAlert(),
  })

  mediaControlHandlersRef.current = {
    onPlay: () => startFocusTimer(),
    onPause: () => pauseFocusTimer(),
    onStop: () => resetFocusTimer(),
    onStopAlert: () => stopCompletionAlert(),
  }

  async function reloadSyncedProfilePhoto() {
    try {
      const photo = await getProfilePhoto()
      if (profilePhotoUrlRef.current) {
        URL.revokeObjectURL(profilePhotoUrlRef.current)
        profilePhotoUrlRef.current = null
      }
      if (photo) {
        const url = URL.createObjectURL(photo)
        profilePhotoUrlRef.current = url
        setProfilePhotoUrl(url)
      } else {
        setProfilePhotoUrl(null)
      }
    } catch {
      // Abaikan jika gagal memuat ulang foto
    }
  }

  function applyRemoteFocusTimer(
    remoteTimer?: FocusTimerState,
    mergedSettings?: AppSettings,
    force: boolean = false,
  ) {
    if (!remoteTimer) return

    const current = focusTimerRef.current
    const activeSettings = mergedSettings ?? latestDataRef.current.settings
    const isAlertActive =
      hasActiveCompletionAlertRef.current || alarmStartingRef.current

    if (!force && isTimerFromPreviousDay(remoteTimer)) {
      if (
        !isAlertActive &&
        current.status !== 'running' &&
        isTimerFromPreviousDay(current)
      ) {
        const fresh = getDefaultFocusTimer(
          activeSettings.focusDuration,
          getStartOfTodayMs(),
        )
        focusTimerRef.current = fresh
        setTimerDateKey(formatDateKey())
        setFocusTimer(fresh)
      }
      return
    }

    const remoteTs = remoteTimer.updatedAt ?? 0
    const localTs = current.updatedAt ?? 0

    // Jangan terapkan ulang timer yang timestamp-nya sama atau lebih lama
    if (!force && remoteTs <= localTs) {
      return
    }

    if (
      remoteTimer.status === 'running' &&
      typeof remoteTimer.endsAt === 'number'
    ) {
      if (isAlertActive && remoteTimer.endsAt <= Date.now()) {
        return
      }

      if (isAlertActive && remoteTimer.sessionId !== current.sessionId) {
        stopCompletionAlert()
      }

      const remaining = Math.max(
        0,
        Math.ceil((remoteTimer.endsAt - Date.now()) / 1000),
      )

      const nextRunning: FocusTimerState = {
        ...remoteTimer,
        remainingSeconds: remaining,
      }
      focusTimerRef.current = nextRunning
      setTimerDateKey(formatDateKey())
      setFocusTimer(nextRunning)
      return
    }

    // Status 'paused' atau 'idle' dari perangkat lain
    if (remoteTimer.status === 'idle') {
      const expectedMinutes = getMinutes(
        remoteTimer.mode === 'focus'
          ? activeSettings.focusDuration
          : activeSettings.breakDuration,
        remoteTimer.mode === 'focus' ? 25 : 5,
      )

      const nextIdle: FocusTimerState = {
        ...remoteTimer,
        endsAt: null,
        sessionMinutes: expectedMinutes,
        remainingSeconds: expectedMinutes * 60,
      }

      if (typeof current.endsAt === 'number' && !isAlertActive) {
        completedTimerRef.current = current.endsAt
      }

      // Alarm hanya dihentikan secara manual oleh pengguna, bukan akibat sinkronisasi
      if (!isAlertActive) {
        stopBackgroundTimerKeepAlive(true)
      }

      focusTimerRef.current = nextIdle
      setTimerDateKey(formatDateKey())
      setFocusTimer(nextIdle)
      return
    }

    if (remoteTimer.status === 'paused' && !isAlertActive) {
      pauseBackgroundTimerKeepAlive()
    }

    const nextPaused: FocusTimerState = {
      ...remoteTimer,
      endsAt: null,
      remainingSeconds: Math.max(0, remoteTimer.remainingSeconds),
    }
    focusTimerRef.current = nextPaused
    setTimerDateKey(formatDateKey())
    setFocusTimer(nextPaused)
  }

  async function syncNow(_forcePull: boolean = false) {
    const meta = getSyncMetadata()
    if (!meta.syncKey || !meta.isConfigured || !navigator.onLine) return
    if (syncInFlightRef.current) return

    syncInFlightRef.current = true
    setIsSyncing(true)
    try {
      const currentSnapshot: AppData = {
        ...latestDataRef.current,
        focusTimer: focusTimerRef.current,
      }

      const result = await syncBidirectionalWithCloud(
        meta.syncKey,
        currentSnapshot,
      )

      if (result.mediaUpdated) {
        await reloadSyncedProfilePhoto()
      }

      if (result.localChanged) {
        applyRemoteFocusTimer(
          result.mergedData.focusTimer,
          result.mergedData.settings,
        )
        isApplyingRemoteRef.current = true
        setData({
          ...result.mergedData,
          profile: {
            ...result.mergedData.profile,
            photo: profilePhotoUrlRef.current ? 'indexeddb' : null,
          },
        })
      }
    } catch (error) {
      console.warn('Sinkronisasi tertunda (akan dicoba lagi saat online):', error)
    } finally {
      syncInFlightRef.current = false
      setIsSyncing(false)
    }
  }

  useEffect(() => {
    saveAppData(data)
    saveSyncMetaSnapshot(data)

    if (isApplyingRemoteRef.current) {
      isApplyingRemoteRef.current = false
      return
    }

    const meta = getSyncMetadata()
    if (!meta.syncKey || !meta.isConfigured) return

    markPendingLocalChange()

    if (!navigator.onLine) return

    if (syncDebounceRef.current !== null) {
      window.clearTimeout(syncDebounceRef.current)
    }

    syncDebounceRef.current = window.setTimeout(() => {
      void syncNow()
    }, 800)

    return () => {
      if (syncDebounceRef.current !== null) {
        window.clearTimeout(syncDebounceRef.current)
      }
    }
  }, [data])

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true)
      void syncNow()
    }
    const handleOffline = () => setIsOnline(false)
    const handleVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void syncNow()
      }
    }

    if (navigator.onLine) {
      void syncNow()
    }

    const pollTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void syncNow()
      }
    }, 4000)

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    document.addEventListener('visibilitychange', handleVisible)

    return () => {
      window.clearInterval(pollTimer)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      document.removeEventListener('visibilitychange', handleVisible)
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    async function loadProfilePhoto() {
      try {
        const photo = await getProfilePhoto()

        if (!photo || cancelled) return

        const url = URL.createObjectURL(photo)

        if (cancelled) {
          URL.revokeObjectURL(url)
          return
        }

        profilePhotoUrlRef.current = url
        setProfilePhotoUrl(url)

        isApplyingRemoteRef.current = true
        setData((current) => ({
          ...current,
          profile: {
            ...current.profile,
            photo: 'indexeddb',
          },
        }))
      } catch (error) {
        console.error('Gagal memuat foto profil:', error)
      }
    }

    void loadProfilePhoto()

    return () => {
      cancelled = true

      if (profilePhotoUrlRef.current) {
        URL.revokeObjectURL(profilePhotoUrlRef.current)
        profilePhotoUrlRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    try {
      const payload: StoredFocusTimer = {
        ...focusTimer,
        dateKey: timerDateKey,
      }

      localStorage.setItem(
        FOCUS_TIMER_STORAGE_KEY,
        JSON.stringify(payload),
      )
    } catch {
      // Abaikan jika penyimpanan penuh atau tidak tersedia.
    }
  }, [focusTimer, timerDateKey])

  // Reset timer otomatis ke Mode Fokus apabila hari berganti (00:00).
  useEffect(() => {
    const syncTimerDay = () => {
      const currentDayKey = formatDateKey()

      if (currentDayKey !== timerDateKey) {
        setTimerDateKey(currentDayKey)

        const current = focusTimerRef.current
        if (current.status === 'running') return

        const next = getDefaultFocusTimer(
          latestDataRef.current.settings.focusDuration,
          getStartOfTodayMs(),
        )
        focusTimerRef.current = next
        setFocusTimer(next)
        setData((prev) => ({
          ...prev,
          focusTimer: next,
        }))
      }
    }

    syncTimerDay()

    const interval = window.setInterval(syncTimerDay, 15000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        syncTimerDay()
      }
    }

    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', syncTimerDay)

    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', syncTimerDay)
    }
  }, [timerDateKey])

  useEffect(() => {
    const totalSeconds = Math.max(1, focusTimer.sessionMinutes * 60)
    const currentRemaining =
      focusTimer.status === 'running' && focusTimer.endsAt !== null
        ? Math.max(0, Math.ceil((focusTimer.endsAt - Date.now()) / 1000))
        : focusTimer.remainingSeconds

    const handlers = {
      onPlay: () => mediaControlHandlersRef.current.onPlay(),
      onPause: () => mediaControlHandlersRef.current.onPause(),
      onStop: () => mediaControlHandlersRef.current.onStop(),
    }

    if (focusTimer.status === 'running') {
      startBackgroundTimerKeepAlive(focusTimer.mode, {
        remainingSeconds: currentRemaining,
        totalSeconds,
        handlers,
      })

      const syncPosition = () => {
        if (focusTimer.endsAt === null) return
        const rem = Math.max(
          0,
          Math.ceil((focusTimer.endsAt - Date.now()) / 1000),
        )
        syncTimerMediaSession({
          state: 'running',
          mode: focusTimer.mode,
          remainingSeconds: rem,
          totalSeconds,
          handlers,
        })
      }

      const posInterval = window.setInterval(syncPosition, 1000)
      return () => window.clearInterval(posInterval)
    }

    if (focusTimer.status === 'paused') {
      pauseBackgroundTimerKeepAlive()
      syncTimerMediaSession({
        state: 'paused',
        mode: focusTimer.mode,
        remainingSeconds: currentRemaining,
        totalSeconds,
        handlers,
      })
      return
    }

    pauseBackgroundTimerKeepAlive()

    if (hasActiveCompletionAlert || alarmStartingRef.current) {
      const completedMode: 'focus' | 'break' =
        focusTimer.mode === 'break' ? 'focus' : 'break'

      syncTimerMediaSession({
        state: 'completed',
        mode: completedMode,
        handlers: {
          onStop: () => mediaControlHandlersRef.current.onStopAlert(),
        },
      })
    } else {
      stopBackgroundTimerKeepAlive(true)
    }
  }, [
    focusTimer.status,
    focusTimer.mode,
    focusTimer.endsAt,
    focusTimer.remainingSeconds,
    focusTimer.sessionMinutes,
    hasActiveCompletionAlert,
  ])

  useEffect(() => {
    setFocusTimer((current) => {
      if (current.status !== 'idle') return current

      const targetMinutes = getMinutes(
        current.mode === 'focus'
          ? data.settings.focusDuration
          : data.settings.breakDuration,
        current.mode === 'focus' ? 25 : 5,
      )

      const targetSeconds = targetMinutes * 60

      if (
        current.sessionMinutes === targetMinutes &&
        current.remainingSeconds === targetSeconds
      ) {
        return current
      }

      return {
        ...current,
        remainingSeconds: targetSeconds,
        sessionMinutes: targetMinutes,
      }
    })
  }, [data.settings.focusDuration, data.settings.breakDuration])

  function setProfilePhoto(blob: Blob | null) {
    if (profilePhotoUrlRef.current) {
      URL.revokeObjectURL(profilePhotoUrlRef.current)
      profilePhotoUrlRef.current = null
    }

    if (!blob) {
      setProfilePhotoUrl(null)
      return
    }

    const url = URL.createObjectURL(blob)

    profilePhotoUrlRef.current = url
    setProfilePhotoUrl(url)
  }

  function updateProfile(updates: Partial<UserProfile>) {
    const now = Date.now()
    setData((current) => ({
      ...current,
      profile: {
        ...current.profile,
        ...updates,
        updatedAt: now,
      },
    }))
  }

  async function updateProfilePhoto(file: File) {
    if (!ALLOWED_PROFILE_PHOTO_TYPES.includes(file.type)) {
      throw new Error('Format foto harus JPG, PNG, atau WebP.')
    }

    await saveProfilePhoto(file)

    setProfilePhoto(file)

    const now = Date.now()
    setData((current) => ({
      ...current,
      profile: {
        ...current.profile,
        photo: 'indexeddb',
        updatedAt: now,
      },
    }))
  }

  async function removeProfilePhoto() {
    await deleteProfilePhoto()

    setProfilePhoto(null)

    const now = Date.now()
    setData((current) => ({
      ...current,
      profile: {
        ...current.profile,
        photo: null,
        updatedAt: now,
      },
    }))
  }

  function stopCompletionAlert() {
    completionPlaybackIdRef.current += 1
    alarmStartingRef.current = false
    hasActiveCompletionAlertRef.current = false

    stopTimerEndSound()
    stopTimerSound()
    setIsCompletionSoundPlaying(false)

    if (activeNotificationRef.current) {
      activeNotificationRef.current.close()
      activeNotificationRef.current = null
    }

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.ready
        .then((registration) =>
          registration.getNotifications({ tag: TIMER_NOTIFICATION_TAG }),
        )
        .then((notifications) => {
          notifications.forEach((item) => item.close())
        })
        .catch(() => {})
    }

    setIsCompletionNotificationActive(false)
  }

  function showCompletionNotification(title: string, body: string) {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      Notification.permission !== 'granted'
    ) {
      return
    }

    const notification = sendDeviceNotification(
      title,
      body,
      TIMER_NOTIFICATION_TAG,
      true,
    )

    setIsCompletionNotificationActive(true)

    if (!notification) {
      return
    }

    activeNotificationRef.current?.close()
    activeNotificationRef.current = notification

    notification.onclose = () => {
      if (activeNotificationRef.current === notification) {
        activeNotificationRef.current = null
        setIsCompletionNotificationActive(false)
      }
    }

    notification.onerror = () => {
      if (activeNotificationRef.current === notification) {
        activeNotificationRef.current = null
        setIsCompletionNotificationActive(false)
      }
    }
  }

  async function playCompletionSound(volume: number) {
    const safeVolume = Number.isFinite(volume)
      ? Math.max(0, Math.min(1, volume))
      : 1

    if (safeVolume <= 0) {
      alarmStartingRef.current = false
      setIsCompletionSoundPlaying(false)
      return
    }

    const playbackId = ++completionPlaybackIdRef.current
    alarmStartingRef.current = true
    hasActiveCompletionAlertRef.current = true
    setIsCompletionSoundPlaying(true)

    stopTimerSound()

    const guardedPlaybackChange = (playing: boolean) => {
      if (playbackId !== completionPlaybackIdRef.current) return
      if (playing) {
        alarmStartingRef.current = false
        hasActiveCompletionAlertRef.current = true
        setIsCompletionSoundPlaying(true)
      } else if (!alarmStartingRef.current) {
        setIsCompletionSoundPlaying(false)
      }
    }

    try {
      const played = await playTimerEndSound(
        safeVolume,
        guardedPlaybackChange,
        true,
      )

      if (playbackId !== completionPlaybackIdRef.current) {
        return
      }

      if (!played) {
        alarmStartingRef.current = false
        playTimerSound(safeVolume, setIsCompletionSoundPlaying, true)
      } else {
        alarmStartingRef.current = false
      }
    } catch (error) {
      if (playbackId !== completionPlaybackIdRef.current) {
        return
      }

      console.warn('Gagal memutar audio timer:', error)
      alarmStartingRef.current = false
      playTimerSound(safeVolume, setIsCompletionSoundPlaying, true)
    }
  }

  useEffect(() => {
    const checkScheduledReminders = () => {
      if (
        typeof window === 'undefined' ||
        !('Notification' in window) ||
        Notification.permission !== 'granted'
      ) {
        return
      }

      const now = new Date()
      const todayKey = formatDateKey(now.getTime())
      const currentHHMM = formatTimeHHMM(now)
      const currentTotalMinutes = now.getHours() * 60 + now.getMinutes()
      const sent = getSentReminders()

      if (
        data.settings.notifications.daily &&
        currentHHMM === '07:00'
      ) {
        const key = `daily-${todayKey}`
        if (!sent.has(key)) {
          const todayTasksCount = data.tasks.filter(
            (t) => t.date === todayKey && t.status === 'todo',
          ).length
          sendDeviceNotification(
            'Bismillah, mulai harimu!',
            todayTasksCount > 0
              ? `Kamu punya ${todayTasksCount} target tugas untuk diselesaikan hari ini.`
              : 'Yuk cek agenda dan target produktivitasmu hari ini.',
            key,
          )
          markReminderSent(key)
        }
      }

      if (data.settings.notifications.daily) {
        const todayAgendas = data.agenda[todayKey] ?? []
        for (const item of todayAgendas) {
          if (item.done) continue
          const itemMinutes = parseTimeToMinutes(item.time)
          if (itemMinutes !== null && itemMinutes === currentTotalMinutes) {
            const key = `agenda-${todayKey}-${item.id}-${item.time}`
            if (!sent.has(key)) {
              sendDeviceNotification(
                `Jadwal Dimulai: ${item.title}`,
                `Pukul ${item.time} WIB • ${item.category}`,
                key,
              )
              markReminderSent(key)
            }
          }
        }
      }

      if (data.settings.notifications.deadline) {
        const todayTasks = data.tasks.filter(
          (t) => t.date === todayKey && t.status === 'todo',
        )
        for (const task of todayTasks) {
          const taskMinutes = parseTimeToMinutes(task.time)
          if (taskMinutes === null) continue

          const diffMinutes = taskMinutes - currentTotalMinutes

          if (diffMinutes === 120) {
            const key = `deadline-2h-${todayKey}-${task.id}-${task.time}`
            if (!sent.has(key)) {
              sendDeviceNotification(
                `2 Jam Menuju Tenggat: ${task.title}`,
                `Batas waktu pukul ${task.time} WIB (${task.priority}).`,
                key,
              )
              markReminderSent(key)
            }
          } else if (diffMinutes === 0) {
            const key = `deadline-now-${todayKey}-${task.id}-${task.time}`
            if (!sent.has(key)) {
              sendDeviceNotification(
                `Batas Waktu Tugas: ${task.title}`,
                `Sudah pukul ${task.time} WIB. Yuk segera tuntaskan!`,
                key,
              )
              markReminderSent(key)
            }
          }
        }
      }

      if (
        data.settings.notifications.reflection &&
        currentHHMM === '21:30'
      ) {
        const key = `reflection-${todayKey}`
        if (!sent.has(key)) {
          sendDeviceNotification(
            'Waktunya Refleksi Malam',
            'Luangkan sejenak untuk mencatat progres dan evaluasi harimu.',
            key,
          )
          markReminderSent(key)
        }
      }
    }

    checkScheduledReminders()

    const interval = window.setInterval(checkScheduledReminders, 15000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        checkScheduledReminders()
      }
    }

    document.addEventListener('visibilitychange', onVisible)

    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [
    data.agenda,
    data.tasks,
    data.settings.notifications.daily,
    data.settings.notifications.deadline,
    data.settings.notifications.reflection,
  ])

  useEffect(() => {
    if (focusTimer.status !== 'running' || focusTimer.endsAt === null) {
      return
    }

    const timerEndsAt = focusTimer.endsAt
    const timerMode = focusTimer.mode
    const sessionMinutes = focusTimer.sessionMinutes
    const sessionId =
      focusTimer.sessionId ?? `SES-${timerMode}-${timerEndsAt}`

    const checkTimerCompletion = () => {
      if (Date.now() < timerEndsAt) return

      if (completedTimerRef.current === timerEndsAt) return
      completedTimerRef.current = timerEndsAt

      const completedAtNow = Date.now()
      const todayKey = formatDateKey(completedAtNow)

      void playCompletionSound(data.settings.soundVolume ?? 1)
      pauseBackgroundTimerKeepAlive()

      if (timerMode === 'focus') {
        const completedDateKey = formatDateKey(timerEndsAt)
        const isEndedOnPreviousDay = completedDateKey < todayKey
        setTimerDateKey(todayKey)

        const breakMinutes = getMinutes(
          data.settings.breakDuration,
          5,
        )

        const nextTimer: FocusTimerState = isEndedOnPreviousDay
          ? getDefaultFocusTimer(
              data.settings.focusDuration,
              getStartOfTodayMs(),
            )
          : {
              mode: 'break',
              status: 'idle',
              endsAt: null,
              remainingSeconds: breakMinutes * 60,
              sessionMinutes: breakMinutes,
              sessionId: undefined,
              updatedAt: completedAtNow,
            }

        focusTimerRef.current = nextTimer
        setFocusTimer(nextTimer)

        setData((current) => {
          const previous = current.dailyRecords[completedDateKey] ?? {
            habitStatus: {},
            note: '',
            focusSessions: 0,
            focusMinutes: 0,
          }

          const existingHistory = previous.sessionHistory ?? {}
          const alreadyCounted = Boolean(existingHistory[sessionId])
          const nextHistory: Record<string, TimerSessionEntry> =
            alreadyCounted
              ? existingHistory
              : {
                  ...existingHistory,
                  [sessionId]: {
                    mode: 'focus',
                    minutes: sessionMinutes,
                    completedAt: timerEndsAt,
                  },
                }

          return {
            ...current,
            focusTimer: nextTimer,
            dailyRecords: {
              ...current.dailyRecords,
              [completedDateKey]: {
                ...previous,
                focusSessions: alreadyCounted
                  ? previous.focusSessions
                  : previous.focusSessions + 1,
                focusMinutes: alreadyCounted
                  ? previous.focusMinutes
                  : previous.focusMinutes + sessionMinutes,
                statsUpdatedAt: completedAtNow,
                sessionHistory: nextHistory,
              },
            },
          }
        })

        if (data.settings.notifications.focus) {
          showCompletionNotification(
            'Waktunya beristirahat!',
            'Sesi fokus selesai. Saatnya mengambil jeda sejenak.',
          )
        }
      } else {
        const completedDateKey = formatDateKey(timerEndsAt)
        setTimerDateKey(todayKey)

        const focusMinutes = getMinutes(
          data.settings.focusDuration,
          25,
        )

        const nextTimer: FocusTimerState = {
          mode: 'focus',
          status: 'idle',
          endsAt: null,
          remainingSeconds: focusMinutes * 60,
          sessionMinutes: focusMinutes,
          sessionId: undefined,
          updatedAt: completedAtNow,
        }

        focusTimerRef.current = nextTimer
        setFocusTimer(nextTimer)

        setData((current) => {
          const previous = current.dailyRecords[completedDateKey] ?? {
            habitStatus: {},
            note: '',
            focusSessions: 0,
            focusMinutes: 0,
            breakSessions: 0,
          }

          const existingHistory = previous.sessionHistory ?? {}
          const alreadyCounted = Boolean(existingHistory[sessionId])
          const nextHistory: Record<string, TimerSessionEntry> =
            alreadyCounted
              ? existingHistory
              : {
                  ...existingHistory,
                  [sessionId]: {
                    mode: 'break',
                    minutes: sessionMinutes,
                    completedAt: timerEndsAt,
                  },
                }

          return {
            ...current,
            focusTimer: nextTimer,
            dailyRecords: {
              ...current.dailyRecords,
              [completedDateKey]: {
                ...previous,
                breakSessions: alreadyCounted
                  ? (previous.breakSessions ?? 0)
                  : (previous.breakSessions ?? 0) + 1,
                statsUpdatedAt: completedAtNow,
                sessionHistory: nextHistory,
              },
            },
          }
        })

        if (data.settings.notifications.focus) {
          showCompletionNotification(
            'Waktu istirahat selesai!',
            'Yuk, kembali fokus ke aktivitasmu.',
          )
        }
      }
    }

    checkTimerCompletion()

    const stopTicker = createUnthrottledTicker(
      timerEndsAt,
      checkTimerCompletion,
    )
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkTimerCompletion()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('focus', checkTimerCompletion)
    window.addEventListener('pageshow', checkTimerCompletion)

    return () => {
      stopTicker()
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      window.removeEventListener('focus', checkTimerCompletion)
      window.removeEventListener('pageshow', checkTimerCompletion)
    }
  }, [
    focusTimer.status,
    focusTimer.endsAt,
    focusTimer.mode,
    focusTimer.sessionMinutes,
    focusTimer.sessionId,
    data.settings.breakDuration,
    data.settings.focusDuration,
    data.settings.notifications.focus,
    data.settings.soundVolume,
  ])

  function startFocusTimer() {
    completedTimerRef.current = null
    stopCompletionAlert()

    void primeTimerEndSound()
    unlockFallbackAudioContext()

    const nowMs = Date.now()
    setTimerDateKey(formatDateKey(nowMs))

    const current = focusTimerRef.current
    const isResuming = current.status === 'paused'

    const duration = isResuming
      ? current.remainingSeconds
      : getMinutes(
          current.mode === 'focus'
            ? data.settings.focusDuration
            : data.settings.breakDuration,
          current.mode === 'focus' ? 25 : 5,
        ) * 60

    const sessionMinutes = isResuming
      ? current.sessionMinutes
      : Math.ceil(duration / 60)

    const sessionId =
      isResuming && current.sessionId
        ? current.sessionId
        : createSessionId(nowMs)

    startBackgroundTimerKeepAlive(current.mode, {
      remainingSeconds: duration,
      totalSeconds: sessionMinutes * 60,
      handlers: {
        onPlay: () => mediaControlHandlersRef.current.onPlay(),
        onPause: () => mediaControlHandlersRef.current.onPause(),
        onStop: () => mediaControlHandlersRef.current.onStop(),
      },
    })

    const nextTimer: FocusTimerState = {
      ...current,
      status: 'running',
      endsAt: nowMs + duration * 1000,
      remainingSeconds: duration,
      sessionMinutes,
      sessionId,
      updatedAt: nowMs,
    }

    focusTimerRef.current = nextTimer
    setFocusTimer(nextTimer)
    setData((prev) => ({
      ...prev,
      focusTimer: nextTimer,
    }))
  }

  function pauseFocusTimer() {
    pauseBackgroundTimerKeepAlive()
    const nowMs = Date.now()
    setTimerDateKey(formatDateKey(nowMs))

    const current = focusTimerRef.current
    if (current.status !== 'running' || current.endsAt === null) {
      return
    }

    const remaining = Math.max(
      0,
      Math.ceil((current.endsAt - nowMs) / 1000),
    )

    const nextTimer: FocusTimerState = {
      ...current,
      status: 'paused',
      endsAt: null,
      remainingSeconds: remaining,
      updatedAt: nowMs,
    }

    focusTimerRef.current = nextTimer
    setFocusTimer(nextTimer)
    setData((prev) => ({
      ...prev,
      focusTimer: nextTimer,
    }))
  }

  function resetFocusTimer() {
    completedTimerRef.current = null
    stopBackgroundTimerKeepAlive(true)
    stopCompletionAlert()

    const nowMs = Date.now()
    setTimerDateKey(formatDateKey(nowMs))

    const current = focusTimerRef.current
    const minutes = getMinutes(
      current.mode === 'focus'
        ? data.settings.focusDuration
        : data.settings.breakDuration,
      current.mode === 'focus' ? 25 : 5,
    )

    const nextTimer: FocusTimerState = {
      mode: current.mode,
      status: 'idle',
      endsAt: null,
      remainingSeconds: minutes * 60,
      sessionMinutes: minutes,
      sessionId: undefined,
      updatedAt: nowMs,
    }

    focusTimerRef.current = nextTimer
    setFocusTimer(nextTimer)
    setData((prev) => ({
      ...prev,
      focusTimer: nextTimer,
    }))
  }

  function addTask(task: Task) {
    const now = Date.now()
    setData((current) => {
      const nextDeletedTasks = { ...(current.deletedIds?.tasks ?? {}) }
      delete nextDeletedTasks[String(task.id)]

      return {
        ...current,
        tasks: [...current.tasks, { ...task, updatedAt: now }],
        deletedIds: {
          ...current.deletedIds,
          tasks: nextDeletedTasks,
        },
      }
    })
  }

  function updateTask(id: number, updates: Partial<Task>) {
    const now = Date.now()
    setData((current) => ({
      ...current,
      tasks: current.tasks.map((task) =>
        task.id === id ? { ...task, ...updates, updatedAt: now } : task,
      ),
    }))
  }

  function deleteTask(id: number) {
    const now = Date.now()
    setData((current) => ({
      ...current,
      tasks: current.tasks.filter((task) => task.id !== id),
      deletedIds: {
        ...current.deletedIds,
        tasks: {
          ...(current.deletedIds?.tasks ?? {}),
          [String(id)]: now,
        },
      },
    }))
  }

  function addHabit(habit: Omit<Habit, 'id'>) {
    const now = Date.now()
    setData((current) => {
      const maxExisting =
        current.habits.length > 0
          ? Math.max(...current.habits.map((item) => item.id))
          : 0
      const nextId = Math.max(maxExisting + 1, now)

      const nextDeletedHabits = { ...(current.deletedIds?.habits ?? {}) }
      delete nextDeletedHabits[String(nextId)]

      return {
        ...current,
        habits: [
          ...current.habits,
          {
            ...habit,
            id: nextId,
            updatedAt: now,
          },
        ],
        deletedIds: {
          ...current.deletedIds,
          habits: nextDeletedHabits,
        },
      }
    })
  }

  function updateHabit(id: number, updates: Partial<Habit>) {
    const now = Date.now()
    setData((current) => ({
      ...current,
      habits: current.habits.map((habit) =>
        habit.id === id
          ? { ...habit, ...updates, id, updatedAt: now }
          : habit,
      ),
    }))
  }

  function deleteHabit(id: number) {
    const now = Date.now()
    setData((current) => ({
      ...current,
      habits: current.habits.filter((habit) => habit.id !== id),
      deletedIds: {
        ...current.deletedIds,
        habits: {
          ...(current.deletedIds?.habits ?? {}),
          [String(id)]: now,
        },
      },
    }))
  }

  function addAgenda(date: string, item: AgendaItem) {
    const now = Date.now()
    setData((current) => {
      const nextDeletedAgenda = { ...(current.deletedIds?.agenda ?? {}) }
      delete nextDeletedAgenda[`${date}:${item.id}`]

      return {
        ...current,
        agenda: {
          ...current.agenda,
          [date]: [...(current.agenda[date] ?? []), { ...item, updatedAt: now }],
        },
        deletedIds: {
          ...current.deletedIds,
          agenda: nextDeletedAgenda,
        },
      }
    })
  }

  function updateAgenda(
    date: string,
    id: number,
    updates: Partial<AgendaItem>,
  ) {
    const now = Date.now()
    setData((current) => ({
      ...current,
      agenda: {
        ...current.agenda,
        [date]: (current.agenda[date] ?? []).map((item) =>
          item.id === id ? { ...item, ...updates, updatedAt: now } : item,
        ),
      },
    }))
  }

  function deleteAgenda(date: string, id: number) {
    const now = Date.now()
    setData((current) => ({
      ...current,
      agenda: {
        ...current.agenda,
        [date]: (current.agenda[date] ?? []).filter(
          (item) => item.id !== id,
        ),
      },
      deletedIds: {
        ...current.deletedIds,
        agenda: {
          ...(current.deletedIds?.agenda ?? {}),
          [`${date}:${id}`]: now,
        },
      },
    }))
  }

  function updateDailyRecord(
    date: string,
    updates: Partial<DailyRecord>,
  ) {
    const now = Date.now()
    setData((current) => {
      const previous = current.dailyRecords[date] ?? {
        habitStatus: {},
        note: '',
        focusSessions: 0,
        focusMinutes: 0,
      }

      const nextHabitStatusUpdatedAt = {
        ...(previous.habitStatusUpdatedAt ?? {}),
        ...(updates.habitStatusUpdatedAt ?? {}),
      }

      if (updates.habitStatus) {
        for (const key of Object.keys(updates.habitStatus)) {
          const hid = Number(key)
          if (Number.isFinite(hid)) {
            nextHabitStatusUpdatedAt[hid] = now
          }
        }
      }

      const hasStatsChange =
        updates.focusSessions !== undefined ||
        updates.focusMinutes !== undefined ||
        updates.breakSessions !== undefined

      return {
        ...current,
        dailyRecords: {
          ...current.dailyRecords,
          [date]: {
            ...previous,
            ...updates,
            habitStatus: {
              ...previous.habitStatus,
              ...updates.habitStatus,
            },
            ...(Object.keys(nextHabitStatusUpdatedAt).length > 0
              ? { habitStatusUpdatedAt: nextHabitStatusUpdatedAt }
              : {}),
            ...(updates.note !== undefined ? { noteUpdatedAt: now } : {}),
            ...(hasStatsChange ? { statsUpdatedAt: now } : {}),
            ...(updates.reflection !== undefined
              ? { reflectionUpdatedAt: now }
              : {}),
          },
        },
      }
    })
  }

  function updateSettings(settings: Partial<AppSettings>) {
    const now = Date.now()
    const current = latestDataRef.current
    const nextSettings = {
      ...current.settings,
      ...settings,
      notifications: {
        ...current.settings.notifications,
        ...settings.notifications,
      },
    }

    let nextTimer = focusTimerRef.current
    if (
      nextTimer.status === 'idle' &&
      (settings.focusDuration !== undefined ||
        settings.breakDuration !== undefined)
    ) {
      const targetMinutes = getMinutes(
        nextTimer.mode === 'focus'
          ? nextSettings.focusDuration
          : nextSettings.breakDuration,
        nextTimer.mode === 'focus' ? 25 : 5,
      )
      nextTimer = {
        ...nextTimer,
        remainingSeconds: targetMinutes * 60,
        sessionMinutes: targetMinutes,
        updatedAt: now,
      }
      focusTimerRef.current = nextTimer
      setFocusTimer(nextTimer)
    }

    setData((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        ...settings,
        notifications: {
          ...prev.settings.notifications,
          ...settings.notifications,
        },
      },
      settingsUpdatedAt: now,
      focusTimer: nextTimer,
    }))
  }

  function replaceData(newData: AppData) {
    const normalized = normalizeAppDataWithSyncMeta(newData)

    if (normalized.focusTimer) {
      applyRemoteFocusTimer(normalized.focusTimer, normalized.settings, true)
    }

    isApplyingRemoteRef.current = true
    setData({
      ...normalized,
      profile: {
        ...normalized.profile,
        photo: profilePhotoUrlRef.current ? 'indexeddb' : null,
      },
    })
  }

  return (
    <AppContext.Provider
      value={{
        data,

        isOnline,
        isSyncing,
        syncNow,

        profilePhotoUrl,
        updateProfile,
        updateProfilePhoto,
        removeProfilePhoto,

        focusTimer,
        startFocusTimer,
        pauseFocusTimer,
        resetFocusTimer,

        hasActiveCompletionAlert,
        stopCompletionAlert,

        addTask,
        updateTask,
        deleteTask,

        addHabit,
        updateHabit,
        deleteHabit,

        addAgenda,
        updateAgenda,
        deleteAgenda,

        updateDailyRecord,
        updateSettings,
        replaceData,
      }}
    >
      {children}
    </AppContext.Provider>
  )
}

export function useAppData() {
  const context = useContext(AppContext)

  if (!context) {
    throw new Error('useAppData harus digunakan di dalam AppProvider')
  }

  return context
}