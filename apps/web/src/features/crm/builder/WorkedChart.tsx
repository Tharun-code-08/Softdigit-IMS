import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Worked } from './types';

const SHADES = ['#2563eb', '#059669', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#65a30d', '#db2777'];

const inWords = (value: unknown) => (typeof value === 'number' ? value.toLocaleString('en-IN') : String(value ?? ''));

/** The last figure of each row (all of them together), drawn by its group. The table beside it says the same in words. */
export default function WorkedChart({ worked }: { worked: Worked }) {
  const data = worked.rows.slice(0, 30).map((row) => ({ name: String(row[0] ?? ''), value: Number(row[row.length - 1] ?? 0) }));
  const axes = (
    <>
      <CartesianGrid strokeDasharray="3 3" vertical={false} />
      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
      <YAxis tick={{ fontSize: 11 }} width={64} tickFormatter={inWords} />
      <Tooltip formatter={inWords} />
    </>
  );
  return (
    <div className="h-56 w-full" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        {worked.chart === 'pie' ? (
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" outerRadius="80%">{data.map((one, i) => <Cell key={one.name} fill={SHADES[i % SHADES.length]} />)}</Pie>
            <Tooltip formatter={inWords} />
          </PieChart>
        ) : worked.chart === 'line' ? (
          <LineChart data={data}>{axes}<Line type="monotone" dataKey="value" stroke={SHADES[0]} /></LineChart>
        ) : (
          <BarChart data={data}>{axes}<Bar dataKey="value" fill={SHADES[0]} /></BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
