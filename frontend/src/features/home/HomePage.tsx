import { useEffect } from 'react';
import { Link } from 'react-router';
import { Siren } from 'lucide-react';
import { Marquee, Reveal } from '@/components/motion';
import { PawPrint } from '@/design/paws';
import { Hero } from './Hero';
import { HowItWorks } from './HowItWorks';
import { Impact } from './Impact';
import { LiveSection } from './LiveSection';
import { Explore } from './Explore';

function ClosingCta() {
  return (
    <section aria-labelledby="cta-title" className="relative overflow-hidden bg-ink text-bg">
      <PawPrint className="pointer-events-none absolute -right-10 -bottom-16 size-72 rotate-12 text-bg/[0.06] md:size-[26rem]" />
      <div className="wrap relative py-20 md:py-28">
        <Reveal className="max-w-4xl">
          <p className="label-caps text-apricot">Seconds matter</p>
          <h2 id="cta-title" className="mt-5 text-5xl font-semibold text-bg md:text-7xl">
            Seen an animal in trouble? <em className="italic-accent text-apricot">Report it now.</em>
          </h2>
          <p className="mt-6 max-w-xl text-lg text-bg/80">
            A pin, a photo and one line is all a rescuer needs to start moving. You can follow the case from the first call to recovery.
          </p>
          <div className="mt-9 flex flex-col gap-4 sm:flex-row sm:items-center">
            <Link
              to="/report"
              className="inline-flex h-14 items-center justify-center gap-2 rounded-[var(--radius-btn)] border-2 border-bg bg-apricot px-7 text-base font-bold whitespace-nowrap text-ink shadow-[4px_4px_0_0_var(--color-bg)] transition-[transform,box-shadow] duration-150 ease-[var(--ease-out-soft)] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[6px_6px_0_0_var(--color-bg)] focus-visible:outline-apricot active:translate-x-0.5 active:translate-y-0.5 active:shadow-[1px_1px_0_0_var(--color-bg)]"
            >
              <Siren className="size-5" aria-hidden />
              Report an animal
            </Link>
            <Link
              to="/support"
              className="inline-flex min-h-11 items-center justify-center rounded-lg px-2 font-bold text-bg underline decoration-apricot decoration-2 underline-offset-4 hover:text-apricot focus-visible:outline-apricot"
            >
              Support a rescue campaign
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

export default function HomePage() {
  useEffect(() => {
    document.title = 'ResQLink · Animal rescue network for Bangalore';
  }, []);

  return (
    <>
      <Hero />
      <div>
        <Marquee words={['RESCUE', 'REUNITE', 'FOSTER', 'HEAL', 'ADOPT']} variant="butter" duration={40} />
        <Marquee words={['Report in a minute', 'Verified rescuers', 'Partner vets', 'Foster homes', 'Lost and found', 'Bangalore wide']} variant="ink" size="sm" reverse duration={60} />
      </div>
      <HowItWorks />
      <Impact />
      <LiveSection />
      <Explore />
      <ClosingCta />
      <Marquee words={['Every animal counts', 'Rescue', 'Reunite', 'Foster', 'Heal', 'Adopt']} variant="peach" size="sm" duration={50} />
    </>
  );
}
