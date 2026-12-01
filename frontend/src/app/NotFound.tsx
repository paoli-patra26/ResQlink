import { PawPrint } from '@/design/paws';
import { ButtonLink } from '@/components/ui/Button';

export default function NotFound() {
  return (
    <div className="wrap grid min-h-[60vh] place-items-center py-16 text-center">
      <div>
        <PawPrint className="mx-auto size-12 -rotate-12 text-apricot" />
        <h1 className="mt-4 text-5xl font-semibold">
          This trail <em className="italic-accent">goes cold</em>
        </h1>
        <p className="mt-3 text-ink-muted">We couldn't find that page.</p>
        <div className="mt-6 flex justify-center gap-3">
          <ButtonLink to="/">Go home</ButtonLink>
          <ButtonLink to="/report" variant="ghost">
            Report an animal
          </ButtonLink>
        </div>
      </div>
    </div>
  );
}
