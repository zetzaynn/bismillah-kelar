import {
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  Flame,
  ListTodo,
  NotebookPen,
  Sparkles,
  Target,
  X,
} from 'lucide-react'

import { useAppData } from '../hooks/AppContext'
import { DEFAULT_PROFILE_PHOTO_URL } from './layout/AppHeader'

export const ONBOARDING_DONE_KEY = 'bismillah-kelar-onboarding-done'

type WelcomeOnboardingProps = {
  forceOpen?: boolean
  tutorialOnly?: boolean
  onStartComplete?: () => void
  onComplete?: () => void
}

const APP_PILLARS = [
  {
    icon: Target,
    badge: 'Terarah',
    bg: 'bg-[#FFE69A]',
    title: 'Susun Target Harian',
    desc: 'Pecah pekerjaan besar menjadi daftar target harian yang jelas jam dan prioritasnya.',
  },
  {
    icon: Clock,
    badge: 'Fokus',
    bg: 'bg-[#FB923C]',
    title: 'Kerjakan Bertahap (Pomodoro)',
    desc: 'Gunakan timer fokus dan jeda istirahat terukur agar tidak mudah terdistraksi atau burnout.',
  },
  {
    icon: Flame,
    badge: 'Konsisten',
    bg: 'bg-[#4ADE80]',
    title: 'Jaga Rutinitas & Refleksi',
    desc: 'Pantau kebiasaan baik setiap hari dan tutup malam dengan catatan evaluasi singkat.',
  },
]

const FLOW_STEPS = [
  {
    step: '1',
    time: 'Pagi • 07.00',
    bg: 'bg-[#D9CCFF]',
    icon: ListTodo,
    title: 'Tulis 2–3 Target Utama Hari Ini',
    example:
      'Contoh: Tambah target "Selesaikan Bab 2 Laporan — 10.00 WIB (Tinggi)" dan "Kirim email revisi — 14.00 WIB".',
  },
  {
    step: '2',
    time: 'Siang • Jam Kerja/Belajar',
    bg: 'bg-[#FB923C]',
    icon: Clock,
    title: 'Nyalakan Timer Fokus & Istirahat',
    example:
      'Contoh: Mulai Mode Fokus 25 menit khusus mengerjakan Bab 2. Saat alarm berbunyi, ambil Mode Istirahat 5 menit.',
  },
  {
    step: '3',
    time: 'Sepanjang Hari',
    bg: 'bg-[#CDE8D3]',
    icon: CheckCircle2,
    title: 'Centang Target & Rutinitas Harian',
    example:
      'Contoh: Klik kartu target yang sudah kelar dan tandai rutinitas harian seperti "Membaca 15 menit" atau "Olahraga".',
  },
  {
    step: '4',
    time: 'Malam • 21.30',
    bg: 'bg-[#FFE69A]',
    icon: NotebookPen,
    title: 'Tulis Catatan Kilat & Cek Progres',
    example:
      'Contoh: Tulis evaluasi singkat di Catatan Kilat, lalu lihat total sesi fokus dan target tuntas hari ini.',
  },
]

