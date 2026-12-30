'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Download, RefreshCw, Trash2, Search, X } from 'lucide-react';
import styles from './admin.module.css';

type Kind = 'demo' | 'message' | 'newsletter';

const KIND_NAME: Record<Kind, string> = { demo: 'Demo booking', message: 'Message', newsletter: 'Newsletter' };

// Shown as text in a spreadsheet, never run as a formula: anyone can fill in the public forms.
const csvCell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;

interface Booking {
  id: string;
  kind: Kind;
  createdAt: string;
  fullName: string;
  schoolName: string;
  role: string;
  phone: string;
  email: string;
  city: string;
  studentCount: string;
  modules: string[];
  existingSystem: string;
  preferredDate: string;
  notes: string;
  status: 'NEW' | 'CONTACTED' | 'SCHEDULED' | 'COMPLETED' | 'CANCELLED';
  updatedAt?: string;
}

const details = (b: Booking): [string, string][] =>
  (
    [
      ['Name', b.kind === 'demo' ? [b.fullName, b.role].filter(Boolean).join(', ') : b.fullName],
      ['Email', b.email],
      ['Phone', b.phone],
      ['City', b.city],
      ['Students', b.studentCount],
      ['Uses today', b.existingSystem],
      ['Wants the demo', b.preferredDate],
      ['Interested in', (b.modules || []).join(', ')],
      ['Sent', new Date(b.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })],
    ] as [string, string][]
  ).filter(([, value]) => value);

