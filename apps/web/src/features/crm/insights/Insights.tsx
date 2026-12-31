import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiData } from '@/lib/api-data';
import { formatMoney } from '@/lib/format-money';
import { useCrmAccess } from '../access';
import { Notice, Panel } from '../components/bits';
import { useCrmKey } from '../hooks';
import { telLink } from '../words';

export type InsightsData = {
  sales: { enough: false; months: number } | { enough: true; month: string; value: number; missed: number | null; simpleMissed: number | null; past: { month: string; said: number; was: number }[] };
  stages: { name: string; stages: { key: string; name: string; chance: number; closed: number; won: number | null }[] }[];
  risk: { total: number; customers: { id: string; name: string; phone: string | null; usualGap: number; away: number; lastYear: number }[]; check: { enough: false; marked: number; others: number } | { enough: true; marked: number; stayedAway: number | null; others: number; othersStayedAway: number | null } };
  worth: { enough: false; people: number } | { enough: true; people: number; early: number; year: number; check: { said: number; was: number } | null };
  patterns: { category: string; customers: number; again: number | null; usualGap: number | null }[];
};

const monthName = (month: string) => new Date(`${month}-15T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const Quiet = ({ children }: { children: React.ReactNode }) => <p className="mt-2 text-sm text-muted-foreground">{children}</p>;
/** An estimate is not exact to the rupee, and should not look as if it were: three figures count. */
const about = (value: number) => {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(1, Math.abs(value)))) - 2);
  return formatMoney(Math.round(value / step) * step);
};
const rupees = (value: number) => formatMoney(Math.round(value));

/** What the past of a shop suggests. Every estimate stands beside how good it was in the past. */
export default function Insights() {
  const access = useCrmAccess();
  const key = useCrmKey();
  const [shopId, setShopId] = useState(access.homeShopId ?? '');
  const insights = useQuery({ queryKey: key('insights', shopId), queryFn: async () => apiData<InsightsData>(await api.get('/crm/insights', { params: { shopId } })), enabled: shopId !== '', staleTime: 10 * 60_000, retry: false });
  return (
    <div className="space-y-4">
      <Notice>These are estimates from past sales. They cannot know what is new, such as a price change or a new shop next door.</Notice>
      {access.shops.length > 1 ? <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-muted-foreground">Shop</span><ChoiceSelect aria-label="Shop" className="w-full sm:w-56" value={shopId} onValueChange={setShopId} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /></div> : null}
      <QueryState query={insights} what="estimates" rows={6} cols={3} isEmpty={() => false}>
        {(data) => <><Sales sales={data.sales} /><Risk risk={data.risk} /><Worth worth={data.worth} />{data.stages.map((one) => <Stages key={one.name} pipeline={one} />)}<Patterns patterns={data.patterns} /></>}
      </QueryState>
    </div>
  );
}

function Sales({ sales }: { sales: InsightsData['sales'] }) {
  if (!sales.enough) return <Panel title="Sales this month"><Quiet>There are {sales.months} whole months of sales. An estimate needs 9.</Quiet></Panel>;
  const better = sales.missed !== null && sales.simpleMissed !== null && sales.missed <= sales.simpleMissed;
  return (
    <Panel title={`Sales in ${monthName(sales.month)}, estimated`}>
      <p className="text-2xl font-semibold">About {about(sales.value)}</p>
      {sales.missed === null ? null : <Quiet>In half of the last 6 months such an estimate was off by {sales.missed}% or less. "The same as the month before" was off by {sales.simpleMissed}%, so {better ? 'the estimate did at least as well' : 'that simple guess did better: do not lean on the estimate'}.</Quiet>}
      <div className="mt-3"><Table>
        <TableHeader><TableRow><TableHead>Month</TableHead><TableHead>Would have been estimated</TableHead><TableHead>Really was</TableHead></TableRow></TableHeader>
        <TableBody>{sales.past.map((one) => <TableRow key={one.month}><TableCell>{monthName(one.month)}</TableCell><TableCell>{about(one.said)}</TableCell><TableCell>{rupees(one.was)}</TableCell></TableRow>)}</TableBody>
      </Table></div>
      <Quiet>How: the average of the 3 months before, moved by how the same month went a year ago. All invoices, less what was credited.</Quiet>
    </Panel>
  );
}

function Risk({ risk }: { risk: InsightsData['risk'] }) {
  const { check } = risk;
  return (
    <Panel title="Customers who may be leaving">
      {check.enough ? <Quiet>Looked at from 90 days ago: of {check.marked} customers this would have marked, {check.stayedAway}% did not buy since. Of the {check.others} others, {check.othersStayedAway}% did not.</Quiet> : <Quiet>Nobody can say yet how good this list is: 90 days ago it would have marked {check.marked} of {check.marked + check.others} regular customers. It takes 20 who were marked and 20 who were not.</Quiet>}
      {risk.customers.length === 0 ? <p className="mt-2 text-sm">Nobody at the moment.</p> : (
        <div className="mt-3"><Table>
          <TableHeader><TableRow><TableHead>Customer</TableHead><TableHead>Phone</TableHead><TableHead>Usually buys every</TableHead><TableHead>Away for</TableHead><TableHead>Bought in a year</TableHead></TableRow></TableHeader>
          <TableBody>{risk.customers.map((one) => <TableRow key={one.id}><TableCell className="font-medium">{one.name}</TableCell><TableCell>{one.phone ? <a href={telLink(one.phone)} className="text-primary hover:underline">{one.phone}</a> : '–'}</TableCell><TableCell>{one.usualGap} days</TableCell><TableCell>{one.away} days</TableCell><TableCell>{formatMoney(one.lastYear)}</TableCell></TableRow>)}</TableBody>
        </Table></div>
      )}
      {risk.total > risk.customers.length ? <Quiet>The {risk.customers.length} who bought most, of {risk.total}.</Quiet> : null}
      <Quiet>How: bought on at least 4 days, and away for more than twice their own usual time.</Quiet>
    </Panel>
  );
}

function Worth({ worth }: { worth: InsightsData['worth'] }) {
  return (
    <Panel title="What a new customer is worth in a year, estimated">
      {!worth.enough ? <Quiet>An estimate needs 20 customers who first bought 1 to 2 years ago. There are {worth.people}.</Quiet> : (
        <>
          <p className="text-2xl font-semibold">About {about(worth.year)}</p>
          <Quiet>The average of {worth.people} customers who first bought 1 to 2 years ago. {formatMoney(worth.early)} of it came in their first 90 days.</Quiet>
          {worth.check ? <Quiet>Going by the customers of the year before, one would have said {about(worth.check.said)}. It was {rupees(worth.check.was)}.</Quiet> : <Quiet>There is no older group yet to check it against.</Quiet>}
        </>
      )}
    </Panel>
  );
}

function Stages({ pipeline }: { pipeline: InsightsData['stages'][number] }) {
  return (
    <Panel title={`How good are the chances in ${pipeline.name}?`}>
      <Table>
        <TableHeader><TableRow><TableHead>Stage</TableHead><TableHead>Chance in the setup</TableHead><TableHead>Really won</TableHead><TableHead>Closed deals that were here</TableHead></TableRow></TableHeader>
        <TableBody>{pipeline.stages.map((one) => <TableRow key={one.key}><TableCell>{one.name}</TableCell><TableCell>{one.chance}%</TableCell><TableCell>{one.won === null ? 'Too few yet' : `${one.won}%`}</TableCell><TableCell>{one.closed}</TableCell></TableRow>)}</TableBody>
      </Table>
      <Quiet>"Money expected" in the sales reports counts with the chances of the setup.</Quiet>
    </Panel>
  );
}

function Patterns({ patterns }: { patterns: InsightsData['patterns'] }) {
  if (patterns.length === 0) return null;
  return (
    <Panel title="What brings customers back">
      <Table>
        <TableHeader><TableRow><TableHead>Category</TableHead><TableHead>Customers</TableHead><TableHead>Bought it again within half a year</TableHead><TableHead>As a rule after</TableHead></TableRow></TableHeader>
        <TableBody>{patterns.map((one) => <TableRow key={one.category}><TableCell>{one.category}</TableCell><TableCell>{one.customers}</TableCell><TableCell>{one.again === null ? '–' : `${one.again}%`}</TableCell><TableCell>{one.usualGap === null ? '–' : `${one.usualGap} days`}</TableCell></TableRow>)}</TableBody>
      </Table>
      <Quiet>Counted, not estimated: the last 2 years. For a reminder "time to buy again", the last column is a good start.</Quiet>
    </Panel>
  );
}