export default function WelcomeOnboarding({
  forceOpen = false,
  tutorialOnly = false,
  onStartComplete,
  onComplete,
}: WelcomeOnboardingProps) {
  const {
    data,
    profilePhotoUrl,
    updateProfile,
    updateProfilePhoto,
    updateSettings,
  } = useAppData()

  const existingName = data.profile.name.trim()
  const isAlreadyCompleted =
    typeof window !== 'undefined' &&
    localStorage.getItem(ONBOARDING_DONE_KEY) === 'true' &&
    existingName.length > 0

  const [dismissed, setDismissed] = useState(false)
  const [isExiting, setIsExiting] = useState(false)
  const [step, setStep] = useState<1 | 2 | 3 | 4>(tutorialOnly ? 2 : 1)
  const [nameInput, setNameInput] = useState(existingName)
  const [greetingInput, setGreetingInput] = useState(
    data.settings.greeting,
  )
  const [selectedPhoto, setSelectedPhoto] = useState<File | null>(null)
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(
    null,
  )
  const [isSavingStep1, setIsSavingStep1] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!selectedPhoto) {
      setPhotoPreviewUrl(null)
      return
    }

    const objectUrl = URL.createObjectURL(selectedPhoto)
    setPhotoPreviewUrl(objectUrl)

    return () => {
      URL.revokeObjectURL(objectUrl)
    }
  }, [selectedPhoto])

  if (!forceOpen && (dismissed || isAlreadyCompleted)) {
    return null
  }

  const cleanName = nameInput.trim() || existingName

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp']
    if (!allowedTypes.includes(file.type)) {
      setError('Gunakan foto JPG, PNG, atau WebP.')
      event.target.value = ''
      return
    }

    setSelectedPhoto(file)
    setError('')
  }

  async function handleStep1Submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!cleanName) {
      setError('Nama tidak boleh kosong.')
      return
    }

    const trimmedGreeting =
      greetingInput.trim() || 'Bismillah, siap menuntaskan hari ini'

    setIsSavingStep1(true)
    setError('')

    try {
      if (selectedPhoto) {
        await updateProfilePhoto(selectedPhoto)
        setSelectedPhoto(null)
      }

      updateProfile({ name: cleanName })
      updateSettings({ greeting: trimmedGreeting })
      setStep(2)
    } catch (err) {
      console.error('Gagal menyimpan profil:', err)
      setError('Profil gagal disimpan. Silakan coba kembali.')
    } finally {
      setIsSavingStep1(false)
    }
  }

  function finishOnboarding() {
    if (isExiting) return

    if (!tutorialOnly && cleanName) {
      updateProfile({ name: cleanName })
    }

    if (typeof window !== 'undefined') {
      localStorage.setItem(ONBOARDING_DONE_KEY, 'true')
    }

    setIsExiting(true)
    onStartComplete?.()

    window.setTimeout(() => {
      setDismissed(true)
      setIsExiting(false)
      onComplete?.()
    }, 300)
  }

  const progressSteps = tutorialOnly
    ? [
        { stepNumber: 2 as const, label: 'Tentang' },
        { stepNumber: 3 as const, label: 'Alur & Contoh' },
        { stepNumber: 4 as const, label: 'Sapaan' },
      ]
    : [
        { stepNumber: 1 as const, label: 'Nama' },
        { stepNumber: 2 as const, label: 'Tentang' },
        { stepNumber: 3 as const, label: 'Alur & Contoh' },
        { stepNumber: 4 as const, label: 'Sapaan' },
      ]

  const currentStepDisplay = tutorialOnly ? step - 1 : step
  const totalStepsDisplay = progressSteps.length
  const activeAvatarPreview =
    photoPreviewUrl || profilePhotoUrl || DEFAULT_PROFILE_PHOTO_URL

  return (
    <div
      className={`fixed inset-0 z-[200] overflow-y-auto bg-[#fffaf1] text-[#252525] transition-opacity duration-300 ease-out ${
        isExiting ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="mx-auto flex min-h-screen w-full max-w-[480px] flex-col justify-between px-5 py-6">
        {/* Header & Indikator Tahap */}
        <div>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-xl border-[1.5px] border-[#252525] bg-[#252525] px-3 py-1 text-[11px] font-extrabold text-[#FFE69A] shadow-[2px_2px_0_#D9CCFF]">
              <Sparkles size={12} />
              Bismillah Kelar
            </span>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-[#77716a]">
                Langkah {currentStepDisplay} dari {totalStepsDisplay}
              </span>

              {tutorialOnly && (
                <button
                  type="button"
                  aria-label="Tutup panduan"
                  onClick={finishOnboarding}
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-[#252525] bg-white text-[#252525] shadow-[1.5px_1.5px_0_#252525] hover:bg-[#f5f0e7]"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Progress Bar */}
          <div
            className={`mt-4 grid gap-1.5 ${
              tutorialOnly ? 'grid-cols-3' : 'grid-cols-4'
            }`}
          >
            {progressSteps.map(({ stepNumber, label }) => {
              const isActive = step === stepNumber
              const isPassed = step > stepNumber

              return (
                <div key={label} className="space-y-1">
                  <div
                    className={`h-2 rounded-full border border-[#252525] transition-all ${
                      isActive
                        ? 'bg-[#FB923C]'
                        : isPassed
                          ? 'bg-[#4ADE80]'
                          : 'bg-[#f0ece4]'
                    }`}
                  />
                  <p
                    className={`text-center text-[9px] font-bold ${
                      isActive ? 'text-[#252525]' : 'text-[#8a8278]'
                    }`}
                  >
                    {label}
                  </p>
                </div>
              )
            })}
          </div>
        </div>

        {/* Konten Utama per Tahap */}
        <main className="my-5 flex-1">
          {/* TAHAP 1: MARI MULAI PERJALANANMU (INPUT PROFIL & NAMA) */}
          {step === 1 && !tutorialOnly && (
            <div className="flex flex-col justify-center">
              <div className="mb-3.5 text-left">
                <h1 className="text-[26px] font-extrabold leading-tight text-[#252525]">
                  Mari mulai perjalananmu.
                </h1>
              </div>

              <form
                onSubmit={handleStep1Submit}
                className="space-y-2.5 rounded-2xl border-2 border-[#252525] bg-[#FFE69A] px-4 py-3.5 shadow-[4px_4px_0_#252525]"
              >
                <div className="flex flex-col items-center text-center">
                  <label className="group flex cursor-pointer flex-col items-center gap-1.5">
                    <span className="flex h-40 w-40 items-center justify-center overflow-hidden rounded-3xl border-2 border-[#252525] bg-[#fffaf1] shadow-[3px_3px_0_#252525] transition group-hover:scale-[1.01] group-active:scale-95">
                      <img
                        src={activeAvatarPreview}
                        alt="Preview foto profil"
                        className="h-full w-full object-cover"
                      />
                    </span>

                    <span className="inline-flex items-center gap-1.5 rounded-xl border-[1.5px] border-[#252525] bg-[#fffaf1] px-3 py-1 text-[11px] font-extrabold text-[#252525] shadow-[2px_2px_0_#252525] transition group-hover:bg-white group-active:translate-x-0.5 group-active:translate-y-0.5 group-active:shadow-none">
                      <Camera size={13} />
                      <span className="max-w-[180px] truncate">
                        {selectedPhoto
                          ? selectedPhoto.name
                          : 'Ganti foto profil'}
                      </span>
                    </span>

                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handlePhotoChange}
                      className="hidden"
                    />
                  </label>
                </div>

                <div className="space-y-1.5">
                  <div className="text-left">
                    <label
                      htmlFor="onboarding-name"
                      className="mb-0.5 block text-left text-xs font-extrabold text-[#252525]"
                    >
                      Nama panggilan
                    </label>

                    <textarea
                      id="onboarding-name"
                      rows={1}
                      enterKeyHint="done"
                      value={nameInput}
                      onChange={(event) => {
                        setNameInput(
                          event.target.value.replace(/\r?\n/g, ''),
                        )
                        if (error) setError('')
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          event.currentTarget.blur()
                        }
                      }}
                      placeholder="Masukkan namamu"
                      maxLength={40}
                      autoFocus
                      required
                      className="w-full resize-none overflow-x-auto whitespace-nowrap rounded-xl border-2 border-[#252525] bg-white px-3.5 py-2 text-left text-sm font-semibold text-[#252525] outline-none transition placeholder:font-normal placeholder:text-[#9c9489] focus:bg-[#fffdf7] focus:shadow-[3px_3px_0_#252525]"
                    />
                  </div>

                  <div className="text-left">
                    <label
                      htmlFor="onboarding-greeting"
                      className="mb-0.5 block text-left text-xs font-extrabold text-[#252525]"
                    >
                      Sapaan beranda
                    </label>

                    <textarea
                      id="onboarding-greeting"
                      rows={1}
                      enterKeyHint="done"
                      value={greetingInput}
                      onChange={(event) =>
                        setGreetingInput(
                          event.target.value.replace(/\r?\n/g, ' '),
                        )
                      }
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          event.currentTarget.blur()
                        }
                      }}
                      placeholder="Contoh: Bismillah, satu langkah kecil hari ini"
                      maxLength={100}
                      className="w-full resize-none overflow-x-auto whitespace-nowrap rounded-xl border-2 border-[#252525] bg-white px-3.5 py-2 text-left text-sm font-semibold text-[#252525] outline-none transition placeholder:font-normal placeholder:text-[#9c9489] focus:bg-[#fffdf7] focus:shadow-[3px_3px_0_#252525]"
                    />
                  </div>
                </div>

                {error && (
                  <p className="rounded-lg border border-[#252525] bg-white/90 px-3 py-1.5 text-xs font-bold text-red-600">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={isSavingStep1}
                  className="mx-auto mt-1 flex w-[65%] items-center justify-center gap-1.5 rounded-xl border-2 border-[#252525] bg-[#252525] px-3.5 py-2.5 text-xs font-extrabold text-[#FFE69A] shadow-[3px_3px_0_#D9CCFF] transition hover:bg-[#383838] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span>{isSavingStep1 ? 'Menyimpan...' : 'Lanjut'}</span>
                  <ArrowRight size={15} />
                </button>
              </form>

              <p className="mt-3 text-left text-xs text-[#827b70]">
                Satu langkah kecil untuk hari yang lebih terarah.
              </p>
            </div>
          )}

          {/* TAHAP 2: DEFINISI & TUJUAN APLIKASI */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="rounded-2xl border-2 border-[#252525] bg-[#FFE69A] p-5 shadow-[4px_4px_0_#252525]">
                <span className="inline-block rounded-full border border-[#252525] bg-[#D9CCFF] px-3 py-1 text-[10px] font-extrabold">
                  Ini Aplikasi Buat Apa Sih?
                </span>

                <h1 className="mt-3 text-xl font-extrabold leading-snug text-[#252525]">
                  Teman eksekusi harian biar rencana nggak cuma jadi wacana.
                </h1>

                <p className="mt-2 text-xs leading-relaxed text-[#4f483d]">
                  <strong>Bismillah Kelar</strong> adalah ruang produktivitas harian yang menggabungkan{' '}
                  <strong>daftar target</strong>, <strong>timer fokus (Pomodoro)</strong>,{' '}
                  <strong>pelacak rutinitas</strong>, dan <strong>catatan refleksi</strong> dalam satu tempat sederhana.
                </p>

                <div className="mt-4 space-y-2.5">
                  {APP_PILLARS.map((pillar) => {
                    const Icon = pillar.icon
                    return (
                      <div
                        key={pillar.title}
                        className="flex items-start gap-3 rounded-xl border-[1.5px] border-[#252525] bg-[#fffaf1] p-3"
                      >
                        <span
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#252525] ${pillar.bg}`}
                        >
                          <Icon size={16} strokeWidth={2.3} />
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <h2 className="text-xs font-extrabold text-[#252525]">
                              {pillar.title}
                            </h2>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-[#6d665e]">
                            {pillar.desc}
                          </p>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="flex gap-2.5">
                {!tutorialOnly && (
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="flex items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-[#252525] bg-white px-4 py-3 text-xs font-bold shadow-[2px_2px_0_#252525] transition hover:bg-[#f5f0e7] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
                  >
                    <ArrowLeft size={14} />
                    <span>Kembali</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl border-2 border-[#252525] bg-[#252525] px-4 py-3 text-xs font-extrabold text-[#FFE69A] shadow-[3px_3px_0_#D9CCFF] transition hover:bg-[#383838] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
                >
                  <span>Lanjut</span>
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {/* TAHAP 3: URUTAN FLOW & CONTOH NYATA */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="rounded-2xl border-2 border-[#252525] bg-[#FFE69A] p-4 shadow-[4px_4px_0_#252525]">
                <span className="inline-block rounded-full border border-[#252525] bg-[#FB923C] px-3 py-1 text-[10px] font-extrabold text-[#252525]">
                  Alur Penggunaan &amp; Contoh Nyata
                </span>

                <h1 className="mt-2.5 text-lg font-extrabold leading-snug text-[#252525]">
                  Begini cara pakainya dari pagi sampai malam:
                </h1>

                <div className="mt-3.5 space-y-2.5">
                  {FLOW_STEPS.map((item) => {
                    const Icon = item.icon
                    return (
                      <div
                        key={item.step}
                        className="rounded-xl border-[1.5px] border-[#252525] bg-[#fffaf1] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`flex h-6 w-6 items-center justify-center rounded-md border border-[#252525] text-[10px] font-extrabold ${item.bg}`}
                            >
                              {item.step}
                            </span>
                            <h2 className="text-xs font-extrabold text-[#252525]">
                              {item.title}
                            </h2>
                          </div>

                          <span className="shrink-0 rounded-md bg-white px-2 py-0.5 text-[9px] font-bold text-[#6d665e]">
                            {item.time}
                          </span>
                        </div>

                        <div className="mt-2 flex items-start gap-2 rounded-lg border border-[#e5ddd0] bg-white p-2.5">
                          <Icon
                            size={13}
                            className="mt-0.5 shrink-0 text-[#555049]"
                          />
                          <p className="text-[11px] leading-relaxed text-[#4f4a43]">
                            {item.example}
                          </p>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="flex items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-[#252525] bg-white px-4 py-3 text-xs font-bold shadow-[2px_2px_0_#252525] transition hover:bg-[#f5f0e7] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
                >
                  <ArrowLeft size={14} />
                  <span>Kembali</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStep(4)}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl border-2 border-[#252525] bg-[#252525] px-4 py-3 text-xs font-extrabold text-[#FFE69A] shadow-[3px_3px_0_#D9CCFF] transition hover:bg-[#383838] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
                >
                  <span>Lanjut</span>
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {/* TAHAP 4: SAPAAN PERSONAL */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="rounded-2xl border-2 border-[#252525] bg-[#FFE69A] p-6 text-center shadow-[4px_4px_0_#252525]">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[#252525] bg-[#D9CCFF] shadow-[3px_3px_0_#252525]">
                  <Sparkles size={26} strokeWidth={2.2} />
                </div>

                <span className="mt-4 inline-block rounded-full border border-[#252525] bg-[#CDE8D3] px-3 py-1 text-[10px] font-extrabold">
                  Siap Memulai
                </span>

                <h1 className="mt-3 text-2xl font-extrabold leading-tight text-[#252525]">
                  Ahlan wa sahlan, {cleanName || 'teman'}!
                </h1>

                <p className="mt-2.5 text-xs leading-relaxed text-[#4f483d]">
                  Nggak perlu langsung sempurna hari ini. Mulai dari satu target kecil, nyalakan timer fokus, dan tuntaskan satu per satu.
                </p>

                <div className="mt-5 rounded-xl border-[1.5px] border-[#252525] bg-[#fffaf1] p-3.5 text-left">
                  <p className="text-[11px] font-extrabold text-[#252525]">
                    Saran langkah pertamamu sekarang:
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#6d665e]">
                    Tekan tombol <strong>+ Tambah Target</strong> di kanan bawah untuk mencatat 1 tugas utama yang ingin kamu selesaikan hari ini.
                  </p>
                </div>

                <button
                  type="button"
                  data-sound="success"
                  onClick={finishOnboarding}
                  className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-[#252525] bg-[#4ADE80] px-4 py-3.5 text-xs font-extrabold text-[#252525] shadow-[3px_3px_0_#252525] transition hover:bg-[#38d16e] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
                >
                  <span>
                    {tutorialOnly
                      ? 'Selesai & Kembali ke Aplikasi'
                      : 'Bismillah, Mulai Sekarang'}
                  </span>
                  <ArrowRight size={15} />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setStep(3)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-[#252525] bg-white px-4 py-2.5 text-xs font-bold shadow-[2px_2px_0_#252525] transition hover:bg-[#f5f0e7] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none"
              >
                <ArrowLeft size={14} />
                <span>Kembali</span>
              </button>
            </div>
          )}
        </main>

        {/* Footer */}
        <footer className="text-center text-[10px] font-medium text-[#8a8278]">
          Semua data tersimpan aman di perangkatmu.
        </footer>
      </div>
    </div>
  )
}