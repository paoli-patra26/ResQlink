import { useSearchParams } from 'react-router';
import { HeartHandshake, Search } from 'lucide-react';
import { PageHeader } from '@/components/ui/Card';
import { Segmented } from '@/components/ui/Controls';
import { LostFoundBoard } from '@/features/lostFound/LostFoundBoard';
import { HelpBoard } from './HelpBoard';

type Tab = 'help' | 'lost-found';

export default function CommunityPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'lost-found' ? 'lost-found' : 'help';

  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params);
    if (t === 'lost-found') next.set('tab', 'lost-found');
    else next.delete('tab');
    setParams(next, { replace: true });
  };

  return (
    <div className="wrap pb-16">
      <PageHeader
        label="Community"
        title={
          <>
            Help each <em className="italic-accent">other</em> help them
          </>
        }
        lead="Neighbours, feeders and rescuers across Bangalore, sharing rides, blood donors, supplies and sightings."
      />
      <div className="mb-8 overflow-x-auto">
        <Segmented<Tab>
          label="Community section"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'help', label: 'Help board', icon: <HeartHandshake className="size-4" aria-hidden /> },
            { value: 'lost-found', label: 'Lost / Abandoned', icon: <Search className="size-4" aria-hidden /> },
          ]}
        />
      </div>
      {tab === 'help' ? <HelpBoard /> : <LostFoundBoard />}
    </div>
  );
}
