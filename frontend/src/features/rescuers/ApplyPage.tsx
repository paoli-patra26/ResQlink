import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, EyeOff, FileText, Image as ImageIcon, Lock, MapPinned, Paperclip, Send, ShieldCheck, User, X } from 'lucide-react';
import { useAuth } from '@/services/auth';
import { useMyApplication, useSubmitApplication } from '@/services/queries';
import type { ApplicationInput } from '@/services/directory';
import type { LatLng, RescuerApplication } from '@/types/domain';
import { DemoBadge } from '@/components/ui/Badge';
import { Button, ButtonLink, IconButton } from '@/components/ui/Button';
import { PageHeader, SectionLabel } from '@/components/ui/Card';
import { Chip, RadioCards } from '@/components/ui/Controls';
import { ErrorSummary, Field, Input, Textarea } from '@/components/ui/Field';
import { authIsLiveUser } from '@/services/api/session';
import { ErrorState, Skeleton } from '@/components/ui/States';
import { PlaceSearch } from '@/components/search/PlaceSearch';
import { cn } from '@/lib/cn';
import { BackLink } from '@/features/community/kit';
import { ApplicationStatusCard } from './ApplicationStatus';
import { SKILL_OPTIONS } from './meta';

/* ---------- validation ---------- */

/** Optional +91 / 91 / 0 prefix, then 10 digits starting 6-9. Spaces and dashes allowed. */
const PHONE_RE = /^(?:\+?91|0)?[6-9]\d{9}$/;
const cleanPhone = (v: string) => v.replace(/[\s-]/g, '');
const normalisePhone = (v: string) => `+91 ${cleanPhone(v).slice(-10).replace(/(\d{5})(\d{5})/, '$1 $2')}`;

const MIN_EXPERIENCE = 30;
const MAX_FILES = 5;
const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

const schema = z.object({
  fullName: z.string().trim().min(2, 'Enter your full name').max(80, 'Keep your name under 80 characters'),
  phone: z
    .string()
    .trim()
    .min(1, 'Enter a mobile number so an admin can reach you')
    .refine((v) => PHONE_RE.test(cleanPhone(v)), 'Enter a 10-digit Indian mobile number, e.g. 98450 12345'),
  email: z.union([z.literal(''), z.string().trim().email('Enter a valid email address, or leave it empty')]),
  kind: z.enum(['individual', 'organisation']),
  serviceArea: z.string().trim().min(2, 'Choose or type the area you usually cover').max(80, 'Keep the area under 80 characters'),
  yearsExperience: z
    .string()
    .trim()
    .min(1, 'Enter your years of experience (0 is fine)')
    .refine((v) => /^\d{1,2}$/.test(v), 'Enter a whole number of years, 0 or more'),
  experience: z.string().trim().min(MIN_EXPERIENCE, `Describe your experience in at least ${MIN_EXPERIENCE} characters`).max(2000, 'Keep this under 2,000 characters'),
  previousCases: z.string().trim().min(10, 'Tell us about at least one animal you have helped').max(2000, 'Keep this under 2,000 characters'),
  training: z.string().trim().max(600, 'Keep this under 600 characters'),
  skills: z.array(z.string()).min(1, 'Choose at least one thing you can help with'),
  availabilityNote: z.string().trim().max(200, 'Keep this under 200 characters'),
});
type Values = z.infer<typeof schema>;

const IDS: Record<keyof Values, string> = {
  fullName: 'ap-name',
  phone: 'ap-phone',
  email: 'ap-email',
  kind: 'ap-kind',
  serviceArea: 'ap-area',
  yearsExperience: 'ap-years',
  experience: 'ap-experience',
  previousCases: 'ap-cases',
  training: 'ap-training',
  skills: 'ap-skills',
  availabilityNote: 'ap-availability',
};
const ORDER = Object.keys(IDS) as (keyof Values)[];

/* ---------- page ---------- */

