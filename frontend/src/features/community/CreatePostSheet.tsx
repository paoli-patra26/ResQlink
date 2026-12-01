import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Send } from 'lucide-react';
import { Sheet } from '@/components/ui/Sheet';
import { Button } from '@/components/ui/Button';
import { ErrorSummary, Field, Input, Select, Textarea } from '@/components/ui/Field';
import { COMMUNITY_CATEGORY } from '@/config/status';
import { LOCALITIES } from '@/data/localities';
import { useAuth } from '@/services/auth';
import { useCreatePost } from '@/services/queries';
import type { CommunityCategory } from '@/types/domain';
import { localityPoint, SignInPrompt } from './kit';

const CATEGORIES = Object.keys(COMMUNITY_CATEGORY) as [CommunityCategory, ...CommunityCategory[]];

const schema = z.object({
  category: z.enum(CATEGORIES, { message: 'Choose what kind of help this is' }),
  title: z.string().trim().min(8, 'Give your post a title of at least 8 characters').max(120, 'Keep the title under 120 characters'),
  body: z.string().trim().min(20, 'Describe what you need in at least 20 characters').max(2000, 'Keep the details under 2,000 characters'),
  locality: z.string(),
});
type Values = z.infer<typeof schema>;

const FIELD_IDS: Record<keyof Values, string> = { category: 'post-category', title: 'post-title', body: 'post-body', locality: 'post-locality' };

export function CreatePostSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { user } = useAuth();
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Ask the community" description="Posts are public. Don't include phone numbers or your home address — replies happen on ResQLink.">
      {user ? (
        <PostForm authorName={user.name} onDone={() => onOpenChange(false)} />
      ) : (
        <SignInPrompt title="Sign in to post" body="We ask for an account so posts can be moderated and replies reach the right person." />
      )}
    </Sheet>
  );
}

function PostForm({ authorName, onDone }: { authorName: string; onDone: () => void }) {
  const navigate = useNavigate();
  const create = useCreatePost();
  const [focusKey, setFocusKey] = useState(0);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitted },
  } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { category: undefined, title: '', body: '', locality: '' },
  });

  const summary = isSubmitted
    ? (Object.keys(FIELD_IDS) as (keyof Values)[]).flatMap((k) => (errors[k]?.message ? [{ id: FIELD_IDS[k], message: errors[k]!.message! }] : []))
    : [];

  const onValid = (v: Values) => {
    create.mutate(
      { post: { category: v.category, title: v.title, body: v.body, location: v.locality ? localityPoint(v.locality) : undefined }, authorName },
      {
        onSuccess: (res) => {
          onDone();
          navigate(`/community/${res.data.id}`);
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={handleSubmit(onValid, () => setFocusKey((k) => k + 1))} className="flex flex-col gap-5">
      <ErrorSummary errors={summary} focusKey={focusKey} />
      <Field label="What kind of help?" htmlFor={FIELD_IDS.category} error={errors.category?.message}>
        <Select id={FIELD_IDS.category} defaultValue="" aria-invalid={Boolean(errors.category)} aria-describedby={errors.category ? `${FIELD_IDS.category}-error` : undefined} {...register('category')}>
          <option value="" disabled>
            Choose a category
          </option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {COMMUNITY_CATEGORY[c]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Title" htmlFor={FIELD_IDS.title} hint="One line that says what you need." error={errors.title?.message}>
        <Input
          id={FIELD_IDS.title}
          placeholder="e.g. Need a ride to a vet in Jayanagar this evening"
          aria-invalid={Boolean(errors.title)}
          aria-describedby={`${FIELD_IDS.title}-hint${errors.title ? ` ${FIELD_IDS.title}-error` : ''}`}
          {...register('title')}
        />
      </Field>
      <Field label="Details" htmlFor={FIELD_IDS.body} hint="When, where (roughly) and anything a helper should know." error={errors.body?.message}>
        <Textarea id={FIELD_IDS.body} aria-invalid={Boolean(errors.body)} aria-describedby={`${FIELD_IDS.body}-hint${errors.body ? ` ${FIELD_IDS.body}-error` : ''}`} {...register('body')} />
      </Field>
      <Field label="Area" htmlFor={FIELD_IDS.locality} optional hint="Shown as an approximate area only.">
        <Select id={FIELD_IDS.locality} aria-describedby={`${FIELD_IDS.locality}-hint`} {...register('locality')}>
          <option value="">No area</option>
          {LOCALITIES.map((l) => (
            <option key={l.name} value={l.name}>
              {l.name}
            </option>
          ))}
        </Select>
      </Field>
      {create.isError && (
        <p role="alert" className="rounded-[var(--radius-input)] border-2 border-danger-ink bg-rose/40 p-3 text-sm font-semibold text-danger-ink">
          We couldn't publish your post: {create.error instanceof Error ? create.error.message : 'please try again.'}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="quiet" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" loading={create.isPending} icon={<Send className="size-4" aria-hidden />}>
          Publish post
        </Button>
      </div>
    </form>
  );
}
