import { HomeRows } from '@/components/home/HomeRows';
import { useLeftOff } from '@/hooks/use-left-off';
import type { JobApp } from '@/lib/apps/jobs';
import { LEFT_OFF_WORDS } from '@/lib/home-words';
import type { HomeRow } from '@/lib/home/blocks';
import { companyToday, timeOn } from '@/lib/kit/clock';

/** "Where you left off": the forms of this app that were left half typed on this phone. Each one brings itself back, and says so. */
export function LeftOff({ app }: { app: JobApp }) {
  const today = companyToday();
  const rows = useLeftOff(app).map(({ key, label, savedAt, route }): HomeRow => ({ id: key, icon: 'create-outline', tone: 'default', title: label, about: LEFT_OFF_WORDS.about(timeOn(today, new Date(savedAt).toISOString())), route }));
  return <HomeRows title={LEFT_OFF_WORDS.title} rows={rows} />;
}
