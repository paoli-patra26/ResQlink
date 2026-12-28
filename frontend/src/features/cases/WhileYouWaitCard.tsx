import { HeartHandshake } from 'lucide-react';
import { Link } from 'react-router';
import type { Incident, IncidentCategory } from '@/types/domain';
import { Card } from '@/components/ui/Card';

const FIRST: Record<IncidentCategory, string> = {
  injured: 'If it is bleeding and lets you near, press a clean cloth firmly on the wound. Don’t remove anything stuck in it.',
  danger: 'Warn people and traffic from a safe spot. Don’t step onto a busy road.',
  abandoned: 'Don’t move a litter unless it is in danger. The mother may be close by.',
  trapped: 'Don’t pull it out or climb in. Keep people back and the area quiet.',
  cruelty: 'Don’t confront anyone. Note the time and place from a safe distance.',
  lost_found: 'Don’t chase it. Look for a collar or tag and keep it in sight.',
  other: 'Watch from a safe distance and note any change.',
};

const ALWAYS = [
  'Keep your distance and stay calm. A hurt animal may bite, even a friendly one.',
  'If it is hurt or sick, don’t give it food or water unless a vet says so. Never give it medicine meant for people.',
  'Keep it in the shade and quiet. Move it only if it is in danger where it is.',
  'If you can, stay where you can see it so the rescuer can find it.',
];

/** General safety steps for the reporter until help arrives. Fixed text, not AI output. */
export function WhileYouWaitCard({ incident }: { incident: Incident }) {
  return (
    <Card className="p-5 text-left md:p-6">
      <h2 className="flex items-center gap-2 text-2xl font-semibold">
        <HeartHandshake className="size-6 shrink-0" aria-hidden /> While you wait
      </h2>
      <ul className="mt-4 list-disc space-y-2 pl-5 text-[15px]">
        {[FIRST[incident.category], ...ALWAYS].map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
      <p className="mt-4 rounded-xl border-2 border-warn-ink bg-butter px-3 py-2 text-sm font-semibold text-warn-ink">
        Bitten or scratched? Wash the wound with soap and running water for 15 minutes, then see a doctor straight away. Rabies is fatal once symptoms start.
      </p>
      <p className="mt-3 text-sm">
        {incident.severity === 'low' && 'This case is rated low priority, so help may take longer. '}
        Getting worse, or nobody has come?{' '}
        <Link to="/facilities" className="font-bold underline">
          Call a nearby vet or shelter
        </Link>
        .
      </p>
      <p className="mt-2 text-xs text-ink-muted">General safety advice, not a vet’s diagnosis.</p>
    </Card>
  );
}
