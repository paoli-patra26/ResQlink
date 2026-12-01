import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { CheckCircle2, Lock, MapPin, MessageCircle, RotateCcw, Send } from 'lucide-react';
import { useAuth } from '@/services/auth';
import { useCommunityPost, useReply, useSetPostStatus } from '@/services/queries';
import { COMMUNITY_CATEGORY } from '@/config/status';
import { dateTime, timeAgo } from '@/lib/format';
import { Badge, DemoBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Field, Textarea } from '@/components/ui/Field';
import { ErrorState } from '@/components/ui/States';
import { PawDivider } from '@/design/paws';
import type { CommunityPost } from '@/types/domain';
import { BackLink, DetailSkeleton, initials, SignInPrompt, useRefetchAware } from './kit';
import { CATEGORY_TONE, CategoryEmblem, PostStatusBadge } from './postMeta';

export default function PostPage() {
  const { id } = useParams();
  const q = useRefetchAware(useCommunityPost(id));

  if (q.isPending) return <DetailSkeleton />;
  if (q.isError)
    return (
      <div className="wrap py-10">
        <BackLink to="/community">Back to the help board</BackLink>
        <ErrorState className="mt-4" error={q.error} onRetry={q.refetch} />
      </div>
    );

  const post = q.data.data;
  return (
    <div className="wrap max-w-3xl pt-6 pb-16">
      <BackLink to="/community">Back to the help board</BackLink>
      <article className="mt-4">
        <div className="flex flex-wrap items-center gap-2">
          <CategoryEmblem category={post.category} size="sm" />
          <Badge tone={CATEGORY_TONE[post.category]}>{COMMUNITY_CATEGORY[post.category]}</Badge>
          <PostStatusBadge status={post.status} />
          <DemoBadge source={q.data.source} />
        </div>
        <h1 className="mt-4 text-4xl font-semibold md:text-5xl">{post.title}</h1>
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-muted">
          <span className="font-bold text-ink">{post.authorName}</span>
          <time dateTime={post.createdAt} title={dateTime(post.createdAt)}>
            {timeAgo(post.createdAt)}
          </time>
          {post.location && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3.5" aria-hidden />
              {post.location.locality} (approximate area)
            </span>
          )}
        </p>
        <p className="mt-6 text-lg leading-relaxed whitespace-pre-line">{post.body}</p>
        <OwnerActions post={post} />
      </article>

      <PawDivider className="my-10" />

      <section aria-labelledby="replies-heading">
        <h2 id="replies-heading" className="flex items-center gap-2 text-2xl font-semibold">
          <MessageCircle className="size-5" aria-hidden />
          {post.replies.length === 0 ? 'No replies yet' : `${post.replies.length} ${post.replies.length === 1 ? 'reply' : 'replies'}`}
        </h2>
        {post.replies.length > 0 && (
          <ol className="mt-5 flex flex-col gap-4">
            {post.replies.map((r) => (
              <li key={r.id} className="flex gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-full border-2 border-ink bg-butter font-display text-sm font-semibold italic" aria-hidden>
                  {initials(r.authorName)}
                </span>
                <div className="min-w-0 flex-1 rounded-[var(--radius-card)] rounded-tl-md border border-line bg-surface p-4">
                  <p className="text-sm">
                    <span className="font-bold">{r.authorName}</span>{' '}
                    <time className="text-ink-muted" dateTime={r.at} title={dateTime(r.at)}>
                      · {timeAgo(r.at)}
                    </time>
                  </p>
                  <p className="mt-1.5 whitespace-pre-line">{r.body}</p>
                </div>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-8">
          {post.status === 'closed' ? (
            <p className="flex items-center gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-4 text-sm text-ink-muted">
              <Lock className="size-4" aria-hidden />
              This post is closed, so new replies are turned off.
            </p>
          ) : (
            <ReplyForm postId={post.id} />
          )}
        </div>
      </section>
    </div>
  );
}

function OwnerActions({ post }: { post: CommunityPost }) {
  const { user, can } = useAuth();
  const setStatus = useSetPostStatus(post.id);
  const isOwner = Boolean(user && post.authorId && post.authorId === user.id);
  if (!isOwner && !can('admin')) return null;

  return (
    <div className="mt-8 rounded-[var(--radius-card)] border-2 border-dashed border-ink/30 p-4">
      <p className="label-caps text-ink-muted">{isOwner ? 'Your post' : 'Moderation'}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {post.status === 'open' ? (
          <>
            <Button variant="secondary" loading={setStatus.isPending && setStatus.variables === 'fulfilled'} onClick={() => setStatus.mutate('fulfilled')} icon={<CheckCircle2 className="size-4" aria-hidden />}>
              Mark fulfilled
            </Button>
            <Button variant="ghost" loading={setStatus.isPending && setStatus.variables === 'closed'} onClick={() => setStatus.mutate('closed')} icon={<Lock className="size-4" aria-hidden />}>
              Close post
            </Button>
          </>
        ) : (
          <Button variant="ghost" loading={setStatus.isPending} onClick={() => setStatus.mutate('open')} icon={<RotateCcw className="size-4" aria-hidden />}>
            Reopen post
          </Button>
        )}
      </div>
      {setStatus.isError && (
        <p role="alert" className="mt-3 text-sm font-semibold text-danger-ink">
          We couldn't update the post: {setStatus.error instanceof Error ? setStatus.error.message : 'please try again.'}
        </p>
      )}
    </div>
  );
}

function ReplyForm({ postId }: { postId: string }) {
  const { user } = useAuth();
  const reply = useReply(postId);
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!user) return <SignInPrompt title="Sign in to reply" body="Replies are tied to an account so the community stays safe and spam-free." />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = body.trim();
    if (text.length < 2) {
      setError('Write a reply before sending.');
      return;
    }
    if (text.length > 1500) {
      setError('Keep your reply under 1,500 characters.');
      return;
    }
    setError(null);
    reply.mutate({ body: text, authorName: user.name }, { onSuccess: () => setBody('') });
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <Field label="Add a reply" htmlFor="reply-body" hint="Offer help or ask a question. Please don't share phone numbers or home addresses." error={error ?? undefined}>
        <Textarea
          id="reply-body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={`reply-body-hint${error ? ' reply-body-error' : ''}`}
          placeholder="I can help with…"
        />
      </Field>
      {reply.isError && (
        <p role="alert" className="text-sm font-semibold text-danger-ink">
          We couldn't send your reply: {reply.error instanceof Error ? reply.error.message : 'please try again.'}
        </p>
      )}
      <div>
        <Button type="submit" loading={reply.isPending} icon={<Send className="size-4" aria-hidden />}>
          Send reply
        </Button>
      </div>
    </form>
  );
}
