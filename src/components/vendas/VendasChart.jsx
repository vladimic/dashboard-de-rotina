import { useRef, useState } from 'react';
import { useElementSize } from '../../hooks/useElementSize';
import { fmtDay } from '../../utils/vendas';
import styles from './Vendas.module.css';

const L_MIN = 36;
const R = 46;
const B = 24;
const T = 22;
const SINGLE_BAR = 70;
const DAY_MS = 86400000;
const TICK_GAP = 46; // minimum px between two dates on the x axis
const LABEL_GAP = 90; // minimum px between two days that carry value labels

// A "nice" step (1, 2, 5 x 10^k) giving about four intervals over `range`.
function niceStep(range) {
  const raw = Math.max(range, 1) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 5, 10].find((m) => m * mag >= raw) || 10) * mag;
}

// Stacked area of deals per stage over the daily photos, drawn at the size of
// its box. `rows` come in table order (first row = top of the stack). Values
// sit inside the bands, the total above the stack, today's values in the
// right margin; hovering a day lists every stage with its count. In `pct`
// mode each day is closed at 100% and every stage is its share of that day.
// `format` shows the numbers (default as they are); `zoom` starts the scale near
// the lowest total instead of zero, for series that barely move (photo counts).
// `refined` quiets the grid, labels only the days the total changes (plus the
// period's highest and lowest, marked with a dot) and keeps the labels apart;
// `outline` draws one-series charts as a line over a light area.
export default function VendasChart({ rows, points, mode = 'qty', format = (v) => v, zoom = false, refined = false, outline = false }) {
  const [boxRef, { w: W, h: H }] = useElementSize();
  const tipRef = useRef(null);
  const [hover, setHover] = useState(null);

  const empty = points.length === 0;
  const ready = W > 0 && H > 0 && !empty;

  let svg = null;
  let hp = null;
  if (ready) {
    const list = [...rows].reverse(); // base first
    const pct = mode === 'pct';
    const qtyOf = (p, s) => p.stages[s.id]?.n ?? 0;
    const qtyTotal = (p) => list.reduce((t, s) => t + qtyOf(p, s), 0);
    const valueOf = (p, s) => (pct ? (qtyTotal(p) ? (qtyOf(p, s) / qtyTotal(p)) * 100 : 0) : qtyOf(p, s));
    const totalOf = (p) => list.reduce((t, s) => t + valueOf(p, s), 0);
    const maxT = pct ? 100 : Math.max(...points.map(totalOf), 1);
    const minT = Math.min(...points.map(totalOf));
    let step;
    let top;
    let yMin = 0;
    if (pct) {
      step = 20;
      top = 100;
    } else if (zoom) {
      const span = Math.max(maxT - minT, maxT * 0.01, 5);
      step = niceStep(span * 1.6);
      yMin = Math.max(0, Math.floor((minT - span * 0.3) / step) * step);
      top = Math.max(Math.ceil((maxT + span * 0.3) / step) * step, yMin + step);
    } else {
      step = maxT > 600 ? niceStep(maxT) : maxT > 150 ? 100 : maxT > 60 ? 20 : maxT > 25 ? 10 : 5;
      top = Math.ceil((maxT + 1) / step) * step;
    }
    const fmt = (v) => (pct ? `${Math.round(v)}%` : format(v));
    // Left margin wide enough for the longest axis number (e.g. 10.800).
    const L = Math.max(L_MIN, String(pct ? '100%' : format(top)).length * 6.2 + 14);
    const n = points.length;
    const t0 = points[0].t;
    const t1 = points.at(-1).t;
    const X = (p) => (n === 1 ? (L + W - R) / 2 : L + ((p.t - t0) / (t1 - t0)) * (W - L - R));
    const Y = (v) => T + (1 - Math.min(1, Math.max(0, (v - yMin) / (top - yMin)))) * (H - T - B);
    const cum = (p, k) => list.slice(0, k + 1).reduce((t, s) => t + valueOf(p, s), 0);
    const lowOf = (p, k) => (k ? cum(p, k - 1) : 0);
    const lastPoint = points.at(-1);

    // Highest and lowest total of the period (refined charts mark them).
    const totals = points.map(totalOf);
    let maxI = 0;
    let minI = 0;
    totals.forEach((v, i) => {
      if (v > totals[maxI]) maxI = i;
      if (v < totals[minI]) minI = i;
    });
    const extremeIdx = refined && !pct && n > 1 && maxI !== minI ? [maxI, minI] : [];

    // Days that carry value labels: spaced apart, clear of both edges. Refined
    // charts label only the days the total changes, away from the extremes.
    const labelIdx = [];
    if (refined && !pct && n > 1) {
      const placed = extremeIdx.map((i) => X(points[i]));
      points.forEach((p, i) => {
        if (i === n - 1 || extremeIdx.includes(i) || X(lastPoint) - X(p) <= 40) return;
        if (i > 0 && totals[i] === totals[i - 1]) return;
        const x = X(p);
        if (placed.every((px) => Math.abs(px - x) >= 58)) {
          placed.push(x);
          labelIdx.push(i);
        }
      });
    } else if (n === 1) labelIdx.push(0);
    else {
      let lastX = -999;
      points.forEach((p, i) => {
        if (i > 0 && i < n - 1 && X(p) - lastX >= LABEL_GAP && X(p) >= L + 30 && X(lastPoint) - X(p) >= 70) {
          labelIdx.push(i);
          lastX = X(p);
        }
      });
    }

    // Where the value labels go: on the spaced-out days.
    const spots = labelIdx.map((i) => ({ p: points[i], x: refined ? Math.max(X(points[i]), L + 18) : X(points[i]), total: i < n - 1 }));

    // Dates on the x axis at a regular step (1, 2, 3, 5, 7... days, the smallest
    // that keeps them apart), counted back from the last day so the sequence is
    // even and ends today.
    const ticks = [];
    if (n === 1) ticks.push({ x: X(points[0]), label: fmtDay(points[0].day) });
    else {
      const pxPerDay = (W - L - R) / Math.max(1, (t1 - t0) / DAY_MS);
      const stepDays = [1, 2, 3, 5, 7, 10, 14, 15, 30].find((d) => d * pxPerDay >= TICK_GAP) || 30;
      for (let t = t1; t >= t0 - 1; t -= stepDays * DAY_MS) {
        ticks.push({ x: X({ t }), label: fmtDay(new Date(t).toISOString().slice(0, 10)) });
      }
    }

    // Today's values in the right margin, kept apart from each other.
    let lastY = -99;
    const rightLabels = list.length === 1 ? [] : [...list]
      .map((s, k) => ({ s, y: (Y(lowOf(lastPoint, k)) + Y(cum(lastPoint, k))) / 2 }))
      .reverse()
      .filter(({ s }) => qtyOf(lastPoint, s) > 0)
      .map(({ s, y }) => {
        const yy = Math.max(y, lastY + 13);
        lastY = yy;
        return { s, y: yy };
      });

    const onMove = (e) => {
      const r = e.currentTarget.ownerSVGElement.getBoundingClientRect();
      const x = e.clientX - r.left;
      let best = 0;
      points.forEach((p, i) => {
        if (Math.abs(X(p) - x) < Math.abs(X(points[best]) - x)) best = i;
      });
      setHover({ i: best, x, y: e.clientY - r.top });
    };
    hp = hover && points[hover.i] ? points[hover.i] : null;

    svg = (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className={styles.svg} role="img">
        {Array.from({ length: Math.round((top - yMin) / step) + 1 }, (_, i) => yMin + i * step).map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={refined ? '#f3eef7' : '#ece4f0'} strokeDasharray={refined ? '2 4' : undefined} />
            <text x={L - 6} y={Y(v) + 4} textAnchor="end" className={styles.axis}>
              {pct ? `${v}%` : format(v)}
            </text>
          </g>
        ))}

        {n === 1
          ? list.map((s, k) => (
              <rect key={s.id} x={X(lastPoint) - SINGLE_BAR / 2} width={SINGLE_BAR} y={Y(cum(lastPoint, k))} height={Math.max(0, Y(lowOf(lastPoint, k)) - Y(cum(lastPoint, k)))} fill={s.color} />
            ))
          : list.map((s, k) => {
              const edge = (fn) => points.map((p) => `${X(p)},${Y(fn(p))}`);
              const area = <polygon key={s.id} fill={s.color} opacity={outline ? 0.22 : 0.93} points={[...edge((p) => cum(p, k)), ...edge((p) => lowOf(p, k)).reverse()].join(' ')} />;
              return outline ? (
                <g key={s.id}>
                  {area}
                  <polyline fill="none" stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" points={edge((p) => cum(p, k)).join(' ')} />
                </g>
              ) : (
                area
              );
            })}

        {extremeIdx.map((i) => {
          const p = points[i];
          const x = X(p);
          const high = i === maxI;
          return (
            <g key={`ext${i}`}>
              <circle cx={x} cy={Y(totals[i])} r="4.5" fill="#2a2230" stroke="#fff" strokeWidth="1.5" />
              {X(lastPoint) - x > 40 && (
                <text x={Math.max(x, L + 24)} y={Y(totals[i]) - 9} textAnchor="middle" className={styles.total}>
                  {high ? '▲' : '▼'} {format(totals[i])}
                </text>
              )}
            </g>
          );
        })}

        {spots.map(({ p, x, total }) => {
          return (
            <g key={p.day}>
              {list.map((s, k) => {
                const v = valueOf(p, s);
                const lo = Y(lowOf(p, k));
                const hi = Y(cum(p, k));
                return list.length > 1 && qtyOf(p, s) > 0 && lo - hi >= 14 ? (
                  <text key={s.id} x={x} y={(lo + hi) / 2 + 4} textAnchor="middle" className={styles.lab}>
                    {fmt(v)}
                  </text>
                ) : null;
              })}
              {!pct && total && (
                <text x={x} y={Y(totalOf(p)) - 5} textAnchor="middle" className={styles.total}>
                  {format(totalOf(p))}
                </text>
              )}
            </g>
          );
        })}

        {!pct && (
          <text x={X(lastPoint) + 2} y={Y(totalOf(lastPoint)) - 5} textAnchor="end" className={styles.total}>
            {format(totalOf(lastPoint))}
          </text>
        )}
        {rightLabels.map(({ s, y }) => (
          <text key={s.id} x={W - R + 6} y={y + 4} className={styles.end} style={{ fill: s.color }}>
            {fmt(valueOf(lastPoint, s))}
          </text>
        ))}

        {ticks.map((tk) => (
          <text key={tk.label} x={tk.x} y={H - 6} textAnchor="middle" className={styles.axis}>
            {tk.label}
          </text>
        ))}

        {hp && <line x1={X(hp)} x2={X(hp)} y1={T} y2={H - B} stroke="#2a2230" strokeDasharray="3 3" />}
        <rect x={L} y={T} width={W - L - R} height={H - T - B} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
      </svg>
    );
  }

  const isToday = hp && hp === points.at(-1);
  const totalHover = hp ? rows.reduce((t, s) => t + (hp.stages[s.id]?.n ?? 0), 0) : 0;
  const pctHover = (n) => (totalHover ? `${Math.round((n / totalHover) * 100)}% · ${n}` : n);

  return (
    <div className={styles.chartBox} ref={boxRef}>
      {empty && <div className={styles.empty}>Sem fotos neste período.</div>}
      {svg}
      {hp && (
        <div ref={tipRef} className={styles.tip} style={{ left: Math.min(hover.x + 14, W - 270), top: Math.max(0, Math.min(hover.y - 20, H - 260)) }}>
          <div className={styles.tipHead}>
            {fmtDay(hp.day)}
            {isToday ? ' · hoje' : ''}
          </div>
          {rows.map((s) => {
            const st = hp.stages[s.id];
            if (!st) return null;
            return (
              <div key={s.id} className={styles.tipRow}>
                <span>
                  <i className={styles.dot} style={{ background: s.color }} />
                  {s.label}
                </span>
                <b>{mode === 'pct' ? pctHover(st.n) : format(st.n)}</b>
              </div>
            );
          })}
          <div className={`${styles.tipRow} ${styles.tipTotal}`}>
            <span>Total</span>
            <span>{format(totalHover)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