export default function DemoBookingsAdminPage() {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState<Kind | 'all'>('all');
  const [filter, setFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [selectedBooking, setSelectedBooking] = useState<Booking | null>(null);

  const fetchBookings = async () => {
    try {
      const res = await fetch('/api/demo');
      const data = await res.json();
      const ok = Boolean(data.success && data.bookings);
      if (ok) setBookings(data.bookings);
      setFailed(!ok);
    } catch (err) {
      console.error('Failed to load bookings:', err);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const refresh = () => {
    setLoading(true);
    fetchBookings();
  };

  useEffect(() => {
    // The list is filled in when the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchBookings();
  }, []);

  useEffect(() => {
    if (!selectedBooking) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setSelectedBooking(null);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [selectedBooking]);

  const handleStatusChange = async (id: string, newStatus: string) => {
    try {
      const res = await fetch('/api/demo', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status: newStatus }),
      });
      if (res.ok) {
        setBookings((prev) =>
          prev.map((b) => (b.id === id ? { ...b, status: newStatus as Booking['status'] } : b))
        );
      }
    } catch (err) {
      console.error('Failed to update status:', err);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this for good? It cannot be brought back.')) return;
    try {
      const res = await fetch(`/api/demo?id=${id}`, { method: 'DELETE' });
      if (res.ok) {
        setBookings((prev) => prev.filter((b) => b.id !== id));
        if (selectedBooking?.id === id) setSelectedBooking(null);
      }
    } catch (err) {
      console.error('Failed to delete booking:', err);
    }
  };

  const exportCSV = () => {
    if (!bookings.length) return;
    const headers = ['ID', 'Type', 'Date', 'Full Name', 'School Name', 'Role', 'Phone', 'Email', 'City', 'Student Strength', 'Modules', 'Existing Software', 'Preferred Date', 'Message or Notes', 'Status'];
    const rows = bookings.map((b) => [
      b.id,
      KIND_NAME[b.kind],
      b.createdAt,
      b.fullName,
      b.schoolName,
      b.role,
      b.phone,
      b.email,
      b.city,
      b.studentCount,
      (b.modules || []).join(', '),
      b.existingSystem,
      b.preferredDate,
      b.notes,
      b.status,
    ]);
    const csv = [headers, ...rows].map((row) => row.map((cell) => csvCell(String(cell ?? ''))).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `school247_website_messages_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const find = search.trim().toLowerCase();
  const filteredBookings = bookings.filter(
    (b) =>
      (kind === 'all' || b.kind === kind) &&
      (filter === 'ALL' || b.status === filter) &&
      [b.schoolName, b.fullName, b.email, b.phone, b.notes].some((v) => (v || '').toLowerCase().includes(find))
  );

  const count = (k: Kind) => bookings.filter((b) => b.kind === k).length;
  const waiting = bookings.filter((b) => b.kind !== 'newsletter' && b.status === 'NEW').length;
  const cards: [Kind | 'all', string, number][] = [
    ['all', 'Everything', bookings.length],
    ['demo', 'Demo bookings', count('demo')],
    ['message', 'Messages', count('message')],
    ['newsletter', 'Newsletter', count('newsletter')],
  ];

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <div className={styles.header}>
          <div className={styles.titleArea}>
            <h1>Messages and bookings</h1>
            <p>
              Everything schools send from the website.{' '}
              {!loading && !failed && (waiting ? `${waiting} waiting for a reply.` : 'Nobody is waiting for a reply.')}
            </p>
          </div>
          <div className={styles.actions}>
            <button onClick={refresh} className="btn btn-secondary btn--sm">
              <RefreshCw size={14} /> Refresh
            </button>
            <button onClick={exportCSV} className="btn btn-secondary btn--sm">
              <Download size={14} /> Export CSV
            </button>
            <Link href="/book-demo" className="btn btn-primary btn--sm">
              Add a booking
            </Link>
          </div>
        </div>

        {/* What to show */}
        <div className={styles.statsBar}>
          {cards.map(([k, label, n]) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={styles.statCard}>
              <span className={styles.statVal}>{n}</span>
              <span className={styles.statLabel}>{label}</span>
            </button>
          ))}
        </div>

        {/* Table Card */}
        <div className={styles.tableCard}>
          <div className={styles.toolbar}>
            <div className={styles.filterTabs}>
              {['ALL', 'NEW', 'CONTACTED', 'SCHEDULED', 'COMPLETED', 'CANCELLED'].map((s) => (
                <button
                  key={s}
                  onClick={() => setFilter(s)}
                  className={`${styles.filterBtn} ${filter === s ? styles.filterBtnActive : ''}`}
                >
                  {s}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Search size={16} color="#64748B" />
              <input
                type="text"
                placeholder="Search name, school or words"
                aria-label="Search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className={styles.searchInput}
              />
            </div>
          </div>

          <div className={styles.tableWrap}>
            {loading ? (
              <div className={styles.emptyState}>Loading…</div>
            ) : failed ? (
              <div className={styles.emptyState} role="alert">
                <h3>The list did not load</h3>
                <p>Nothing is lost. Press Refresh to try again.</p>
              </div>
            ) : filteredBookings.length === 0 ? (
              <div className={styles.emptyState}>
                <h3>{bookings.length ? 'Nothing matches' : 'Nothing here yet'}</h3>
                <p>{bookings.length ? 'Choose Everything and All, or clear the search.' : 'Bookings and messages from the website appear here.'}</p>
              </div>
            ) : (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>From</th>
                    <th>Contact</th>
                    <th>What they sent</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBookings.map((b) => (
                    <tr key={b.id}>
                      <td style={{ whiteSpace: 'nowrap', color: 'var(--muted)', fontSize: '0.85rem' }}>
                        {new Date(b.createdAt).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </td>
                      <td>
                        <strong>{b.schoolName || b.fullName || 'Newsletter reader'}</strong>
                        {b.schoolName && <div className={styles.small}>{[b.fullName, b.city].filter(Boolean).join(', ')}</div>}
                      </td>
                      <td className={styles.contact}>
                        {b.phone && <a href={`tel:${b.phone}`}>{b.phone}</a>}
                        <a href={`mailto:${b.email}`}>{b.email}</a>
                      </td>
                      <td className={styles.what}>
                        <span className={styles.kind}>{KIND_NAME[b.kind]}</span>
                        {b.kind === 'demo' && (
                          <div className={styles.small}>
                            {b.studentCount} students{b.modules?.length ? `, ${b.modules.slice(0, 2).join(', ')}` : ''}
                            {b.modules?.length > 2 && ` and ${b.modules.length - 2} more`}
                          </div>
                        )}
                        {b.kind === 'message' && <div className={styles.preview}>{b.notes}</div>}
                      </td>
                      <td>
                        <select
                          aria-label="Status"
                          value={b.status}
                          onChange={(e) => handleStatusChange(b.id, e.target.value)}
                          className={`${styles.statusSelect} ${styles[`status${b.status}`]}`}
                        >
                          <option value="NEW">NEW</option>
                          <option value="CONTACTED">CONTACTED</option>
                          <option value="SCHEDULED">SCHEDULED</option>
                          <option value="COMPLETED">COMPLETED</option>
                          <option value="CANCELLED">CANCELLED</option>
                        </select>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          <button
                            onClick={() => setSelectedBooking(b)}
                            className="btn btn-secondary btn--sm"
                          >
                            Open
                          </button>
                          <button
                            onClick={() => handleDelete(b.id)}
                            className="btn btn-secondary btn--sm"
                            style={{ color: '#B3261E' }}
                            aria-label={`Delete ${b.schoolName || b.email}`}
                            title="Delete"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {selectedBooking && (
          <div className={styles.overlay} onClick={() => setSelectedBooking(null)}>
            <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="booking-title" onClick={(e) => e.stopPropagation()}>
              <div className={styles.dialogHead}>
                <div>
                  <span className={styles.kind}>{KIND_NAME[selectedBooking.kind]}</span>
                  <h2 id="booking-title">{selectedBooking.schoolName || selectedBooking.fullName || selectedBooking.email}</h2>
                </div>
                <button type="button" autoFocus aria-label="Close" onClick={() => setSelectedBooking(null)} className={styles.close}>
                  <X size={22} />
                </button>
              </div>

              {selectedBooking.notes && <p className={styles.message}>{selectedBooking.notes}</p>}

              <dl className={styles.facts}>
                {details(selectedBooking).map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>

              <div className={styles.dialogActions}>
                <a href={`mailto:${selectedBooking.email}`} className="btn btn-primary">
                  Reply by email
                </a>
                {selectedBooking.phone && (
                  <a href={`tel:${selectedBooking.phone}`} className="btn btn-secondary">
                    Call {selectedBooking.phone}
                  </a>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
