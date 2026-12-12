import { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { appConfig } from '../app.config';
import { formatMoney } from '../lib/money';
import { addDays, formatDay, formatDayLong, today } from '../modules/dates';
import { methodLabels, type PaymentMethod } from '../modules/folio/service';
import { hotelReport, toCsv, type HotelReport } from '../modules/reports/service';
import { Button, Field, LoadError, Loading, PrintPortal, useLoad } from '../ui/kit';

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function Reports() {
  const t = today();
  const [from, setFrom] = useState(`${t.slice(0, 8)}01`);
  const [to, setTo] = useState(t);
  const [printing, setPrinting] = useState(false);
  const report = useLoad(() => hotelReport(from, to), [from, to]);
  const r = report.data;

  const download = () => {
    if (!r) return;
    const csv = toCsv([
      ['Night', 'Rooms sold', 'Occupancy %', 'Room revenue'],
      ...r.daily.map((d) => [d.night, d.sold, (d.occupancy * 100).toFixed(1), (d.revenue / 100).toFixed(2)]),
      [],
      ['Total', r.sold, (r.occupancy * 100).toFixed(1), (r.roomRevenue / 100).toFixed(2)],
    ]);
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: `kalinaw-${from}-to-${to}.csv` });
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="mx-auto max-w-[1200px] px-6 py-6">
      <div className="flex flex-wrap items-end gap-4">
        <h1 className="mr-auto font-serif text-[34px] leading-tight">Reports</h1>
        <Field label="From" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="w-44" />
        <Field label="To" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} className="w-44" />
        <div className="flex gap-1.5 pb-0.5">
          {[['This month', `${t.slice(0, 8)}01`, t], ['Last 7 nights', addDays(t, -7), addDays(t, -1)], ['Next 30 nights', t, addDays(t, 29)]].map(([label, f, tt]) => (
            <Button key={label} size="sm" tone="plain" onClick={() => (setFrom(f), setTo(tt))}>{label}</Button>
          ))}
        </div>
      </div>
      <LoadError error={report.error} />
      {!r ? (!report.error && <Loading />) : (
        <>
          <dl className="mt-6 grid grid-cols-5 divide-x divide-shallows border-y border-ink py-4">
            <Kpi label="Occupancy" value={pct(r.occupancy)} sub={`${r.sold} of ${r.available} room-nights`} />
            <Kpi label="Average daily rate" value={formatMoney(r.adr)} sub="Room revenue per night sold" />
            <Kpi label="Revenue per room" value={formatMoney(r.revpar)} sub="Room revenue per available room" />
            <Kpi label="Room revenue" value={formatMoney(r.roomRevenue)} sub="Nights in this period" />
            <Kpi label="Extras" value={formatMoney(r.extrasRevenue)} sub="Charged in this period" />
          </dl>

          <div className="mt-6 grid grid-cols-[1fr_340px] gap-8">
            <section aria-label="Occupancy by night">
              <h2 className="mb-2 font-serif text-xl">Occupancy by night</h2>
              <table className="w-full text-sm">
                <thead><tr className="border-b border-ink text-left text-tide"><th className="py-1 font-medium">Night</th><th className="w-1/2 font-medium"><span className="sr-only">Bar</span></th><th className="text-right font-medium">Sold</th><th className="text-right font-medium">Revenue</th></tr></thead>
                <tbody>
                  {r.daily.map((d) => (
                    <tr key={d.night} className={`border-b border-shallows/70 ${d.night === today() ? 'bg-tonight' : ''}`}>
                      <td className="py-1 pr-3 whitespace-nowrap">{formatDay(d.night)}</td>
                      <td><div className="h-3 rounded-sm bg-pearl"><div className="h-3 rounded-sm bg-inhouse" style={{ width: pct(Math.min(1, d.occupancy)) }} /></div></td>
                      <td className="pl-3 text-right">{d.sold} <span className="text-tide">({pct(d.occupancy)})</span></td>
                      <td className="pl-3 text-right">{formatMoney(d.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <div className="space-y-6">
              <section aria-label="Payments received">
                <h2 className="mb-2 font-serif text-xl">Payments received</h2>
                {r.payments.length === 0 ? <p className="text-tide">No payments in this period.</p> : (
                  <table className="w-full text-sm">
                    <tbody>
                      {r.payments.map((p) => (
                        <tr key={p.method} className="border-b border-shallows/70"><td className="py-1">{methodLabels[p.method as PaymentMethod]}</td><td className="text-right text-tide">{p.count}</td><td className="text-right">{formatMoney(p.total)}</td></tr>
                      ))}
                      <tr className="font-semibold"><td className="pt-1.5">Total</td><td /><td className="pt-1.5 text-right">{formatMoney(r.payments.reduce((s, p) => s + p.total, 0))}</td></tr>
                    </tbody>
                  </table>
                )}
              </section>
              <section aria-label="Bookings">
                <h2 className="mb-2 font-serif text-xl">Bookings</h2>
                <dl className="space-y-1 text-sm">
                  {[['Reservations made', r.counts.reservations], ['Arrivals', r.counts.arrivals], ['No-shows', r.counts.noShows], ['Cancelled', r.counts.cancelled]].map(([k, v]) => (
                    <div key={k} className="flex justify-between border-b border-shallows/70 py-1"><dt>{k}</dt><dd>{v}</dd></div>
                  ))}
                </dl>
              </section>
              <div className="flex gap-2">
                <Button onClick={download}><Download size={16} aria-hidden /> Download CSV</Button>
                <Button onClick={() => setPrinting(true)}><Printer size={16} aria-hidden /> Print</Button>
              </div>
              <p className="text-xs text-tide">Occupancy counts today's sellable rooms for every night; rooms that were out of order in the past are not excluded.</p>
            </div>
          </div>
          {printing && <PrintReport r={r} onDone={() => setPrinting(false)} />}
        </>
      )}
    </div>
  );
}

const Kpi = ({ label, value, sub }: { label: string; value: string; sub: string }) => (
  <div className="px-4 first:pl-0">
    <dt className="text-sm text-tide">{label}</dt>
    <dd className="font-serif text-[28px] leading-tight">{value}</dd>
    <dd className="text-xs text-tide">{sub}</dd>
  </div>
);

function PrintReport({ r, onDone }: { r: HotelReport; onDone: () => void }) {
  return (
    <PrintPortal onDone={onDone}>
      <div style={{ fontFamily: 'var(--font-sans)', color: '#10303a' }}>
        <div style={{ fontFamily: 'var(--font-serif)', fontSize: 24 }}>{appConfig.businessName}: report</div>
        <p>{formatDayLong(r.from)} to {formatDayLong(r.to)}</p>
        <p>Occupancy {pct(r.occupancy)} ({r.sold} of {r.available} room-nights). ADR {formatMoney(r.adr)}. RevPAR {formatMoney(r.revpar)}. Room revenue {formatMoney(r.roomRevenue)}. Extras {formatMoney(r.extrasRevenue)}.</p>
        <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 12 }}>
          <thead><tr style={{ borderBottom: '1px solid #10303a', textAlign: 'left' }}><th>Night</th><th style={{ textAlign: 'right' }}>Sold</th><th style={{ textAlign: 'right' }}>Occupancy</th><th style={{ textAlign: 'right' }}>Revenue</th></tr></thead>
          <tbody>
            {r.daily.map((d) => (
              <tr key={d.night} style={{ borderBottom: '1px solid #cbd6d4' }}><td>{formatDay(d.night)}</td><td style={{ textAlign: 'right' }}>{d.sold}</td><td style={{ textAlign: 'right' }}>{pct(d.occupancy)}</td><td style={{ textAlign: 'right' }}>{formatMoney(d.revenue)}</td></tr>
            ))}
          </tbody>
        </table>
        <p style={{ marginTop: 12 }}>Payments: {r.payments.map((p) => `${methodLabels[p.method as PaymentMethod]} ${formatMoney(p.total)}`).join(', ') || 'none'}.</p>
      </div>
    </PrintPortal>
  );
}
