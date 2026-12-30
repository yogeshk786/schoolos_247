'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { ChevronDown, Menu, X } from 'lucide-react';
import styles from './Navbar.module.css';

const GROUPS = [
  {
    label: 'Product',
    links: [
      { label: 'Overview', href: '/platform', note: 'What School247 is' },
      { label: 'All features', href: '/features', note: 'Fees, attendance, exams and more' },
      { label: 'How it works', href: '/how-it-works', note: 'From your Excel file to daily use' },
      { label: 'Integrations', href: '/integrations', note: 'WhatsApp, SMS and email' },
      { label: 'Security', href: '/security', note: 'Who can see what' },
    ],
  },
  {
    label: 'For your school',
    links: [
      { label: 'Owners', href: '/solutions/school-owners', note: 'See the whole school' },
      { label: 'Principals', href: '/solutions/principals', note: 'Run the day' },
      { label: 'Office staff', href: '/solutions/administrators', note: 'Fees, records, enquiries' },
      { label: 'Teachers', href: '/solutions/teachers', note: 'Attendance, homework, marks' },
      { label: 'Parents', href: '/solutions/parents', note: 'One app for their child' },
    ],
  },
];
const LINKS = [
  { label: 'Pricing', href: '/pricing' },
  { label: 'Contact', href: '/contact' },
];

export default function Navbar() {
  const path = usePathname();
  const [open, setOpen] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [seen, setSeen] = useState(path);

  // Going to another page closes whatever was open.
  if (seen !== path) {
    setSeen(path);
    setOpen(null);
    setMenu(false);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(null); setMenu(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    document.body.style.overflow = menu ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [menu]);

  return (
    <header className={styles.bar}>
      <div className={styles.inner}>
        <Link href="/" className={styles.logo}>
          <Image src="/Logo.png" alt="School247" width={849} height={294} sizes="160px" loading="eager" />
        </Link>

        <nav className={styles.nav} aria-label="Main">
          {GROUPS.map((g) => (
            <div
              key={g.label}
              className={styles.group}
              onMouseEnter={() => setOpen(g.label)}
              onMouseLeave={() => setOpen(null)}
              onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(null); }}
            >
              <button type="button" className={styles.link} aria-expanded={open === g.label} onClick={() => setOpen(g.label)}>
                {g.label}
                <ChevronDown size={16} aria-hidden />
              </button>
              {open === g.label && (
                <div className={styles.drop}>
                  {g.links.map((l) => (
                    <Link key={l.href} href={l.href} className={styles.dropLink} onClick={() => setOpen(null)}>
                      <b>{l.label}</b>
                      <span>{l.note}</span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          ))}
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className={styles.link}>{l.label}</Link>
          ))}
        </nav>

        <div className={styles.actions}>
          {/* The app is a separate page, not part of this site's router. */}
          <a href="/portal" className={styles.signin}>Sign in</a>
          <Link href="/book-demo" className="btn btn-primary btn--sm">Book a demo</Link>
          <button type="button" className={styles.toggle} aria-label={menu ? 'Close menu' : 'Open menu'} aria-expanded={menu} onClick={() => setMenu(!menu)}>
            {menu ? <X size={24} aria-hidden /> : <Menu size={24} aria-hidden />}
          </button>
        </div>
      </div>

      {menu && (
        <nav className={styles.sheet} aria-label="Menu">
          {GROUPS.map((g) => (
            <div key={g.label} className={styles.sheetGroup}>
              <p>{g.label}</p>
              {g.links.map((l) => <Link key={l.href} href={l.href} onClick={() => setMenu(false)}>{l.label}</Link>)}
            </div>
          ))}
          <div className={styles.sheetGroup}>
            {LINKS.map((l) => <Link key={l.href} href={l.href} onClick={() => setMenu(false)}>{l.label}</Link>)}
            <a href="/portal">Sign in</a>
          </div>
        </nav>
      )}
    </header>
  );
}
