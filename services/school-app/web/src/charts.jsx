/* Charts, drawn plainly: thin bars from one baseline, a 2px line, hairline gridlines, one axis.
   Colour says which series a mark belongs to and nothing else; every chart has a legend or names its one series,
   shows the exact figure on hover or focus, and can be opened as a table. */
import { useEffect, useRef, useState } from "react";

/* A chart is drawn at the real width of its box, so its text is the same size on a phone as on a wide screen. */
function useWidth(fallback = 600) {
  const ref = useRef(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return undefined;
    const measure = () => setWidth(Math.max(260, Math.round(ref.current.clientWidth)));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return [ref, width];
}
/* The hover box sits just inside the top of the plot and never runs off either side. */
const tipAt = (x, W) => ({ left: Math.min(W - 86, Math.max(86, x)), top: 4 });

/* 1,62,000 becomes 1.6L: short enough for an axis, in the way amounts are said in India. */
export function compact(n) {
  const a = Math.abs(n);
  const trim = (x) => String(Math.round(x * 10) / 10).replace(/\.0$/, "");
  if (a >= 1e7) return `${trim(n / 1e7)}Cr`;
  if (a >= 1e5) return `${trim(n / 1e5)}L`;
  if (a >= 1000) return `${trim(n / 1000)}K`;
  return String(Math.round(n));
}
/* A round number at or above the largest value, and the steps up to it. */
function scale(max, steps = 4) {
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  const rough = max / steps;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough);
  const top = Math.ceil(max / step) * step;
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step) };
}
/* A column with a rounded top and a square foot on the baseline. */
const column = (x, y, w, h, r = 4) => {
  const k = Math.min(r, w / 2, h);
  return `M${x} ${y + h}V${y + k}Q${x} ${y} ${x + k} ${y}H${x + w - k}Q${x + w} ${y} ${x + w} ${y + k}V${y + h}Z`;
};

