import { Link } from 'react-router';
import { ArrowRight, Clock, ExternalLink, MapPin, ShieldCheck, X } from 'lucide-react';
import { animalLabel, COMMUNITY_CATEGORY, FACILITY_TYPE, INCIDENT_CATEGORY } from '@/config/status';
import { LAYER_BY_ID } from '@/config/mapLayers';
import { timeAgo, dateOnly } from '@/lib/format';
import { Photo } from '@/components/ui/Photo';
import { ApproxBadge, Badge, SeverityBadge, StatusBadge, VerifiedBadge, OriginTag } from '@/components/ui/Badge';
import { ButtonLink } from '@/components/ui/Button';
import { markerSvg } from '@/components/map/markers';
import type { MapItem } from './useMapItems';

export function MapDetail({ item, onClose, canSeeExact, isRescuer }: { item: MapItem; onClose: () => void; canSeeExact: boolean; isRescuer: boolean }) {
  const meta = LAYER_BY_ID[item.layer];
  return (
    <article className="flex h-full flex-col" aria-label={`${meta.short} details`}>
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <span className="inline-flex items-center gap-2 text-xs font-extrabold tracking-wider uppercase">
          <span dangerouslySetInnerHTML={{ __html: markerSvg(item.layer, 16) }} />
          {meta.label}
        </span>
        <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-full hover:bg-ink/6" aria-label="Close details">
          <X className="size-5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-4">{renderBody(item, canSeeExact, isRescuer)}</div>
    </article>
  );
}

function Loc({ locality, approximate, landmark, blurred }: { locality: string; approximate: boolean; landmark?: string; blurred?: boolean }) {
  return (
    <div className="mt-3 space-y-1.5">
      <p className="flex items-center gap-1.5 text-sm font-semibold">
        <MapPin className="size-4 shrink-0" aria-hidden /> {locality}
        {landmark ? <span className="font-normal text-ink-muted">· {landmark}</span> : null}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <ApproxBadge approximate={approximate} />
        {blurred && !approximate && <Badge tone="peach">Shown to within ~100 m</Badge>}
      </div>
    </div>
  );
}

