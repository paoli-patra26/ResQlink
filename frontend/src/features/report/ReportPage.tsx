import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, ArrowRight, Bandage, Cat, CircleHelp, Dog, FlaskConical, ImagePlus, LockKeyhole, Minus, PackageOpen, Pencil, Plus, Search, Send, ShieldAlert, TriangleAlert, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { env } from '@/config/env';
import { ACTIVE_ANIMALS, INCIDENT_CATEGORY, animalLabel } from '@/config/status';
import type { AnimalType, IncidentCategory, IncidentDraft, TriState } from '@/types/domain';
import { useAuth } from '@/services/auth';
import { useCreateIncident } from '@/services/queries';
import { PlaceSearch } from '@/components/search/PlaceSearch';
import { VoiceDescriptionAssist } from './VoiceDescriptionAssist';
import { rememberTracking } from '@/features/cases/tracked';
import { validIndianPhone } from '@/lib/phone';
import { authIsLiveUser } from '@/services/api/session';
import { PawProgress } from '@/design/PawProgress';
import { Button } from '@/components/ui/Button';
import { ErrorSummary, Field, Input, Textarea } from '@/components/ui/Field';
import { RadioCards, Segmented } from '@/components/ui/Controls';
import { Skeleton } from '@/components/ui/States';
import type { PickedLocation } from '@/components/map/LocationPicker';

const LocationPicker = lazy(() => import('@/components/map/LocationPicker'));

/** Lost/found pets have their own Lost / Abandoned flow; everything else is reported here. */
const REPORT_CATEGORIES: IncidentCategory[] = ['injured', 'danger', 'trapped', 'abandoned', 'cruelty', 'other'];

const STEPS = ['What happened', 'The animal', 'Where', 'Review & send'];
const DRAFT_KEY = 'resqlink.reportDraft';
const MAX_FILES = 5;
// Matches the server's upload limit (MAX_UPLOAD_BYTES, 5 MB); videos are not stored by the API.
const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = ['image/jpeg', 'image/png', 'image/webp'];

type Draft = Omit<IncidentDraft, 'photos' | 'category' | 'animalType'> & { category?: IncidentCategory; animalType?: AnimalType };

const EMPTY: Draft = {
  category: undefined,
  animalType: undefined,
  animalCount: 1,
  description: '',
  needsMedical: 'unsure',
  location: null,
  locationUnknown: false,
  occurredAt: '',
  extraInfo: '',
  contactName: '',
  contactPhone: '',
};

const CATEGORY_ICONS: Record<IncidentCategory, React.ReactNode> = {
  injured: <Bandage className="size-5" aria-hidden />,
  danger: <TriangleAlert className="size-5" aria-hidden />,
  abandoned: <PackageOpen className="size-5" aria-hidden />,
  trapped: <LockKeyhole className="size-5" aria-hidden />,
  cruelty: <ShieldAlert className="size-5" aria-hidden />,
  lost_found: <Search className="size-5" aria-hidden />,
  other: <CircleHelp className="size-5" aria-hidden />,
};

const ANIMAL_ICONS: Partial<Record<AnimalType, React.ReactNode>> = {
  dog: <Dog className="size-5" aria-hidden />,
  cat: <Cat className="size-5" aria-hidden />,
};

/** Local date-time string for <input type="datetime-local">. */
function localNow() {
  const d = new Date();
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function loadDraft(): Draft {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    const d: Draft = raw ? { ...EMPTY, ...JSON.parse(raw) } : { ...EMPTY };
    // Only dogs and cats are supported in this version; drop anything else from an older draft.
    if (d.animalType && !ACTIVE_ANIMALS.includes(d.animalType)) d.animalType = undefined;
    if (!d.occurredAt) d.occurredAt = localNow();
    return d;
  } catch {
    return { ...EMPTY, occurredAt: localNow() };
  }
}

