import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { MapPin, MessageCircle, Plus } from 'lucide-react';
import { useCommunityPosts } from '@/services/queries';
import { COMMUNITY_CATEGORY } from '@/config/status';
import { timeAgo } from '@/lib/format';
import { DemoBadge, OriginTag } from '@/components/ui/Badge';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/Button';
import { ClearChip, Segmented } from '@/components/ui/Controls';
import { CardSkeletons, EmptyState, ErrorState } from '@/components/ui/States';
import { StaggerGrid } from '@/components/motion';
import type { CommunityCategory, CommunityPost } from '@/types/domain';
import { ChipRow, FilterChip, initials, ResultCount, SearchInput } from './kit';
import { CATEGORY_ICON, CategoryEmblem, PostStatusBadge } from './postMeta';
import { CreatePostSheet } from './CreatePostSheet';

type StatusFilter = 'open' | 'fulfilled' | 'all';
const CATEGORIES = Object.keys(COMMUNITY_CATEGORY) as CommunityCategory[];

export function HelpBoard() {
  const q = useCommunityPosts();
  const [category, setCategory] = useState<CommunityCategory | null>(null);
  const [status, setStatus] = useState<StatusFilter>('open');
  const [search, setSearch] = useState('');
  const [composing, setComposing] = useState(false);

  const posts = q.data?.data;
  const filtered = useMemo(() => {
    if (!posts) return [];
    const s = search.trim().toLowerCase();
    return posts.filter(
      (p) =>
        (!category || p.category === category) &&
        (status === 'all' || p.status === status) &&
        (!s || `${p.title} ${p.body} ${p.location?.locality ?? ''} ${p.authorName}`.toLowerCase().includes(s)),
    );
  }, [posts, category, status, search]);

  const hasFilters = Boolean(category) || status !== 'open' || search.trim() !== '';
  const clear = () => {
    setCategory(null);
    setStatus('open');
    setSearch('');
  };

  return (
    <section aria-labelledby="help-board-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 id="help-board-heading" className="text-3xl font-semibold">
            Help board
          </h2>
          <DemoBadge source={q.data?.source} />
        </div>
        <Button icon={<Plus className="size-4" aria-hidden />} onClick={() => setComposing(true)}>
          Create a post
        </Button>
      </div>
      <p className="mt-2 max-w-2xl text-ink-muted">Blood donors, rides to the vet, feeders, supplies and advice. Ask for what a rescue needs, or offer what you have.</p>

      <div className="mt-6 flex flex-col gap-4 rounded-[var(--radius-card)] border border-line bg-surface p-4 md:p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <SearchInput id="post-search" label="Search posts" value={search} onChange={setSearch} placeholder="Search by keyword, area or name" className="md:max-w-sm md:flex-1" />
          <div className="overflow-x-auto">
            <Segmented<StatusFilter>
              label="Post status"
              value={status}
              onChange={setStatus}
              options={[
                { value: 'open', label: 'Open' },
                { value: 'fulfilled', label: 'Fulfilled' },
                { value: 'all', label: 'All' },
              ]}
            />
          </div>
        </div>
        <ChipRow label="Category">
          {CATEGORIES.map((c) => (
            <FilterChip key={c} selected={category === c} onClick={() => setCategory(category === c ? null : c)} icon={<CategoryIcon category={c} />}>
              {COMMUNITY_CATEGORY[c]}
            </FilterChip>
          ))}
          {hasFilters && <ClearChip onClick={clear} />}
        </ChipRow>
      </div>

      <div className="mt-6">
        {q.isPending ? (
          <CardSkeletons count={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={q.refetch} />
        ) : filtered.length === 0 ? (
          <EmptyState
            title={posts?.length ? 'No posts match' : 'The board is quiet'}
            body={posts?.length ? 'Try another category, switch to “All”, or clear your search.' : 'Nobody has asked for help yet. Be the first to post what a rescue needs.'}
            action={
              posts?.length ? (
                <Button variant="ghost" onClick={clear}>
                  Clear filters
                </Button>
              ) : (
                <Button onClick={() => setComposing(true)}>Create a post</Button>
              )
            }
          />
        ) : (
          <>
            <ResultCount count={filtered.length} noun="post" />
            <StaggerGrid className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((p) => (
                <PostCard key={p.id} post={p} />
              ))}
            </StaggerGrid>
          </>
        )}
      </div>

      <CreatePostSheet open={composing} onOpenChange={setComposing} />
    </section>
  );
}

function PostCard({ post }: { post: CommunityPost }) {
  const replies = post.replies.length;
  const done = post.status !== 'open';
  return (
    <Link
      to={`/community/${post.id}`}
      className="hover-wag cursor-paw group flex h-full flex-col rounded-[var(--radius-card)] border border-line bg-surface p-5 shadow-[var(--shadow-soft)] transition-[transform,box-shadow,border-color] duration-200 ease-[var(--ease-out-soft)] hover:-translate-y-0.5 hover:border-ink hover:shadow-[var(--shadow-lift)] focus-visible:border-ink active:translate-y-0 md:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <CategoryEmblem category={post.category} className="wag-target" />
          <div className="min-w-0">
            <p className="label-caps text-ink-muted">{COMMUNITY_CATEGORY[post.category]}</p>
            {post.location && (
              <p className="mt-0.5 inline-flex items-center gap-1 text-sm text-ink-muted">
                <MapPin className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{post.location.locality}</span>
                <span className="sr-only">(approximate area)</span>
              </p>
            )}
          </div>
        </div>
        <PostStatusBadge status={post.status} />
      </div>
      <h3 className={cn('mt-5 text-[22px] leading-tight font-semibold decoration-apricot decoration-2 underline-offset-4 group-hover:underline', done && 'text-ink-muted')}>{post.title}</h3>
      <OriginTag origin={post.origin} className="mt-1" />
      <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-ink-muted">{post.body}</p>
      <div className="mt-auto flex items-center gap-3 border-t border-dashed border-ink/20 pt-4 text-sm">
        <span className="grid size-8 shrink-0 place-items-center rounded-full border-2 border-ink bg-bg font-display text-xs font-semibold italic" aria-hidden>
          {initials(post.authorName)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold">{post.authorName}</span>
          <span className="block text-xs text-ink-muted">{timeAgo(post.createdAt)}</span>
        </span>
        <span className="inline-flex h-8 items-center gap-1 rounded-full border border-ink/20 bg-bg px-2.5 font-semibold">
          <MessageCircle className="size-4" aria-hidden />
          {replies}
          <span className="sr-only">{replies === 1 ? 'reply' : 'replies'}</span>
        </span>
      </div>
    </Link>
  );
}

function CategoryIcon({ category }: { category: CommunityCategory }) {
  const Icon = CATEGORY_ICON[category];
  return <Icon className="size-3.5" aria-hidden />;
}
