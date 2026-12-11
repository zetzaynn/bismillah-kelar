import {
  initialAppData,
  type AgendaItem,
  type AppData,
  type DailyRecord,
  type Habit,
  type Task,
} from '../types/app'

const STORAGE_KEY = 'bismillah-kelar-data'

export function normalizeAppData(
  input?: Partial<AppData> | null,
): AppData {
  const saved = input ?? {}

  const savedSettings = saved.settings
  const savedProfile = saved.profile

  const dailyRecords: Record<string, DailyRecord> = {}

  if (
    saved.dailyRecords &&
    typeof saved.dailyRecords === 'object' &&
    !Array.isArray(saved.dailyRecords)
  ) {
    Object.entries(saved.dailyRecords).forEach(([date, record]) => {
      if (!record || typeof record !== 'object') return

      dailyRecords[date] = {
        habitStatus:
          record.habitStatus &&
          typeof record.habitStatus === 'object'
            ? record.habitStatus
            : {},
        ...(record.habitStatusUpdatedAt &&
        typeof record.habitStatusUpdatedAt === 'object'
          ? { habitStatusUpdatedAt: record.habitStatusUpdatedAt }
          : {}),
        note:
          typeof record.note === 'string'
            ? record.note
            : '',
        ...(typeof record.noteUpdatedAt === 'number'
          ? { noteUpdatedAt: record.noteUpdatedAt }
          : {}),
        focusSessions:
          typeof record.focusSessions === 'number'
            ? record.focusSessions
            : 0,
        focusMinutes:
          typeof record.focusMinutes === 'number'
            ? record.focusMinutes
            : 0,
        breakSessions:
          typeof record.breakSessions === 'number'
            ? record.breakSessions
            : 0,
        ...(typeof record.statsUpdatedAt === 'number'
          ? { statsUpdatedAt: record.statsUpdatedAt }
          : {}),
        ...(record.sessionHistory &&
        typeof record.sessionHistory === 'object'
          ? { sessionHistory: record.sessionHistory }
          : {}),
        ...(record.reflection && typeof record.reflection === 'object'
          ? {
              reflection: {
                good:
                  typeof record.reflection.good === 'string'
                    ? record.reflection.good
                    : '',
                improve:
                  typeof record.reflection.improve === 'string'
                    ? record.reflection.improve
                    : '',
                next:
                  typeof record.reflection.next === 'string'
                    ? record.reflection.next
                    : '',
              },
            }
          : {}),
        ...(typeof record.reflectionUpdatedAt === 'number'
          ? { reflectionUpdatedAt: record.reflectionUpdatedAt }
          : {}),
      }
    })
  }

  const tasks: Task[] = Array.isArray(saved.tasks)
    ? saved.tasks.map((task) => ({
        ...task,
        ...(typeof task.updatedAt === 'number'
          ? { updatedAt: task.updatedAt }
          : {}),
      }))
    : initialAppData.tasks

  const habits: Habit[] = Array.isArray(saved.habits)
    ? saved.habits.map((habit) => ({
        ...habit,
        ...(typeof habit.updatedAt === 'number'
          ? { updatedAt: habit.updatedAt }
          : {}),
      }))
    : initialAppData.habits

  const agenda: Record<string, AgendaItem[]> = {}
  if (
    saved.agenda &&
    typeof saved.agenda === 'object' &&
    !Array.isArray(saved.agenda)
  ) {
    Object.entries(saved.agenda).forEach(([date, items]) => {
      if (!Array.isArray(items)) return
      agenda[date] = items.map((item) => ({
        ...item,
        ...(typeof item.updatedAt === 'number'
          ? { updatedAt: item.updatedAt }
          : {}),
      }))
    })
  }

  return {
    profile: {
      name:
        typeof savedProfile?.name === 'string'
          ? savedProfile.name
          : initialAppData.profile.name,

      photo:
        typeof savedProfile?.photo === 'string'
          ? savedProfile.photo
          : null,

      ...(typeof savedProfile?.updatedAt === 'number'
        ? { updatedAt: savedProfile.updatedAt }
        : {}),
    },

    tasks,
    agenda,
    habits,
    dailyRecords,

    settings: {
      ...initialAppData.settings,
      ...savedSettings,

      notifications: {
        ...initialAppData.settings.notifications,
        ...savedSettings?.notifications,
      },
    },

    ...(typeof saved.settingsUpdatedAt === 'number'
      ? { settingsUpdatedAt: saved.settingsUpdatedAt }
      : {}),

    ...(saved.focusTimer && typeof saved.focusTimer === 'object'
      ? { focusTimer: saved.focusTimer }
      : {}),

    ...(saved.deletedIds && typeof saved.deletedIds === 'object'
      ? { deletedIds: saved.deletedIds }
      : {}),
  }
}

export function getAppData(): AppData {
  try {
    const savedData = localStorage.getItem(STORAGE_KEY)

    if (!savedData) {
      return normalizeAppData(initialAppData)
    }

    const parsedData = JSON.parse(savedData) as Partial<AppData>

    return normalizeAppData(parsedData)
  } catch (error) {
    console.error('Gagal membaca data aplikasi:', error)

    return normalizeAppData(initialAppData)
  }
}

export function saveAppData(data: AppData): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(data),
    )
  } catch (error) {
    console.error('Gagal menyimpan data aplikasi:', error)
  }
}

export function clearAppData(): void {
  localStorage.removeItem(STORAGE_KEY)
}