import type { Metadata } from 'next';
import Link from 'next/link';
import { Mail, Phone, Building2 } from 'lucide-react';
import ContactForm from '@/components/ContactForm';
import styles from './contact.module.css';

export const metadata: Metadata = {
  title: 'Contact Us — School247',
  description:
    'Get in touch with the School247 educational technology team for product demonstrations, institutional partnerships, and support.',
};

const PHONES = [
  { name: 'Office 1', phone: '8209601281' },
  { name: 'Office 2', phone: '8302628901' },
  { name: 'Tech lead', phone: '8320799446' },
];

export default function ContactPage() {
  return (
    <div className={styles.page}>
      <section className="page-head">
        <div className={styles.container}>
          <h1>Talk to us</h1>
          <p>Ask about School247, a price, or moving from the software you use now.</p>
        </div>
      </section>

      <section className={styles.contentSection}>
        <div className={styles.container}>
          <div className={styles.grid}>
            {/* Contact Information & Channels */}
            <div className={styles.infoCol}>
              <div className={styles.infoCard}>
                <h2 className={styles.cardHeading}>Direct Communication</h2>
                <div className={styles.channelList}>
                  <div className={styles.channelItem}>
                    <div className={styles.channelIcon}><Mail size={20} color="#1257F0" /></div>
                    <div>
                      <strong>Email Inquiries</strong>
                      <a href="mailto:contact@school247.in">contact@school247.in</a>
                      <span>Responses within 4 business hours</span>
                    </div>
                  </div>
                  <div className={styles.channelItem}>
                    <div className={styles.channelIcon}><Phone size={20} color="#10B981" /></div>
                    <div>
                      <strong>Call us</strong>
                      {PHONES.map(({ name, phone }) => (
                        <a key={name} href={`tel:+91${phone}`} className={styles.phone}>
                          <span>{name}</span> +91&nbsp;{phone}
                        </a>
                      ))}
                      <span>Mon – Sat, 8:00 AM – 6:00 PM IST</span>
                    </div>
                  </div>
                  <div className={styles.channelItem}>
                    <div className={styles.channelIcon}><Building2 size={20} color="#6366F1" /></div>
                    <div>
                      <strong>Corporate Headquarters</strong>
                      <span>Bangalore & Delhi NCR, India</span>
                      <span>Serving schools nationwide</span>
                    </div>
                  </div>
                </div>

                <div className={styles.demoPrompt}>
                  <h3>Looking for a live product demo?</h3>
                  <p>Our dedicated demo session includes custom class setup and pricing quotes.</p>
                  <Link href="/book-demo" className="btn btn-primary">
                    Book a Free School Demo →
                  </Link>
                </div>
              </div>
            </div>

            {/* Quick General Message Form */}
            <div className={styles.formCol}>
              <div className={styles.formCard}>
                <h2 className={styles.cardHeading}>Send us a message</h2>
                <ContactForm />
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
