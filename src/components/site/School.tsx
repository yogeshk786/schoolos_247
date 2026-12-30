/* The school in the picture. Its colours come from the time of day set on the parent (see day.module.css). */
import styles from './day.module.css';

const Tree = ({ x, y, s = 1 }: { x: number; y: number; s?: number }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <path className={styles.trunk} d="M-5 0 L-3 -52 H3 L5 0Z" />
    <circle className={styles.leaf} cx="0" cy="-78" r="34" />
    <circle className={styles.leaf} cx="-24" cy="-58" r="24" />
    <circle className={styles.leaf} cx="24" cy="-56" r="25" />
    <path className={styles.leafHi} d="M-32 -82 A34 34 0 0 1 8 -111 A40 40 0 0 0 -18 -74 A24 24 0 0 0 -44 -48 A24 24 0 0 1 -32 -82Z" />
  </g>
);

export default function School({ hour, minute, className }: { hour: number; minute: number; className?: string }) {
  const upper = [112, 172, 232, 500, 560, 620];
  return (
    <svg className={className} viewBox="0 0 1400 600" preserveAspectRatio="xMinYMax slice" role="img" aria-label="A school building with a clock">
      <path className={styles.far} d="M0 452 C160 398 330 404 520 436 S900 388 1090 418 S1320 452 1400 432 V600 H0Z" />
      <path className={styles.near} d="M0 496 C260 462 560 470 800 488 S1200 470 1400 492 V600 H0Z" />
      <rect className={styles.ground} y="530" width="1400" height="70" />
      <rect className={styles.road} y="562" width="1400" height="38" />

      <Tree x={36} y={534} s={1.15} />

      {/* wings */}
      <rect className={styles.wall} x="84" y="338" width="612" height="194" />
      <rect className={styles.shade} x="84" y="338" width="612" height="16" />
      <rect className={styles.shade} x="620" y="338" width="76" height="194" />
      <rect className={styles.trim} x="74" y="322" width="632" height="18" rx="3" />
      <rect className={styles.trim} x="84" y="430" width="612" height="6" />
      {upper.map((x) => (
        <g key={x}>
          <rect className={styles.window} x={x} y="366" width="40" height="48" rx="3" />
          <path className={styles.frame} d={`M${x + 20} 366 V414 M${x} 388 H${x + 40}`} />
        </g>
      ))}
      {upper.map((x) => <path key={x} className={styles.arch} d={`M${x - 4} 532 V478 a24 24 0 0 1 48 0 V532Z`} />)}

      {/* clock tower */}
      <path className={styles.trim} d="M306 236 L390 178 L474 236Z" />
      <rect className={styles.tower} x="318" y="234" width="144" height="298" />
      <rect className={styles.shade} x="426" y="234" width="36" height="298" />
      <rect className={styles.shade} x="318" y="234" width="144" height="10" />
      <circle className={styles.trim} cx="390" cy="294" r="41" />
      <circle className={styles.face} cx="390" cy="294" r="35" />
      {[0, 90, 180, 270].map((a) => <rect key={a} className={styles.tick} x="389" y="263" width="2" height="7" transform={`rotate(${a} 390 294)`} />)}
      <rect className={styles.hand} x="388" y="275" width="4" height="21" rx="2" style={{ transform: `rotate(${(hour % 12) * 30 + minute / 2}deg)` }} />
      <rect className={styles.hand} x="388.7" y="266" width="2.6" height="30" rx="1.3" style={{ transform: `rotate(${minute * 6}deg)` }} />
      <circle className={styles.pin} cx="390" cy="294" r="3.4" />
      <rect className={styles.window} x="346" y="362" width="36" height="48" rx="3" />
      <rect className={styles.window} x="398" y="362" width="36" height="48" rx="3" />
      <path className={styles.door} d="M354 532 V474 a36 36 0 0 1 72 0 V532Z" />
      <path className={styles.frame} d="M390 440 V532" />
      <path className={styles.step} d="M338 532 H442 L452 546 H328Z" />

      {/* flag */}
      <rect className={styles.pole} x="388.5" y="86" width="3" height="94" />
      <rect x="392" y="90" width="54" height="12" fill="#FF9933" />
      <rect x="392" y="102" width="54" height="12" fill="#fff" />
      <rect x="392" y="114" width="54" height="12" fill="#138808" />
      <circle cx="419" cy="108" r="4.4" fill="none" stroke="#000080" strokeWidth="1.2" />

      {/* boundary wall */}
      <rect className={styles.fence} x="706" y="506" width="694" height="28" />
      <rect className={styles.trim} x="706" y="500" width="694" height="7" />
      <Tree x={760} y={536} s={1.05} />
      <Tree x={1190} y={536} s={1.2} />
      <Tree x={1330} y={536} s={0.95} />

      {/* school bus */}
      <g className={styles.bus}>
        <ellipse cx="104" cy="82" rx="104" ry="6" fill="#0B1220" opacity=".18" />
        <path d="M8 4 H168 q10 0 14 9 l14 28 q6 3 6 10 V68 q0 6 -6 6 H8 q-6 0 -6 -6 V10 q0 -6 6 -6Z" fill="#FFB400" />
        <path d="M2 50 H202 V60 H2Z" fill="#0B1220" opacity=".8" />
        {[14, 46, 78, 110].map((x) => <rect key={x} className={styles.window} x={x} y="14" width="26" height="24" rx="3" />)}
        <path className={styles.window} d="M144 14 H166 q5 0 7 5 l9 19 H144Z" />
        {[44, 160].map((x) => <g key={x}><circle cx={x} cy="74" r="13" fill="#0B1220" /><circle cx={x} cy="74" r="5.5" fill="#C9D3E2" /></g>)}
      </g>
    </svg>
  );
}
