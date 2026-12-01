import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { MapPin, MessageCircle, Plus } from 'lucide-react';
import { useCommunityPosts } from '@/services/queries';
import { COMMUNITY_CATEGORY } from '@/config/status';
import { timeAgo } from '@/lib/format';
import { Badge, DemoBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ClearChip, Segmented } from '@/components/ui/Controls';
import { CardSkeletons, EmptyState, ErrorState } from '@/components/ui/States';
import { StaggerGrid } from '@/components/motion';
import type { CommunityCategory, CommunityPost } from '@/types/domain';
import { ChipRow, FilterChip, ResultCount, SearchInput } from './kit';
import { CATEGORY_TONE, PostStatusBadge } from './postMeta';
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
            <FilterChip key={c} selected={category === c} onClick={() => setCategory(category === c ? null : c)}>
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
  return (
    <Link
      to={`/community/${post.id}`}
      className="group flex h-full flex-col rounded-[var(--radius-card)] border border-line bg-surface p-5 shadow-[var(--shadow-soft)] transition-[transform,box-shadow,border-color] duration-200 ease-[var(--ease-out-soft)] hover:-translate-y-0.5 hover:border-ink hover:shadow-[var(--shadow-lift)] active:translate-y-0"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={CATEGORY_TONE[post.category]}>{COMMUNITY_CATEGORY[post.category]}</Badge>
        <PostStatusBadge status={post.status} />
      </div>
      <h3 className="mt-4 text-xl font-semibold group-hover:underline group-hover:decoration-apricot group-hover:decoration-2 group-hover:underline-offset-4">{post.title}</h3>
      <p className="mt-2 line-clamp-3 text-sm text-ink-muted">{post.body}</p>
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-4 text-sm">
        <span className="font-bold">{post.authorName}</span>
        <span className="text-ink-muted">{timeAgo(post.createdAt)}</span>
        {post.location && (
          <span className="inline-flex items-center gap-1 text-ink-muted">
            <MapPin className="size-3.5" aria-hidden />
            {post.location.locality}
          </span>
        )}
        <span className="ml-auto inline-flex items-center gap-1 font-semibold">
          <MessageCircle className="size-4" aria-hidden />
          {replies}
          <span className="sr-only">{replies === 1 ? 'reply' : 'replies'}</span>
        </span>
      </div>
    </Link>
  );
}
