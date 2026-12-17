import { PackageOpen } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Cat, Dog, ImagePlus, Search, Send, Trash2, HandHeart } from 'lucide-react';
import { Sheet } from '@/components/ui/Sheet';
import { Button } from '@/components/ui/Button';
import { ErrorSummary, Field, Input, Select, Textarea } from '@/components/ui/Field';
import { RadioCards } from '@/components/ui/Controls';
import { ACTIVE_ANIMALS, animalLabel } from '@/config/status';
import { LOCALITIES } from '@/data/localities';
import { useAuth } from '@/services/auth';
import { useCreateLostFound } from '@/services/queries';
import type { AnimalType } from '@/types/domain';
import { localityPoint, SignInPrompt } from '@/features/community/kit';

/** Only the animals this version supports can be selected. */
const ANIMALS = ACTIVE_ANIMALS as [AnimalType, ...AnimalType[]];
const MAX_BYTES = 5 * 1024 * 1024; // server upload limit
const ACCEPT = ['image/jpeg', 'image/png', 'image/webp'];

function todayLocal() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

const schema = z.object({
  kind: z.enum(['lost', 'found', 'abandoned'], { message: 'Tell us whether this animal is lost, found or abandoned' }),
  animalType: z.enum(ANIMALS, { message: 'Choose the type of animal' }),
  name: z.string().trim().max(40, 'Keep the name under 40 characters'),
  colour: z.string().trim().min(3, 'Describe the colour, e.g. “brown with white chest”').max(80, 'Keep the colour under 80 characters'),
  marks: z.string().trim().max(160, 'Keep marks under 160 characters'),
  breed: z.string().trim().max(60, 'Keep the breed under 60 characters'),
  description: z.string().trim().min(15, 'Add a few details (at least 15 characters)').max(1500, 'Keep the description under 1,500 characters'),
  locality: z.string().min(1, 'Choose the area where it happened'),
  date: z
    .string()
    .min(1, 'Choose the date')
    .refine((v) => v <= todayLocal(), 'The date cannot be in the future'),
});
type Values = z.infer<typeof schema>;

const IDS: Record<keyof Values, string> = {
  kind: 'lf-kind',
  animalType: 'lf-animal',
  name: 'lf-name',
  colour: 'lf-colour',
  marks: 'lf-marks',
  breed: 'lf-breed',
  description: 'lf-description',
  locality: 'lf-locality',
  date: 'lf-date',
};

export function ReportLostFoundSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { user } = useAuth();
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Report a lost or found pet"
      description="Your listing shows an approximate area only. People who recognise the pet contact you through the ResQLink team, never directly."
    >
      {user ? (
        <ListingForm authorName={user.name} onDone={() => onOpenChange(false)} />
      ) : (
        <SignInPrompt title="Sign in to post a listing" body="An account lets the ResQLink team pass on messages from anyone who recognises the pet." />
      )}
    </Sheet>
  );
}