export default function ApplyPage() {
  const { user, can } = useAuth();
  const q = useMyApplication(user?.id);
  const [reapplying, setReapplying] = useState(false);
  if (!user) return null; // RequireAuth guards this route

  const app = q.data?.data ?? null;
  const showStatus = app && !(app.state === 'rejected' && reapplying);

  return (
    <div className="wrap pb-20">
      <div className="pt-6">
        <BackLink to="/rescuers">Back to rescuers</BackLink>
      </div>
      <PageHeader
        className="pt-4 md:pt-6"
        label="Join the rescue network"
        title={
          <>
            Become a <em className="italic-accent">rescuer</em>
          </>
        }
        lead="Tell us how you already help animals in Bangalore. An admin reviews every application before anyone is listed or can take part in a rescue."
        actions={<DemoBadge source={q.data?.source} />}
      />

      {q.isPending ? (
        <div role="status" aria-label="Loading your application" className="max-w-3xl">
          <Skeleton className="h-56 w-full rounded-[var(--radius-card)]" />
        </div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={q.refetch} className="max-w-3xl" />
      ) : user.role === 'admin' ? (
        <AdminNote />
      ) : !app && can('rescuer') ? (
        <VerifiedNote />
      ) : showStatus ? (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
          <ApplicationStatusCard application={app} onReapply={() => setReapplying(true)} />
          <div className="self-start">
            <HowItWorks current={app.state === 'pending' ? 2 : 3} />
          </div>
        </div>
      ) : (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-10">
          <ApplicationForm userId={user.id} userName={user.name} userEmail={user.email} previous={app ?? undefined} onSubmitted={() => setReapplying(false)} />
          <aside className="flex flex-col gap-5 lg:sticky lg:top-24 lg:self-start">
            <HowItWorks current={1} />
            <PrivacyNote />
          </aside>
        </div>
      )}
    </div>
  );
}

/* ---------- form ---------- */

const Req = () => (
  <span className="ml-0.5 text-danger-ink" aria-hidden>
    *
  </span>
);

