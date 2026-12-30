import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldCheck, Zap, Users } from 'lucide-react';
import styles from './about.module.css';
import NightSchool from '@/components/site/NightSchool';

export const metadata: Metadata = {
  title: 'About Us — School247',
  description:
    'Our mission to empower Indian schools with a modern AI operations layer that connects administrators, teachers, and parents.',
};

export default function AboutPage() {
  return (
    <div className={styles.page}>
      <section className="page-head">
        <div className={styles.container}>
          <h1>School offices deserve better software</h1>
          <p>Paper registers, WhatsApp groups and software from decades ago still run too many schools. We are changing that.</p>
        </div>
      </section>

      <section className={styles.storySection}>
        <div className={styles.container}>
          <div className={styles.storyCard}>
            <div className={styles.storyHeader}>
              <h2>Built from first-hand observations inside Indian schools</h2>
            </div>
            <div className={styles.storyBody}>
              <p>
                When you visit an independent private school in India—whether in a metro or a Tier 2/Tier 3 city—you
                witness dedicated teachers and administrators who are overwhelmed by administrative busywork.
                Teachers spend precious teaching minutes calling out morning roll calls and writing notices by hand.
                Administrators chase parents over the phone for delayed quarterly fees. And parents remain in the dark,
                relying on word-of-mouth or unmonitored WhatsApp groups.
              </p>
              <p>
                Existing school ERPs were built for accountants 15 years ago—not for teachers on smartphones, and certainly
                not for busy parents. They are complex databases that require weeks of training and suffer from near-zero
                daily user adoption.
              </p>
              <p>
                <strong>School247 was born out of a simple belief:</strong> Schools do not need more software complexity.
                They need a modern, intelligent operations layer that works alongside what they already have, automates
                repetitive administrative friction, and connects school communities with dignity and simplicity.
              </p>
            </div>
          </div>

          <div className={styles.valuesGrid}>
            <div className={styles.valCard}>
              <div className={styles.valIcon}><ShieldCheck size={26} color="#1257F0" /></div>
              <h3>Privacy by Design</h3>
              <p>
                We treat student and parent data with utmost sanctity. We strictly adhere to India’s DPDP framework
                with isolated school tenant architecture.
              </p>
            </div>
            <div className={styles.valCard}>
              <div className={styles.valIcon}><Zap size={26} color="#F59E0B" /></div>
              <h3>Teacher Ergonomics</h3>
              <p>
                If a feature takes more than 60 seconds of a teacher’s time, we redesign it. Faculty should teach, not do data entry.
              </p>
            </div>
            <div className={styles.valCard}>
              <div className={styles.valIcon}><Users size={26} color="#10B981" /></div>
              <h3>Respectful Coexistence</h3>
              <p>
                We never force schools to rip-and-replace trusted systems. We connect disparate workflows and elevate them.
              </p>
            </div>
          </div>
        </div>
      </section>

      <NightSchool title="Come and see it" text="We show you School247 with a sample school, and you ask anything." />
    </div>
  );
}