function ListingForm({ authorName, onDone }: { authorName: string; onDone: () => void }) {
  const navigate = useNavigate();
  const create = useCreateLostFound();
  const [focusKey, setFocusKey] = useState(0);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitted },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: '', colour: '', marks: '', breed: '', description: '', locality: '', date: todayLocal() },
  });

  const setFile = (file: File | null) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    if (!file) {
      setPhoto(null);
      return;
    }
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    setPhoto({ file, url });
  };

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    if (!ACCEPT.includes(file.type)) {
      setPhotoError('Use a JPEG, PNG or WebP photo.');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_BYTES) {
      setPhotoError('That photo is larger than 5 MB. Choose a smaller one.');
      e.target.value = '';
      return;
    }
    setPhotoError(null);
    setFile(file);
  };

  const removePhoto = () => {
    setFile(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const summary = isSubmitted ? (Object.keys(IDS) as (keyof Values)[]).flatMap((k) => (errors[k]?.message ? [{ id: IDS[k], message: errors[k]!.message! }] : [])) : [];
  const describe = (k: keyof Values, hint = false) => [hint && `${IDS[k]}-hint`, errors[k] && `${IDS[k]}-error`].filter(Boolean).join(' ') || undefined;

  const onValid = (v: Values) => {
    const location = localityPoint(v.locality)!;
    create.mutate(
      {
        listing: {
          kind: v.kind,
          animalType: v.animalType,
          name: v.name || undefined,
          colour: v.colour,
          marks: v.marks || undefined,
          breed: v.breed || undefined,
          description: v.description,
          location,
          date: new Date(`${v.date}T12:00:00`).toISOString(),
          photos: photo ? [photo.file] : [],
        },
        authorName,
      },
      {
        onSuccess: (res) => {
          onDone();
          navigate(`/lost-found/${res.data.id}`);
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={handleSubmit(onValid, () => setFocusKey((k) => k + 1))} className="flex flex-col gap-5">
      <ErrorSummary errors={summary} focusKey={focusKey} />

      <fieldset className="flex flex-col gap-2">
        <legend id={IDS.kind} className="mb-1.5 text-sm font-bold">
          Is this pet lost or found?
        </legend>
        <Controller
          control={control}
          name="kind"
          render={({ field }) => (
            <RadioCards<'lost' | 'found' | 'abandoned'>
              name="lf-kind"
              labelledBy={IDS.kind}
              value={field.value}
              onChange={field.onChange}
              options={[
                { value: 'lost', label: 'I lost my pet', hint: 'Your own pet is missing', icon: <Search className="size-5" aria-hidden /> },
                { value: 'abandoned', label: 'I saw an abandoned animal', hint: 'Left behind, tied up or dumped', icon: <PackageOpen className="size-5" aria-hidden /> },
                { value: 'found', label: 'I found a pet', hint: 'You are keeping or saw someone’s pet', icon: <HandHeart className="size-5" aria-hidden /> },
              ]}
            />
          )}
        />
        {errors.kind && <p className="text-sm font-semibold text-danger-ink">{errors.kind.message}</p>}
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend id={IDS.animalType} tabIndex={-1} className="mb-1.5 text-sm font-bold">
          Which animal?
        </legend>
        <Controller
          control={control}
          name="animalType"
          render={({ field }) => (
            <RadioCards<AnimalType>
              name="lf-animal"
              labelledBy={IDS.animalType}
              value={field.value}
              onChange={field.onChange}
              options={ANIMALS.map((a) => ({ value: a, label: animalLabel(a), icon: a === 'cat' ? <Cat className="size-5" aria-hidden /> : <Dog className="size-5" aria-hidden /> }))}
            />
          )}
        />
        {errors.animalType && <p className="text-sm font-semibold text-danger-ink">{errors.animalType.message}</p>}
      </fieldset>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Name" htmlFor={IDS.name} optional error={errors.name?.message}>
          <Input id={IDS.name} placeholder="If you know it" aria-invalid={Boolean(errors.name)} aria-describedby={describe('name')} {...register('name')} />
        </Field>
        <Field label="Colour" htmlFor={IDS.colour} error={errors.colour?.message}>
          <Input id={IDS.colour} placeholder="e.g. Brown with white chest" aria-invalid={Boolean(errors.colour)} aria-describedby={describe('colour')} {...register('colour')} />
        </Field>
        <Field label="Breed" htmlFor={IDS.breed} optional error={errors.breed?.message}>
          <Input id={IDS.breed} placeholder="e.g. Indie" aria-invalid={Boolean(errors.breed)} aria-describedby={describe('breed')} {...register('breed')} />
        </Field>
      </div>

      <Field label="Distinguishing marks" htmlFor={IDS.marks} optional hint="Collar, notched ear, short tail, scars: anything that helps a match." error={errors.marks?.message}>
        <Input id={IDS.marks} aria-invalid={Boolean(errors.marks)} aria-describedby={describe('marks', true)} {...register('marks')} />
      </Field>

      <Field label="What happened?" htmlFor={IDS.description} hint="Where and when they were last seen, temperament, anything people should know." error={errors.description?.message}>
        <Textarea id={IDS.description} aria-invalid={Boolean(errors.description)} aria-describedby={describe('description', true)} {...register('description')} />
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Area" htmlFor={IDS.locality} hint="Shown as an approximate area." error={errors.locality?.message}>
          <Select id={IDS.locality} aria-invalid={Boolean(errors.locality)} aria-describedby={describe('locality', true)} {...register('locality')}>
            <option value="" disabled>
              Choose an area
            </option>
            {LOCALITIES.map((l) => (
              <option key={l.name} value={l.name}>
                {l.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date" htmlFor={IDS.date} hint="When they went missing or were found." error={errors.date?.message}>
          <Input id={IDS.date} type="date" max={todayLocal()} aria-invalid={Boolean(errors.date)} aria-describedby={describe('date', true)} {...register('date')} />
        </Field>
      </div>

      <Field label="Photo" htmlFor="lf-photo" optional hint="JPEG, PNG or WebP, up to 5 MB. A clear face or side photo helps the most." error={photoError ?? undefined}>
        {photo ? (
          <div className="flex items-center gap-4 rounded-[var(--radius-input)] border-2 border-ink/70 p-2">
            <img src={photo.url} alt="Your selected upload, preview" className="size-20 rounded-md object-cover" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">{photo.file.name}</p>
              <p className="text-xs text-ink-muted">{(photo.file.size / (1024 * 1024)).toFixed(1)} MB</p>
            </div>
            <Button variant="quiet" size="sm" onClick={removePhoto} icon={<Trash2 className="size-4" aria-hidden />}>
              Remove photo
            </Button>
          </div>
        ) : (
          <label
            htmlFor="lf-photo"
            className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-[var(--radius-input)] border-2 border-dashed border-ink/50 bg-bg px-4 py-5 text-center text-sm font-bold hover:border-ink has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ink"
          >
            <ImagePlus className="size-6" aria-hidden />
            Choose a photo
          </label>
        )}
        <input
          ref={fileRef}
          id="lf-photo"
          type="file"
          accept={ACCEPT.join(',')}
          className="sr-only"
          aria-describedby={['lf-photo-hint', photoError && 'lf-photo-error'].filter(Boolean).join(' ')}
          onChange={onPick}
        />
      </Field>

      {create.isError && (
        <p role="alert" className="rounded-[var(--radius-input)] border-2 border-danger-ink bg-rose/40 p-3 text-sm font-semibold text-danger-ink">
          We couldn't post your listing: {create.error instanceof Error ? create.error.message : 'please try again.'}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={create.isPending} icon={<Send className="size-4" aria-hidden />}>
          Post listing
        </Button>
      </div>
    </form>
  );
}
