import { useEffect } from 'react';
import { Marquee, Reveal } from '@/components/motion';
import { SittingDog } from '@/components/dog/DogLoader';
import { TrackForm } from '@/features/cases/TrackForm';
import { Hero } from './Hero';
import { HowItWorks } from './HowItWorks';
import { Impact } from './Impact';
import { LiveSection } from './LiveSection';
import { Explore } from './Explore';

/** Closing band: a genuinely different task (follow a report you already sent), not a second Report button. */
function TrackBand() {
  return (
    <section aria-labelledby="track-title" className="band-inverse relative overflow-hidden bg-ink text-bg">
      <SittingDog className="pointer-events-none absolute -right-6 -bottom-6 size-56 text-bg/[0.07] md:size-80" />
      <div className="wrap relative grid gap-8 py-16 md:py-24 lg:grid-cols-[0.9fr_1.1fr] lg:items-end">
        <Reveal>
          <p className="label-caps text-apricot">Already reported?</p>
          <h2 id="track-title" className="mt-4 text-4xl font-semibold text-bg md:text-6xl">
            Follow your report to <em className="italic-accent text-apricot">safe.</em>
          </h2>
          <p className="mt-5 max-w-lg text-lg text-bg/80">Use the case ID and tracking code from your confirmation. You will see every step, from the first review to recovery.</p>
        </Reveal>
        <Reveal delay={0.06} className="rounded-[var(--radius-sheet)] border-2 border-bg/25 bg-bg p-5 text-ink md:p-6">
          <TrackForm />
        </Reveal>
      </div>
    </section>
  );
}

export default function HomePage() {
  useEffect(() => {
    document.title = 'ResQLink · No Paws Left Behind';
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
      <TrackBand />
      <Marquee words={['Every animal counts', 'Rescue', 'Reunite', 'Foster', 'Heal', 'Adopt']} variant="peach" size="sm" duration={50} />
    </>
  );
}