function Table({ head, rows }) {
  return (
    <details className="viz-table"><summary>See the numbers</summary>
      <div className="wrap"><table><tbody><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr>
        {rows.map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody></table></div>
    </details>
  );
}
const Legend = ({ series }) => <div className="viz-legend">{series.map((s, i) => <span key={s}><i className={`s${i + 1}`} />{s}</span>)}</div>;

/* Groups of columns: one group for each row, one column in it for each series (two at most). */
export function Columns({ rows, series, format = (n) => String(n), tick = compact, label, ceiling }) {
  const [tip, setTip] = useState(null);
  const [box, W] = useWidth();
  const H = 230, left = 44, right = 8, top = 10, bottom = 26;
  const { top: max, ticks } = scale(ceiling ?? Math.max(0, ...rows.flatMap((r) => r.values)));
  const band = (W - left - right) / Math.max(1, rows.length);
  const bar = Math.min(24, (band - 16) / series.length - 2);
  const y = (v) => top + (H - top - bottom) * (1 - v / max);
  return (
    <div className="viz" ref={box} role="group" aria-label={label}>
      {series.length > 1 && <Legend series={series} />}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}. ${rows.map((r) => `${r.name}: ${series.map((s, i) => `${s} ${format(r.values[i])}`).join(", ")}`).join(". ")}`}>
        {ticks.map((t) => <g key={t}><line x1={left} x2={W - right} y1={y(t)} y2={y(t)} className={t === 0 ? "axis" : "grid"} /><text x={left - 8} y={y(t) + 4} textAnchor="end">{tick(t)}</text></g>)}
        {rows.map((r, i) => {
          const start = left + band * i + (band - (bar + 2) * series.length + 2) / 2;
          return (
            <g key={r.name}>
              {r.values.map((v, s) => v > 0 && <path key={s} d={column(start + (bar + 2) * s, y(v), bar, y(0) - y(v))} className={`s${s + 1}`} />)}
              <text x={left + band * i + band / 2} y={H - 8} textAnchor="middle">{r.name}</text>
              <rect x={left + band * i} y={top} width={band} height={H - top - bottom} className="hit" tabIndex="0" aria-label={`${r.name}: ${series.map((sn, s) => `${sn} ${format(r.values[s])}`).join(", ")}`}
                onMouseEnter={() => setTip(i)} onMouseLeave={() => setTip(null)} onFocus={() => setTip(i)} onBlur={() => setTip(null)} />
            </g>);
        })}
      </svg>
      {tip !== null && <div className="viz-tip" style={tipAt(left + band * tip + band / 2, W)}><b>{rows[tip].name}</b>{series.map((s, i) => <span key={s}><i className={`s${i + 1}`} />{s}: {format(rows[tip].values[i])}</span>)}{rows[tip].note && <span>{rows[tip].note}</span>}</div>}
      <Table head={["", ...series]} rows={rows.map((r) => [r.name, ...r.values.map(format)])} />
    </div>
  );
}

/* One line across time, with its last value named at the end, and an optional dashed line for a target or a limit. */
export function Line({ points, format = (n) => String(n), name, floor, ceiling, reference, label }) {
  const [tip, setTip] = useState(null);
  const [box, W] = useWidth();
  const H = 220, left = 40, right = 56, top = 12, bottom = 26;
  if (!points.length) return <p className="mut" ref={box}>Nothing to draw yet.</p>;
  const values = points.map((p) => p.value);
  const low = floor ?? Math.floor(Math.min(...values, reference?.value ?? Infinity) / 10) * 10;
  const high = ceiling ?? Math.ceil(Math.max(...values, reference?.value ?? -Infinity) / 10) * 10;
  const span = Math.max(1, high - low);
  const x = (i) => left + (points.length === 1 ? (W - left - right) / 2 : ((W - left - right) * i) / (points.length - 1));
  const y = (v) => top + (H - top - bottom) * (1 - (v - low) / span);
  // Steps of 5, 10, 20 or 25, so every label on the axis is a round number.
  const step = [5, 10, 20, 25, 50].find((s) => span / s <= 6) || 100;
  const ticks = Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => low + i * step);
  const last = points.at(-1);
  const marks = [...new Set([0, Math.floor((points.length - 1) / 2), points.length - 1])];
  return (
    <div className="viz" ref={box} role="group" aria-label={label}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}. ${points.length} points, from ${points[0].name} to ${last.name}. Latest: ${format(last.value)}.`}>
        {ticks.map((t, i) => <g key={t}><line x1={left} x2={W - right} y1={y(t)} y2={y(t)} className={i === 0 ? "axis" : "grid"} /><text x={left - 8} y={y(t) + 4} textAnchor="end">{format(t)}</text></g>)}
        {reference && <g><line x1={left} x2={W - right} y1={y(reference.value)} y2={y(reference.value)} className="ref" /><text x={W - right + 6} y={y(reference.value) + 4}>{reference.name}</text></g>}
        <path d={points.map((p, i) => `${i ? "L" : "M"}${x(i)} ${y(p.value)}`).join("")} className="line s1" />
        <circle cx={x(points.length - 1)} cy={y(last.value)} r="5" className="dot s1" />
        {!reference && <text x={x(points.length - 1) + 10} y={y(last.value) + 4} className="strong">{format(last.value)}</text>}
        {marks.map((i) => <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}>{points[i].name}</text>)}
        {tip !== null && <g><line x1={x(tip)} x2={x(tip)} y1={top} y2={H - bottom} className="cross" /><circle cx={x(tip)} cy={y(points[tip].value)} r="5" className="dot s1" /></g>}
        {points.map((p, i) => <rect key={p.name} x={x(i) - (W - left - right) / points.length / 2} y={top} width={(W - left - right) / points.length} height={H - top - bottom} className="hit" tabIndex="0"
          aria-label={`${p.name}: ${format(p.value)}`} onMouseEnter={() => setTip(i)} onMouseLeave={() => setTip(null)} onFocus={() => setTip(i)} onBlur={() => setTip(null)} />)}
      </svg>
      {tip !== null && <div className="viz-tip" style={tipAt(x(tip), W)}><b>{points[tip].name}</b><span><i className="s1" />{name}: {format(points[tip].value)}</span>{points[tip].note && <span>{points[tip].note}</span>}</div>}
      <Table head={["", name]} rows={points.map((p) => [p.name, format(p.value)])} />
    </div>
  );
}

/* A ranked list: a name, a thin bar from the left, and the figure at its tip. */
export function Bars({ rows, format = (n) => String(n), max, label, tone = 1 }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="mut">Nothing to show yet.</p>;
  return (
    <div className="viz hbars" role="list" aria-label={label}>
      {rows.map((r) => (
        <div className="hbar" role="listitem" key={r.name} title={r.note || undefined}>
          <span className="name">{r.name}{r.note && <small>{r.note}</small>}</span>
          <span className="track"><i className={`s${tone}`} style={{ width: `${Math.max(0, Math.min(100, (r.value / top) * 100))}%` }} /><b>{format(r.value)}</b></span>
        </div>))}
    </div>
  );
}