function ApplicationForm({
  userId,
  userName,
  userEmail,
  previous,
  onSubmitted,
}: {
  userId: string;
  userName: string;
  userEmail?: string;
  previous?: RescuerApplication;
  onSubmitted: () => void;
}) {
  const submit = useSubmitApplication();
  const [focusKey, setFocusKey] = useState(0);
  const [point, setPoint] = useState<LatLng | undefined>(previous?.serviceAreaPoint);
  const [picked, setPicked] = useState<string | null>(previous?.serviceAreaPoint ? previous.serviceArea : null);
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const {
    register,
    control,
    handleSubmit,
    watch,
    formState: { errors, isSubmitted },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      fullName: previous?.fullName ?? userName.replace(/\s*\(.*\)\s*$/, ''),
      phone: previous?.phone ?? '',
      email: previous?.email ?? userEmail ?? '',
      kind: previous?.kind ?? 'individual',
      serviceArea: previous?.serviceArea ?? '',
      yearsExperience: previous ? String(previous.yearsExperience) : '',
      experience: previous?.experience ?? '',
      previousCases: previous?.previousCases ?? '',
      training: previous?.training ?? '',
      skills: previous?.skills ?? [],
      availabilityNote: previous?.availabilityNote ?? '',
    },
  });

  const experienceLen = watch('experience').trim().length;
  const summary = isSubmitted ? ORDER.flatMap((k) => (errors[k]?.message ? [{ id: IDS[k], message: errors[k]!.message! }] : [])) : [];
  const describe = (k: keyof Values, hint = false) => [hint && `${IDS[k]}-hint`, errors[k] && `${IDS[k]}-error`].filter(Boolean).join(' ') || undefined;

  const onFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const chosen = [...(e.target.files ?? [])];
    e.target.value = '';
    const problems: string[] = [];
    const next = [...files];
    for (const f of chosen) {
      if (!ACCEPT.includes(f.type)) problems.push(`${f.name} is not a JPEG, PNG, WebP or PDF.`);
      else if (f.size > MAX_BYTES) problems.push(`${f.name} is larger than 10 MB.`);
      else if (next.some((x) => x.name === f.name && x.size === f.size)) continue;
      else if (next.length >= MAX_FILES) {
        problems.push(`You can attach up to ${MAX_FILES} files.`);
        break;
      } else next.push(f);
    }
    setFiles(next);
    setFileError(problems.length ? problems.join(' ') : null);
  };

  const onValid = (v: Values) => {
    const input: ApplicationInput = {
      fullName: v.fullName,
      phone: normalisePhone(v.phone),
      email: v.email || undefined,
      kind: v.kind,
      serviceArea: v.serviceArea,
      serviceAreaPoint: point,
      yearsExperience: Number(v.yearsExperience),
      experience: v.experience,
      previousCases: v.previousCases,
      training: v.training || undefined,
      skills: v.skills,
      availabilityNote: v.availabilityNote || undefined,
      evidence: files,
    };
    submit.mutate(
      { input, userId },
      {
        onSuccess: () => {
          onSubmitted();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={handleSubmit(onValid, () => setFocusKey((k) => k + 1))} className="flex min-w-0 flex-col gap-6" aria-describedby="ap-required-note">
      {previous?.state === 'rejected' && (
        <p className="rounded-[var(--radius-input)] border-2 border-ink/20 bg-peach/60 p-4 text-sm">
          We've filled in your previous answers. Update anything the reviewer asked about{previous.rejectionReason ? `: “${previous.rejectionReason}”` : '.'}
        </p>
      )}
      <p id="ap-required-note" className="text-sm text-ink-muted">
        Fields marked <span className="font-bold text-danger-ink">*</span> are required.
      </p>
      <ErrorSummary errors={summary} focusKey={focusKey} />
      {authIsLiveUser() && (
        <p role="note" className="rounded-xl border-2 border-dashed border-ink/40 bg-butter/50 p-3 text-sm">
          <strong>Heads-up:</strong> your name, phone, area, skills and availability are saved with your application. Experience, previous cases, training and documents can’t be stored by the server yet; an admin may ask you for them when reviewing.
        </p>
      )}

      <FormSection n={1} title="About you" lead="Only the ResQLink team sees your contact details.">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={<>Full name<Req /></>} htmlFor={IDS.fullName} error={errors.fullName?.message} className="sm:col-span-2">
            <Input id={IDS.fullName} autoComplete="name" aria-required aria-invalid={Boolean(errors.fullName)} aria-describedby={describe('fullName')} {...register('fullName')} />
          </Field>
          <Field label={<>Mobile number<Req /></>} htmlFor={IDS.phone} hint="Admins only. Never shown publicly." error={errors.phone?.message}>
            <Input id={IDS.phone} type="tel" inputMode="tel" autoComplete="tel" placeholder="98450 12345" aria-required aria-invalid={Boolean(errors.phone)} aria-describedby={describe('phone', true)} {...register('phone')} />
          </Field>
          <Field label="Email" optional htmlFor={IDS.email} hint="For review updates." error={errors.email?.message}>
            <Input id={IDS.email} type="email" autoComplete="email" inputMode="email" aria-invalid={Boolean(errors.email)} aria-describedby={describe('email', true)} {...register('email')} />
          </Field>
        </div>
        <fieldset className="mt-5 flex flex-col gap-2">
          <legend id={IDS.kind} tabIndex={-1} className="mb-1.5 text-sm font-bold">
            Are you applying as<Req />
          </legend>
          <Controller
            control={control}
            name="kind"
            render={({ field }) => (
              <RadioCards<'individual' | 'organisation'>
                name="ap-kind"
                labelledBy={IDS.kind}
                value={field.value}
                onChange={field.onChange}
                options={[
                  { value: 'individual', label: 'An individual', hint: 'You rescue, feed or foster yourself', icon: <User className="size-5" aria-hidden /> },
                  { value: 'organisation', label: 'An organisation', hint: 'A trust, NGO or volunteer group', icon: <Building2 className="size-5" aria-hidden /> },
                ]}
              />
            )}
          />
        </fieldset>
      </FormSection>

      <FormSection n={2} title="Where you help" lead="Shown publicly only as an approximate area, never a home address.">
        <Controller
          control={control}
          name="serviceArea"
          render={({ field }) => (
            <div className="flex flex-col gap-1.5">
              <p id={`${IDS.serviceArea}-label`} className="text-sm font-bold">
                Service area<Req />
              </p>
              <p id={`${IDS.serviceArea}-hint`} className="text-sm text-ink-muted">
                Search for the neighbourhood you usually cover, e.g. Koramangala or Yelahanka. You can also just type it.
              </p>
              <div id={IDS.serviceArea} tabIndex={-1} className="rounded-full focus:outline-none">
                <PlaceSearch
                  label="Service area: search for your neighbourhood"
                  placeholder="Search a neighbourhood or area"
                  initial={field.value}
                  onQueryChange={(t) => {
                    field.onChange(t);
                    setPoint(undefined);
                    setPicked(null);
                  }}
                  onSubmitText={(t) => field.onChange(t.trim())}
                  onPick={(p) => {
                    const area = p.locality || p.name;
                    field.onChange(area);
                    setPoint({ lat: p.lat, lng: p.lng });
                    setPicked(area);
                  }}
                />
              </div>
              {picked && (
                <p className="inline-flex items-center gap-1.5 text-sm font-semibold" role="status">
                  <MapPinned className="size-4 shrink-0" aria-hidden />
                  Saved as “{picked}” (approximate area)
                </p>
              )}
              {errors.serviceArea && (
                <p id={`${IDS.serviceArea}-error`} className="text-sm font-semibold text-danger-ink">
                  {errors.serviceArea.message}
                </p>
              )}
            </div>
          )}
        />
      </FormSection>

      <FormSection n={3} title="Your experience" lead="There's no fixed requirement. Tell us honestly what you have done so far.">
        <div className="flex flex-col gap-5">
          <Field label={<>Years helping animals<Req /></>} htmlFor={IDS.yearsExperience} hint="0 is fine if you are just starting." error={errors.yearsExperience?.message} className="sm:max-w-56">
            <Input id={IDS.yearsExperience} type="number" inputMode="numeric" min={0} max={99} step={1} aria-required aria-invalid={Boolean(errors.yearsExperience)} aria-describedby={describe('yearsExperience', true)} {...register('yearsExperience')} />
          </Field>
          <Field
            label={<>Relevant experience<Req /></>}
            htmlFor={IDS.experience}
            hint={
              <>
                Feeding routes, fostering, vet visits, community dogs you look after.{' '}
                <span className={cn('font-semibold', experienceLen >= MIN_EXPERIENCE ? 'text-ok-ink' : 'text-ink-muted')}>
                  {experienceLen < MIN_EXPERIENCE ? `${experienceLen} of ${MIN_EXPERIENCE} characters minimum` : 'Looks good'}
                </span>
              </>
            }
            error={errors.experience?.message}
          >
            <Textarea id={IDS.experience} aria-required aria-invalid={Boolean(errors.experience)} aria-describedby={describe('experience', true)} {...register('experience')} />
          </Field>
          <Field label={<>Previous rescue cases<Req /></>} htmlFor={IDS.previousCases} hint="A few animals you have helped: what happened and what you did." error={errors.previousCases?.message}>
            <Textarea id={IDS.previousCases} aria-required aria-invalid={Boolean(errors.previousCases)} aria-describedby={describe('previousCases', true)} {...register('previousCases')} />
          </Field>
          <Field label="Training or qualifications" optional htmlFor={IDS.training} hint="Workshops, courses or vet training, if any. Not required to apply." error={errors.training?.message}>
            <Textarea id={IDS.training} className="min-h-20" aria-invalid={Boolean(errors.training)} aria-describedby={describe('training', true)} {...register('training')} />
          </Field>
        </div>
      </FormSection>

      <FormSection n={4} title="Skills and availability">
        <Controller
          control={control}
          name="skills"
          render={({ field }) => (
            <div className="flex flex-col gap-2">
              <p id={`${IDS.skills}-label`} className="text-sm font-bold">
                What can you help with?<Req />
              </p>
              <p id={`${IDS.skills}-hint`} className="text-sm text-ink-muted">
                Choose all that apply.
              </p>
              <div
                id={IDS.skills}
                tabIndex={-1}
                role="group"
                aria-labelledby={`${IDS.skills}-label`}
                aria-describedby={describe('skills', true)}
                className="flex flex-wrap gap-2 rounded-xl focus:outline-none"
              >
                {SKILL_OPTIONS.map((s) => {
                  const on = field.value.includes(s);
                  return (
                    <Chip key={s} selected={on} onClick={() => field.onChange(on ? field.value.filter((x) => x !== s) : [...field.value, s])}>
                      {s}
                    </Chip>
                  );
                })}
              </div>
              {errors.skills && (
                <p id={`${IDS.skills}-error`} className="text-sm font-semibold text-danger-ink">
                  {errors.skills.message}
                </p>
              )}
            </div>
          )}
        />
        <Field label="When are you usually free?" optional htmlFor={IDS.availabilityNote} hint="e.g. Evenings and weekends, or nights in an emergency." error={errors.availabilityNote?.message} className="mt-5">
          <Input id={IDS.availabilityNote} aria-invalid={Boolean(errors.availabilityNote)} aria-describedby={describe('availabilityNote', true)} {...register('availabilityNote')} />
        </Field>
      </FormSection>

      <FormSection n={5} title="Supporting photos or documents" lead="Optional. Photos of animals you've helped, a vet's note or a workshop certificate. Seen by admins only.">
        <div className="flex flex-col gap-3">
          <label
            htmlFor="ap-files"
            className={cn(
              'flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-[var(--radius-card)] border-2 border-dashed border-ink/45 bg-bg px-4 py-5 text-center text-sm font-bold transition-colors hover:border-ink hover:bg-peach/40 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink',
              files.length >= MAX_FILES && 'pointer-events-none opacity-50',
            )}
          >
            <Paperclip className="size-5" aria-hidden />
            {files.length ? 'Add more files' : 'Choose files'}
            <span id="ap-files-hint" className="font-medium text-ink-muted">
              JPEG, PNG, WebP or PDF · up to {MAX_FILES} files · 10 MB each
            </span>
            <input
              ref={fileRef}
              id="ap-files"
              type="file"
              multiple
              accept={ACCEPT.join(',')}
              disabled={files.length >= MAX_FILES}
              className="sr-only"
              aria-describedby={['ap-files-hint', fileError && 'ap-files-error'].filter(Boolean).join(' ')}
              onChange={onFiles}
            />
          </label>
          {fileError && (
            <p id="ap-files-error" role="alert" className="text-sm font-semibold text-danger-ink">
              {fileError}
            </p>
          )}
          {files.length > 0 && (
            <ul className="flex flex-col gap-2" aria-label="Attached files">
              {files.map((f, i) => (
                <li key={`${f.name}-${f.size}`} className="flex items-center gap-3 rounded-[var(--radius-input)] border border-line bg-surface py-1 pr-1 pl-3">
                  {f.type.startsWith('image/') ? <ImageIcon className="size-4 shrink-0" aria-hidden /> : <FileText className="size-4 shrink-0" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{f.name}</span>
                    <span className="block text-xs text-ink-muted">{(f.size / (1024 * 1024)).toFixed(1)} MB</span>
                  </span>
                  <IconButton
                    label={`Remove ${f.name}`}
                    onClick={() => {
                      setFiles(files.filter((_, j) => j !== i));
                      setFileError(null);
                      fileRef.current?.focus();
                    }}
                  >
                    <X className="size-4" aria-hidden />
                  </IconButton>
                </li>
              ))}
            </ul>
          )}
        </div>
      </FormSection>

      {submit.isError && (
        <p role="alert" className="rounded-[var(--radius-input)] border-2 border-danger-ink bg-rose/40 p-3 text-sm font-semibold text-danger-ink">
          We couldn't send your application: {submit.error instanceof Error ? submit.error.message : 'please try again.'}
        </p>
      )}

      <div className="flex flex-col gap-3 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-start gap-2 text-sm text-ink-muted sm:max-w-sm">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          After you submit, an admin reviews your application. You'll see its status here.
        </p>
        <Button type="submit" size="lg" loading={submit.isPending} icon={<Send className="size-4" aria-hidden />}>
          Submit application
        </Button>
      </div>
    </form>
  );
}

function FormSection({ n, title, lead, children }: { n: number; title: string; lead?: string; children: ReactNode }) {
  const id = `ap-section-${n}`;
  return (
    <section aria-labelledby={id} className="rounded-[var(--radius-card)] border border-line bg-surface p-5 shadow-[var(--shadow-soft)] md:p-6">
      <div className="mb-5 flex items-start gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-full border-2 border-ink bg-peach font-display text-sm font-semibold" aria-hidden>
          {n}
        </span>
        <div className="min-w-0">
          <h2 id={id} className="text-2xl font-semibold">
            {title}
          </h2>
          {lead && <p className="mt-1 text-sm text-ink-muted">{lead}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/* ---------- aside ---------- */

const STEPS = [
  { title: 'You apply', body: 'Share your experience, area and skills.' },
  { title: 'An admin reviews', body: 'Every application is checked by hand. This usually takes a few days.' },
  { title: 'You are verified', body: 'You appear in the directory and can accept cases near you.' },
];

function HowItWorks({ current }: { current: 1 | 2 | 3 }) {
  return (
    <section aria-labelledby="how-title" className="rounded-[var(--radius-card)] border-2 border-ink bg-butter/40 p-5">
      <SectionLabel>Verification</SectionLabel>
      <h2 id="how-title" className="mt-2 text-xl font-semibold">
        How it <em className="italic-accent">works</em>
      </h2>
      <ol className="mt-4 flex flex-col gap-4">
        {STEPS.map((s, i) => {
          const n = i + 1;
          const state = n < current ? 'done' : n === current ? 'current' : 'todo';
          return (
            <li key={s.title} className="flex gap-3" aria-current={state === 'current' ? 'step' : undefined}>
              <span
                className={cn(
                  'grid size-8 shrink-0 place-items-center rounded-full border-2 border-ink text-sm font-extrabold',
                  state === 'done' ? 'bg-pistachio' : state === 'current' ? 'bg-apricot' : 'bg-surface',
                )}
                aria-hidden
              >
                {n}
              </span>
              <div>
                <p className="font-bold">
                  {s.title}
                  {state === 'current' && <span className="sr-only"> (current step)</span>}
                  {state === 'done' && <span className="sr-only"> (done)</span>}
                </p>
                <p className="text-sm text-ink-muted">{s.body}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function PrivacyNote() {
  return (
    <section aria-labelledby="privacy-title" className="rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <h2 id="privacy-title" className="font-sans text-base font-extrabold">
        What is shown publicly
      </h2>
      <ul className="mt-3 flex flex-col gap-3 text-sm">
        <li className="flex gap-2.5">
          <MapPinned className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>Your name, skills and service area, shown only as an approximate area.</span>
        </li>
        <li className="flex gap-2.5">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>Your phone number and email are seen by admins only.</span>
        </li>
        <li className="flex gap-2.5">
          <EyeOff className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>Supporting files are used for verification and never published.</span>
        </li>
      </ul>
    </section>
  );
}

function VerifiedNote() {
  return (
    <div className="max-w-2xl rounded-[var(--radius-card)] border-2 border-ink bg-pistachio/50 p-6 shadow-[var(--shadow-pop)]">
      <h2 className="text-2xl font-semibold">
        You're already a verified <em className="italic-accent">rescuer</em>
      </h2>
      <p className="mt-2 text-ink-muted">There's nothing to apply for. Released cases near you are waiting in Reports.</p>
      <ButtonLink to="/reports" className="mt-4">
        Go to Reports
      </ButtonLink>
    </div>
  );
}

function AdminNote() {
  return (
    <div className="max-w-2xl rounded-[var(--radius-card)] border-2 border-ink bg-powder/50 p-6">
      <h2 className="text-2xl font-semibold">Admins don't need to apply</h2>
      <p className="mt-2 text-ink-muted">You can already work on cases. Review incoming rescuer applications from the admin area.</p>
      <ButtonLink to="/admin" className="mt-4">
        Open admin
      </ButtonLink>
    </div>
  );
}