export default function ReportPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const create = useCreateIncident();
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [d, setD] = useState<Draft>(() => {
    const draft = loadDraft();
    return user && !draft.contactName ? { ...draft, contactName: user.name.replace(/\s*\(demo[^)]*\)/i, '') } : draft;
  });
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ id: string; message: string }[]>([]);
  const [focusKey, setFocusKey] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
    } catch {
      /* ignore */
    }
  }, [d]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((s) => ({ ...s, [k]: v }));
  const err = (id: string) => errors.find((e) => e.id === id)?.message;

  function validate(s: number) {
    const e: { id: string; message: string }[] = [];
    if (s === 0 && !d.category) e.push({ id: 'cat-group', message: 'Choose what is happening' });
    if (s === 1) {
      if (!d.animalType) e.push({ id: 'animal-group', message: 'Choose the type of animal' });
      if (d.description.trim().length < 10) e.push({ id: 'description', message: 'Describe the animal and situation in a few words (at least 10 characters)' });
    }
    if (s === 2) {
      if (!d.locationUnknown && (!d.location || d.location.precision === 'unavailable')) e.push({ id: 'loc-search', message: 'Place a pin on the map, search a locality, or tick “I don’t know the exact location”' });
      if (d.locationUnknown && !(d.location?.landmark ?? '').trim()) e.push({ id: 'landmark', message: 'Describe roughly where the animal is' });
    }
    if (s === 3) {
      if (!d.occurredAt) e.push({ id: 'occurredAt', message: 'Enter the date and time you saw the animal' });
      else if (new Date(d.occurredAt).getTime() > Date.now() + 5 * 60000) e.push({ id: 'occurredAt', message: 'The date and time cannot be in the future' });
      if (d.contactName.trim().length < 2) e.push({ id: 'contactName', message: 'Enter your name so the rescuer knows who to ask for' });
      if (!d.contactPhone.trim()) e.push({ id: 'contactPhone', message: 'Enter a phone number the rescuer can call' });
      else if (!validIndianPhone(d.contactPhone)) e.push({ id: 'contactPhone', message: 'Enter a valid Indian phone number, e.g. 98450 12345 or +91 98450 12345' });
    }
    return e;
  }

  function go(to: number) {
    if (to > step) {
      const e = validate(step);
      setErrors(e);
      if (e.length) {
        setFocusKey((k) => k + 1);
        return;
      }
    } else setErrors([]);
    setDir(to > step ? 1 : -1);
    setStep(to);
    requestAnimationFrame(() => {
      headingRef.current?.focus();
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    });
  }

  async function submit() {
    const e = [0, 1, 2, 3].flatMap(validate);
    setErrors(e);
    if (e.length) {
      setFocusKey((k) => k + 1);
      return;
    }
    const draft: IncidentDraft = {
      ...d,
      category: d.category!,
      animalType: d.animalType!,
      photos: files,
      location: d.location
        ? { ...d.location, approximate: d.locationUnknown || d.location.approximate }
        : null,
    };
    const res = await create.mutateAsync({ draft, reporterId: user?.id ?? 'anonymous' }).catch(() => null);
    if (!res) return;
    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
    if (res.data.trackingCode) rememberTracking(res.data.caseId, res.data.trackingCode);
    navigate(`/report/done/${encodeURIComponent(res.data.caseId)}`, { state: { source: res.source, trackingCode: res.data.trackingCode } });
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    setFileError(null);
    const next = [...files];
    for (const f of Array.from(list)) {
      if (!ACCEPT.includes(f.type)) {
        setFileError(`${f.name}: only JPEG, PNG or WebP photos are accepted.`);
        continue;
      }
      if (f.size > MAX_BYTES) {
        setFileError(`${f.name} is larger than 5 MB. Try a screenshot of it or a smaller photo.`);
        continue;
      }
      if (next.length >= MAX_FILES) {
        setFileError(`You can attach up to ${MAX_FILES} files.`);
        break;
      }
      next.push(f);
    }
    setFiles(next);
  }

  const previews = useMemo(() => files.map((f) => ({ f, url: URL.createObjectURL(f) })), [files]);
  useEffect(() => () => previews.forEach((p) => URL.revokeObjectURL(p.url)), [previews]);

  const variants = {
    enter: (dd: number) => ({ opacity: 0, x: reduce ? 0 : dd * 28 }),
    center: { opacity: 1, x: 0 },
    exit: (dd: number) => ({ opacity: 0, x: reduce ? 0 : dd * -28 }),
  };

  return (
    <div className="wrap max-w-3xl pt-6 pb-10 md:pt-10">
      {!user && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-ink bg-butter/60 p-4 text-sm" role="note">
          <p>
            <strong>Sign in required:</strong> please sign in to use voice transcription and submit an incident report.
          </p>
          <Link to="/signin" className="inline-flex h-9 items-center rounded-full border-2 border-ink bg-surface px-4 text-xs font-extrabold hover:bg-peach">
            Sign in
          </Link>
        </div>
      )}
      {env.isMocked('incidents') && (
        <div className="mb-5 flex gap-3 rounded-2xl border-2 border-dashed border-ink bg-butter/60 p-4 text-sm" role="note">
          <FlaskConical className="mt-0.5 size-5 shrink-0" aria-hidden />
          <p>
            <strong>Demo mode:</strong> reports are saved only in this browser and are <strong>not sent to rescuers</strong>. If an animal needs help right now, also contact a local rescue group or vet directly.
          </p>
        </div>
      )}
      <PawProgress steps={STEPS} current={step} onJump={(i) => go(i)} />

      <div className="mt-6 rounded-[var(--radius-sheet)] border-2 border-ink bg-surface p-5 shadow-[var(--shadow-pop)] md:p-8">
        <ErrorSummary errors={errors} focusKey={focusKey} />
        <AnimatePresence mode="wait" custom={dir} initial={false}>
          <motion.div key={step} custom={dir} variants={variants} initial="enter" animate="center" exit="exit" transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }} className={cn(errors.length && 'mt-5')}>
            {step === 0 && (
              <section aria-labelledby="h-step">
                <h1 id="h-step" ref={headingRef} tabIndex={-1} className="text-3xl font-semibold outline-none md:text-4xl">
                  What’s <em className="italic-accent">happening?</em>
                </h1>
                <p className="mt-2 text-ink-muted">Pick the closest match. You can add details next.</p>
                <div id="cat-group" tabIndex={-1} className="mt-5 outline-none">
                  <p id="cat-label" className="sr-only">
                    Incident category
                  </p>
                  <RadioCards
                    name="category"
                    labelledBy="cat-label"
                    value={d.category}
                    onChange={(v) => set('category', v)}
                    options={REPORT_CATEGORIES.map((k) => ({ value: k, label: INCIDENT_CATEGORY[k].label, hint: INCIDENT_CATEGORY[k].hint, icon: CATEGORY_ICONS[k] }))}
                  />
                </div>
                <div className="mt-6 border-t border-ink/15 pt-5">
                  <p className="mb-2 text-sm font-bold">Or describe what happened by voice</p>
                  <VoiceDescriptionAssist
                    disabled={!user}
                    onTranscript={(text) =>
                      set('description', d.description.trim() ? `${d.description.trim()}\n${text}` : text)
                    }
                    onApplyExtracted={(patch) => {
                      setD((s) => ({
                        ...s,
                        animalType: patch.animalType ?? s.animalType,
                        animalCount: patch.animalCount ?? s.animalCount,
                        needsMedical: patch.needsMedical ?? s.needsMedical,
                        category: patch.category ?? s.category,
                        extraInfo: patch.locationHint && !s.extraInfo ? `Mentioned location: ${patch.locationHint}` : s.extraInfo,
                      }));
                    }}
                  />
                </div>
              </section>
            )}

            {step === 1 && (
              <section aria-labelledby="h-step" className="space-y-6">
                <div>
                  <h1 id="h-step" ref={headingRef} tabIndex={-1} className="text-3xl font-semibold outline-none md:text-4xl">
                    Tell us about the <em className="italic-accent">animal</em>
                  </h1>
                  <p className="mt-2 text-ink-muted">Only what you know. “Not sure” is always fine.</p>
                </div>
                <div id="animal-group" tabIndex={-1} className="outline-none">
                  <p id="animal-label" className="mb-2 text-sm font-bold">
                    Type of animal
                  </p>
                  <RadioCards
                    name="animal"
                    labelledBy="animal-label"
                    columns={2}
                    value={d.animalType}
                    onChange={(v) => set('animalType', v)}
                    options={ACTIVE_ANIMALS.map((k) => ({ value: k, label: animalLabel(k), icon: ANIMAL_ICONS[k] }))}
                  />
                  <p className="mt-2 text-sm text-ink-muted">ResQLink currently handles dogs and cats. For other animals, please contact a local wildlife or animal welfare group.</p>
                  {err('animal-group') && <p className="mt-2 text-sm font-semibold text-danger-ink">{err('animal-group')}</p>}
                </div>
                <div className="grid gap-6 sm:grid-cols-2">
                  <div>
                    <p id="count-label" className="mb-2 text-sm font-bold">
                      How many animals?
                    </p>
                    <div className="inline-flex h-12 items-center rounded-full border-2 border-ink" role="group" aria-labelledby="count-label">
                      <button type="button" className="grid size-11 place-items-center rounded-full hover:bg-peach" aria-label="One fewer" onClick={() => set('animalCount', Math.max(1, d.animalCount - 1))}>
                        <Minus className="size-4" />
                      </button>
                      <output className="w-10 text-center text-lg font-extrabold" aria-live="polite">
                        {d.animalCount}
                      </output>
                      <button type="button" className="grid size-11 place-items-center rounded-full hover:bg-peach" aria-label="One more" onClick={() => set('animalCount', Math.min(50, d.animalCount + 1))}>
                        <Plus className="size-4" />
                      </button>
                    </div>
                  </div>
                  <div>
                    <p className="mb-2 text-sm font-bold">Needs medical attention?</p>
                    <Segmented<TriState>
                      label="Needs medical attention"
                      value={d.needsMedical}
                      onChange={(v) => set('needsMedical', v)}
                      options={[
                        { value: 'yes', label: 'Yes' },
                        { value: 'no', label: 'No' },
                        { value: 'unsure', label: 'Not sure' },
                      ]}
                    />
                  </div>
                </div>
                <Field label="What do you see?" htmlFor="description" hint="Injuries, behaviour, anything nearby that rescuers should know." error={err('description')}>
                  <VoiceDescriptionAssist
                    disabled={!user}
                    onTranscript={(text) =>
                      set('description', d.description.trim() ? `${d.description.trim()}\n${text}` : text)
                    }
                    onApplyExtracted={(patch) => {
                      setD((s) => ({
                        ...s,
                        animalType: patch.animalType ?? s.animalType,
                        animalCount: patch.animalCount ?? s.animalCount,
                        needsMedical: patch.needsMedical ?? s.needsMedical,
                        category: patch.category ?? s.category,
                        extraInfo: patch.locationHint && !s.extraInfo ? `Mentioned location: ${patch.locationHint}` : s.extraInfo,
                      }));
                    }}
                  />
                  <Textarea
                    id="description"
                    value={d.description}
                    onChange={(e) => set('description', e.target.value)}
                    aria-invalid={Boolean(err('description'))}
                    aria-describedby="description-hint"
                    maxLength={1500}
                    placeholder="e.g. Brown dog limping on the back left leg, scared, near the bus stop"
                  />
                </Field>
                <div>
                  <p className="text-sm font-bold">
                    Photos <span className="font-medium text-ink-muted">(optional)</span>
                  </p>
                  <p id="photos-hint" className="text-sm text-ink-muted">
                    Up to {MAX_FILES} photos, 5 MB each. Photos help rescuers judge urgency.
                  </p>
                  <label
                    htmlFor="photos"
                    className="mt-2 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-ink/50 bg-bg px-4 py-6 text-center transition-colors hover:border-ink hover:bg-peach/50 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-ink"
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      addFiles(e.dataTransfer.files);
                    }}
                  >
                    <ImagePlus className="size-7" aria-hidden />
                    <span className="font-bold">Add photos</span>
                    <span className="text-xs text-ink-muted">Tap to take or choose photos, or drop them here</span>
                    <input id="photos" type="file" accept={ACCEPT.join(',')} multiple className="sr-only" aria-describedby="photos-hint" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
                  </label>
                  {fileError && (
                    <p role="alert" className="mt-2 text-sm font-semibold text-danger-ink">
                      {fileError}
                    </p>
                  )}
                  {previews.length > 0 && (
                    <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
                      {previews.map(({ f, url }, i) => (
                        <li key={url} className="relative aspect-square overflow-hidden rounded-xl border-2 border-ink">
                          {f.type.startsWith('image/') ? <img src={url} alt={`Attachment ${i + 1}`} className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center bg-powder text-xs font-bold">Video</span>}
                          <button type="button" onClick={() => setFiles(files.filter((x) => x !== f))} className="absolute top-1 right-1 grid size-8 place-items-center rounded-full bg-ink text-bg" aria-label={`Remove attachment ${i + 1}`}>
                            <X className="size-4" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            )}

            {step === 2 && (
              <section aria-labelledby="h-step" className="space-y-5">
                <div>
                  <h1 id="h-step" ref={headingRef} tabIndex={-1} className="text-3xl font-semibold outline-none md:text-4xl">
                    Where is <em className="italic-accent">the animal?</em>
                  </h1>
                  <p className="mt-2 text-ink-muted">Your exact location is only shared with verified rescuers.</p>
                </div>
                {!d.locationUnknown && (
                  <div id="loc-search" tabIndex={-1} className="outline-none">
                    <Suspense fallback={<Skeleton className="h-[400px] w-full" />}>
                      <LocationPicker
                        value={d.location?.precision === 'unavailable' ? null : (d.location as PickedLocation | null)}
                        onChange={(v) => set('location', { ...v, landmark: d.location?.landmark })}
                      />
                    </Suspense>
                  </div>
                )}
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border-2 border-ink/20 p-3 has-[:checked]:border-ink has-[:checked]:bg-peach/60">
                  <input type="checkbox" className="mt-1 size-5 accent-ink" checked={Boolean(d.location?.approximate)} disabled={!d.location} onChange={(e) => d.location && set('location', { ...d.location, approximate: e.target.checked })} />
                  <span>
                    <span className="block font-bold">The pin is approximate</span>
                    <span className="block text-sm text-ink-muted">Tick this if you’re not sure of the exact spot.</span>
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border-2 border-ink/20 p-3 has-[:checked]:border-ink has-[:checked]:bg-peach/60">
                  <input type="checkbox" className="mt-1 size-5 accent-ink" checked={d.locationUnknown} onChange={(e) => set('locationUnknown', e.target.checked)} />
                  <span>
                    <span className="block font-bold">I don’t know the exact location</span>
                    <span className="block text-sm text-ink-muted">Describe it below instead, e.g. “near Hebbal flyover, towards the lake”.</span>
                  </span>
                </label>
                {d.locationUnknown && (
                  <div>
                    <p className="mb-2 text-sm font-bold">
                      Which area? <span className="font-medium text-ink-muted">(optional)</span>
                    </p>
                    <PlaceSearch
                      label="Search the nearest area or landmark"
                      placeholder="Nearest area, road or landmark…"
                      initial={d.location?.locality && d.location.locality !== 'Bangalore' ? d.location.locality : ''}
                      onPick={(p) => set('location', { lat: p.lat, lng: p.lng, locality: p.locality, approximate: true, landmark: d.location?.landmark })}
                    />
                    <p className="mt-1.5 text-sm text-ink-muted">Pick the nearest place so the right rescuers are alerted.</p>
                  </div>
                )}
                <Field label="Landmark or directions" htmlFor="landmark" optional={!d.locationUnknown} error={err('landmark')}>
                  <Input
                    id="landmark"
                    value={d.location?.landmark ?? ''}
                    aria-invalid={Boolean(err('landmark'))}
                    onChange={(e) =>
                      set('location', d.location
                        ? { ...d.location, landmark: e.target.value }
                        : { lat: env.mapCenter[0], lng: env.mapCenter[1], locality: 'Bangalore', approximate: true, precision: 'unavailable', landmark: e.target.value })
                    }
                    placeholder="e.g. Opposite the bakery, under the blue car"
                  />
                </Field>
              </section>
            )}

            {step === 3 && (
              <section aria-labelledby="h-step" className="space-y-6">
                <div>
                  <h1 id="h-step" ref={headingRef} tabIndex={-1} className="text-3xl font-semibold outline-none md:text-4xl">
                    Check and <em className="italic-accent">send</em>
                  </h1>
                  <p className="mt-2 text-ink-muted">
                    Fields marked{' '}
                    <span className="font-bold text-danger-ink" aria-hidden>
                      *
                    </span>
                    <span className="sr-only">with an asterisk</span> are required. The rescuer may need to call you.
                  </p>
                </div>
                <fieldset className="grid gap-4 sm:grid-cols-2">
                  <legend className="sr-only">Your details</legend>
                  <Field label="When did you see it?" htmlFor="occurredAt" required error={err('occurredAt')}>
                    <Input id="occurredAt" type="datetime-local" required aria-required value={d.occurredAt} max={localNow()} aria-invalid={Boolean(err('occurredAt'))} onChange={(e) => set('occurredAt', e.target.value)} />
                  </Field>
                  <Field label="Your name" htmlFor="contactName" required error={err('contactName')}>
                    <Input id="contactName" autoComplete="name" required aria-required value={d.contactName} aria-invalid={Boolean(err('contactName'))} onChange={(e) => set('contactName', e.target.value)} />
                  </Field>
                  <Field label="Phone number" htmlFor="contactPhone" required hint="Only shared with the verified rescuer and admins on this case." error={err('contactPhone')} className="sm:col-span-2">
                    <Input id="contactPhone" type="tel" inputMode="tel" autoComplete="tel" required aria-required placeholder="98450 12345" value={d.contactPhone} aria-invalid={Boolean(err('contactPhone'))} onChange={(e) => set('contactPhone', e.target.value)} />
                  </Field>
                  <Field label="Anything else?" htmlFor="extraInfo" optional className="sm:col-span-2">
                    <Textarea id="extraInfo" className="min-h-20" value={d.extraInfo} onChange={(e) => set('extraInfo', e.target.value)} placeholder="e.g. I can stay with the animal for 30 minutes" />
                  </Field>
                </fieldset>
                <div className="rounded-2xl border-2 border-ink bg-bg p-4 md:p-5">
                  <h2 className="font-sans text-sm font-extrabold tracking-wider uppercase">Your report</h2>
                  <dl className="mt-3 divide-y divide-line text-[15px]">
                    <Row label="What happened" onEdit={() => go(0)} value={d.category ? INCIDENT_CATEGORY[d.category].label : '—'} />
                    <Row label="Animal" onEdit={() => go(1)} value={`${d.animalType ? animalLabel(d.animalType) : '—'}${d.animalCount > 1 ? ` × ${d.animalCount}` : ''} · medical help: ${d.needsMedical === 'unsure' ? 'not sure' : d.needsMedical}`} />
                    <Row label="Description" onEdit={() => go(1)} value={d.description || '—'} />
                    <Row label="Photos" onEdit={() => go(1)} value={files.length ? `${files.length} attached` : 'None'} />
                    <Row label="Location" onEdit={() => go(2)} value={d.location ? `${d.location.locality}${d.location.landmark ? ` · ${d.location.landmark}` : ''}${d.locationUnknown || d.location.approximate ? ' (approximate)' : ''}` : '—'} />
                  </dl>
                </div>
                {!user && authIsLiveUser() && (
                  <p role="note" className="rounded-xl border-2 border-ink bg-butter/70 p-3 text-sm font-semibold">
                    Sending a report needs an account (the server only accepts reports from signed-in people).{' '}
                    <Link to="/signin?next=/report" className="underline">
                      Sign in or create an account
                    </Link>
                    . Your answers are kept while you do.
                  </p>
                )}
                {!user && !authIsLiveUser() && (
                  <p className="rounded-xl bg-powder/60 p-3 text-sm">
                    You’re not signed in. That’s fine: after sending you get a case ID and a private tracking code to follow this report.{' '}
                    <Link to="/signin?next=/report" className="font-bold underline">
                      Sign in
                    </Link>{' '}
                    if you’d rather see it in My Reports.
                  </p>
                )}
                {create.isError && (
                  <p role="alert" className="rounded-xl border-2 border-danger-ink bg-rose/40 p-3 text-sm font-semibold text-danger-ink">
                    Your report was not sent: {(create.error as Error).message} Your answers are saved. Please try again.
                  </p>
                )}
              </section>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Sticky actions */}
      <div className="safe-bottom sticky bottom-[76px] z-20 mt-5 flex items-center justify-between gap-3 rounded-2xl bg-bg/90 py-3 backdrop-blur lg:bottom-0">
        {step > 0 ? (
          <Button variant="ghost" icon={<ArrowLeft className="size-4" aria-hidden />} onClick={() => go(step - 1)}>
            Back
          </Button>
        ) : (
          <span />
        )}
        {step < STEPS.length - 1 ? (
          <Button size="lg" iconRight={<ArrowRight className="size-4" aria-hidden />} onClick={() => go(step + 1)}>
            Continue
          </Button>
        ) : (
          <Button size="lg" loading={create.isPending} icon={!create.isPending && <Send className="size-4" aria-hidden />} onClick={submit}>
            {create.isPending ? 'Sending report…' : 'Send report'}
          </Button>
        )}
      </div>
    </div>
  );
}

function Row({ label, value, onEdit }: { label: string; value: string; onEdit: () => void }) {
  return (
    <div className="flex items-start gap-3 py-2.5">
      <dt className="w-28 shrink-0 text-sm font-bold text-ink-muted">{label}</dt>
      <dd className="min-w-0 flex-1 break-words">{value}</dd>
      <button type="button" onClick={onEdit} className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs font-bold hover:bg-peach" aria-label={`Edit ${label.toLowerCase()}`}>
        <Pencil className="size-3.5" aria-hidden /> Edit
      </button>
    </div>
  );
}
