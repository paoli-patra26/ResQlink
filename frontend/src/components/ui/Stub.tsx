import { PageHeader } from './Card';
import { EmptyState } from './States';

/** Temporary placeholder while a page is being built. Must not ship to an evaluation. */
export function Stub({ title }: { title: string }) {
  return (
    <div className="wrap">
      <PageHeader label="In progress" title={title} />
      <EmptyState title="Being built right now" body="This page is part of the next build." />
    </div>
  );
}
