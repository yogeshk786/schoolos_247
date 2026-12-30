import Link from 'next/link';
import School from './School';
import day from './day.module.css';
import styles from './home.module.css';

/* The school at night, with its lights on: the last thing on the page, above the footer. */
export default function NightSchool({ title, text, label = 'Book a demo', href = '/book-demo' }: { title: string; text: string; label?: string; href?: string }) {
  return (
    <section className={`${styles.last} ${day.stage}`} data-time="night" data-dark="true">
      <School hour={9} minute={30} className={`${day.school} ${styles.lastSchool}`} />
      <div className={styles.lastWords}>
        <h2>{title}</h2>
        <p>{text}</p>
        <Link href={href} className="btn btn-primary btn--lg">{label}</Link>
      </div>
    </section>
  );
}
