/* Game-like progress, always counted from real records: a ring for today's checklist, a streak, and a small celebration. */
import { Icon } from "./shell.jsx";

export function Ring({ done, total }) {
  const r = 34;
  const around = 2 * Math.PI * r;
  const share = total ? Math.min(done / total, 1) : 1;
  return (
    <svg className="ring" width="92" height="92" viewBox="0 0 84 84" role="img" aria-label={`${done} of ${total} done today`}>
      <defs><linearGradient id="ring-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#22b8ee" /><stop offset=".55" stopColor="#2563eb" /><stop offset="1" stopColor="#7c5cff" /></linearGradient></defs>
      <circle cx="42" cy="42" r={r} className="ring-bg" />
      <circle cx="42" cy="42" r={r} className="ring-fg" strokeDasharray={around} strokeDashoffset={around * (1 - share)} transform="rotate(-90 42 42)" />
      <text x="42" y="47" textAnchor="middle">{done}/{total}</text>
    </svg>
  );
}

export const Streak = ({ days }) => (
  <span className={`streak ${days ? "on" : ""}`} title="School days in a row with attendance saved"><Icon name="flame" />{days ? `${days}-day streak` : "Mark attendance to start a streak"}</span>
);

const BITS = [[-120, -70, "#22b8ee"], [-80, -110, "#7c5cff"], [-40, -80, "#f59e0b"], [0, -125, "#2563eb"], [40, -85, "#10b981"], [80, -112, "#ec4899"], [120, -72, "#22b8ee"],
  [-100, -30, "#10b981"], [-55, -45, "#ec4899"], [55, -48, "#f59e0b"], [100, -32, "#7c5cff"], [-20, -55, "#2563eb"], [20, -60, "#10b981"]];
/* Plays once when it appears. Hidden from screen readers and from anyone who asked for less motion. */
export const Confetti = () => (
  <span className="confetti" aria-hidden="true">{BITS.map(([x, y, c], i) => <i key={i} style={{ "--x": `${x}px`, "--y": `${y}px`, "--c": c, "--r": `${(i % 2 ? 1 : -1) * (160 + i * 25)}deg`, animationDelay: `${(i % 4) * 40}ms` }} />)}</span>
);

/* One line of the daily checklist. */
export const Check = ({ ok, children }) => <li className={ok ? "ok" : ""}><Icon name={ok ? "check" : "ring"} />{children}</li>;