function renderBody(item: MapItem, canSeeExact: boolean, isRescuer: boolean) {
  switch (item.layer) {
    case 'incidents': {
      const i = item.data;
      return (
        <>
          {i.photos[0] && <Photo photo={i.photos[0]} className="aspect-[16/10] rounded-2xl" sizes="380px" />}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <StatusBadge status={i.status} />
            <SeverityBadge severity={i.severity} />
          </div>
          <h2 className="mt-3 font-sans text-xl font-extrabold">{INCIDENT_CATEGORY[i.category].label}</h2>
          <p className="text-sm text-ink-muted">
            {animalLabel(i.animalType)}
            {i.animalCount > 1 ? ` × ${i.animalCount}` : ''} · <span className="font-bold text-ink">{i.displayId ?? i.caseId}</span> <OriginTag origin={i.origin} className="align-middle" />
          </p>
          <p className="mt-3 text-[15px] leading-relaxed">{i.description}</p>
          <Loc locality={i.location.locality} approximate={i.location.approximate} landmark={canSeeExact ? i.location.landmark : undefined} blurred={!canSeeExact} />
          <p className="mt-3 flex items-center gap-1.5 text-sm text-ink-muted">
            <Clock className="size-4" aria-hidden /> Reported {timeAgo(i.reportedAt)} · updated {timeAgo(i.updatedAt)}
          </p>
          {i.assignedRescuer && (
            <p className="mt-2 flex items-center gap-1.5 text-sm">
              <ShieldCheck className="size-4 text-ok-ink" aria-hidden /> Assigned to <strong>{i.assignedRescuer.name}</strong>
            </p>
          )}
          <div className="mt-5 grid gap-2">
            <ButtonLink to={`/cases/${i.caseId}`} iconRight={<ArrowRight className="size-4" aria-hidden />}>
              Follow this case
            </ButtonLink>
            {isRescuer && (
              <ButtonLink to={`/reports/cases/${i.caseId}`} variant="ghost">
                Open in Reports
              </ButtonLink>
            )}
          </div>
        </>
      );
    }
    case 'community': {
      const p = item.data;
      return (
        <>
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="warn">{COMMUNITY_CATEGORY[p.category]}</Badge>
            <Badge tone={p.status === 'open' ? 'ok' : 'neutral'}>{p.status === 'open' ? 'Open' : p.status === 'fulfilled' ? 'Fulfilled' : 'Closed'}</Badge>
          </div>
          <h2 className="mt-3 font-sans text-xl font-extrabold">{p.title}</h2>
          <p className="mt-2 line-clamp-5 text-[15px] leading-relaxed">{p.body}</p>
          {p.location && <Loc locality={p.location.locality} approximate={p.location.approximate} />}
          <p className="mt-3 text-sm text-ink-muted">
            By {p.authorName} · {timeAgo(p.createdAt)} · {p.replies.length} {p.replies.length === 1 ? 'reply' : 'replies'}
          </p>
          <ButtonLink to={`/community/${p.id}`} className="mt-5 w-full" iconRight={<ArrowRight className="size-4" aria-hidden />}>
            Open post
          </ButtonLink>
        </>
      );
    }
    case 'adoption': {
      const a = item.data;
      return (
        <>
          <Photo photo={a.photos[0]} className="aspect-[4/3] rounded-2xl" sizes="380px" />
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Badge tone="danger" className="capitalize">{a.listingType}</Badge>
            {a.status === 'reserved' && <Badge tone="warn">Reserved</Badge>}
          </div>
          <h2 className="mt-2 text-3xl font-semibold">{a.name ?? 'Unnamed friend'}</h2>
          <p className="text-sm text-ink-muted">
            {animalLabel(a.animalType)} · {a.ageLabel} · {a.gender === 'unknown' ? 'Gender unknown' : a.gender}
          </p>
          <p className="mt-3 line-clamp-4 text-[15px]">{a.description}</p>
          <Loc locality={a.locality} approximate />
          <ButtonLink to={`/adopt/${a.id}`} className="mt-5 w-full" iconRight={<ArrowRight className="size-4" aria-hidden />}>
            Meet {a.name ?? 'them'}
          </ButtonLink>
        </>
      );
    }
    case 'facilities': {
      const f = item.data;
      return (
        <>
          {f.photo && <Photo photo={f.photo} className="aspect-[16/9] rounded-2xl" sizes="380px" />}
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Badge tone="info">{FACILITY_TYPE[f.type]}</Badge>
            <VerifiedBadge verified={f.verified} />
            {f.emergency24h && <Badge tone="danger">24-hour emergency</Badge>}
          </div>
          <h2 className="mt-3 font-sans text-xl font-extrabold">{f.name}</h2>
          <p className="mt-1 text-sm text-ink-muted">{f.hours ?? 'Hours not verified'}</p>
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {f.services.map((s) => (
              <li key={s} className="rounded-full border border-ink/20 px-2.5 py-1 text-xs font-bold">
                {s}
              </li>
            ))}
          </ul>
          <Loc locality={`${f.address ? `${f.address}, ` : ''}${f.locality}`} approximate={false} />
          {f.publicPhone && (
            <a className="mt-2 block text-sm font-bold underline" href={`tel:${f.publicPhone.replace(/[^+\d]/g, '')}`}>
              {f.publicPhone}
            </a>
          )}
          {f.website && (
            <a className="mt-1 block truncate text-sm underline" href={f.website} target="_blank" rel="noreferrer">
              {f.website}
            </a>
          )}
          {f.sourceName?.startsWith('OpenStreetMap') && <p className="mt-2 text-xs text-ink-muted">Facility data © OpenStreetMap contributors (ODbL)</p>}
          <div className="mt-5 grid gap-2">
            <ButtonLink to={`/facilities/${f.id}`} iconRight={<ArrowRight className="size-4" aria-hidden />}>
              View facility
            </ButtonLink>
            <a
              className="inline-flex h-11 items-center justify-center gap-2 rounded-[var(--radius-btn)] border-2 border-ink font-bold hover:bg-peach"
              href={`https://www.google.com/maps/dir/?api=1&destination=${f.location.lat},${f.location.lng}`}
              target="_blank"
              rel="noreferrer"
            >
              Get directions <ExternalLink className="size-4" aria-hidden />
            </a>
          </div>
        </>
      );
    }
    case 'rescuers': {
      const r = item.data;
      return (
        <>
          <div className="flex items-center gap-3">
            <span className="grid size-14 place-items-center rounded-2xl border-2 border-ink bg-pistachio font-display text-2xl font-semibold">{r.displayName.slice(0, 1)}</span>
            <div>
              <h2 className="font-sans text-xl font-extrabold">{r.displayName}</h2>
              <p className="text-sm text-ink-muted">{r.kind === 'organisation' ? 'Rescue organisation' : 'Individual rescuer'}</p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <VerifiedBadge verified={r.verified} />
            <Badge tone={r.availability === 'available' ? 'ok' : r.availability === 'busy' ? 'warn' : 'neutral'} className="capitalize">
              {r.availability}
            </Badge>
          </div>
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {r.skills.map((s) => (
              <li key={s} className="rounded-full border border-ink/20 px-2.5 py-1 text-xs font-bold">
                {s}
              </li>
            ))}
          </ul>
          <Loc locality={`${r.locality} (general area)`} approximate />
          <p className="mt-2 text-xs text-ink-muted">Rescuer locations are always shown as a general area to protect their privacy.</p>
          <ButtonLink to={`/rescuers/${r.id}`} className="mt-5 w-full" iconRight={<ArrowRight className="size-4" aria-hidden />}>
            View profile
          </ButtonLink>
        </>
      );
    }
    case 'lostFound': {
      const l = item.data;
      return (
        <>
          <Photo photo={l.photos[0]} className="aspect-[4/3] rounded-2xl" sizes="380px" />
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Badge tone={l.kind === 'lost' ? 'danger' : l.kind === 'abandoned' ? 'warn' : 'ok'}>{l.kind === 'lost' ? 'Lost' : l.kind === 'abandoned' ? 'Abandoned' : 'Found'}</Badge>
            <Badge>{animalLabel(l.animalType)}</Badge>
          </div>
          <h2 className="mt-2 font-sans text-xl font-extrabold">{l.name ?? `${l.colour} ${l.animalType}`}</h2>
          <p className="text-sm text-ink-muted">
            {l.colour}
            {l.marks ? ` · ${l.marks}` : ''} · {dateOnly(l.date)}
          </p>
          <p className="mt-3 line-clamp-4 text-[15px]">{l.description}</p>
          <Loc locality={l.location.locality} approximate />
          <Link to={`/lost-found/${l.id}`} className="mt-5 inline-flex h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-btn)] bg-ink font-bold text-bg shadow-[var(--shadow-pop)]">
            See listing & possible matches <ArrowRight className="size-4" aria-hidden />
          </Link>
        </>
      );
    }
  }
}
