import Link from 'next/link';
import Shot from '@/components/site/Shot';
import logo from '@/pictures/logo.webp';
import styles from './Footer.module.css';

const COLUMNS = [
  { title: 'Product', links: [['Overview', '/platform'], ['All features', '/features'], ['How it works', '/how-it-works'], ['Integrations', '/integrations'], ['Pricing', '/pricing'], ['Security', '/security']] },
  { title: 'For your school', links: [['Owners', '/solutions/school-owners'], ['Principals', '/solutions/principals'], ['Office staff', '/solutions/administrators'], ['Teachers', '/solutions/teachers'], ['Parents', '/solutions/parents']] },
  { title: 'Company', links: [['About', '/about'], ['Blog', '/blog'], ['Guides', '/resources'], ['Careers', '/careers'], ['Contact', '/contact'], ['Book a demo', '/book-demo']] },
  { title: 'Legal', links: [['Privacy', '/privacy-policy'], ['Terms', '/terms-of-service'], ['Cookies', '/cookie-policy']] },
];

export default function Footer() {
  return (
    <footer className={styles.footer} data-dark="true">
      <div className={styles.inner}>
        <div className={styles.brand}>
          <Shot big={logo} alt="School247" first />
          <p>AI software for the everyday work of Indian schools.</p>
          <a href="mailto:hello@school247.in">hello@school247.in</a>
          <a href="mailto:support@school247.in">support@school247.in</a>
        </div>
        {COLUMNS.map((c) => (
          <div key={c.title} className={styles.col}>
            <p>{c.title}</p>
            {c.links.map(([label, href]) => <Link key={href} href={href}>{label}</Link>)}
          </div>
        ))}
      </div>
      <p className={styles.last}>© 2026 School247. Made in India.</p>
    </footer>
  );
}
