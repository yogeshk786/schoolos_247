'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

/**
 * What can wait until the first screen is up: drawing the rest of the page (see data-ready in home.module.css) and
 * fetching the pictures further down, so both are there before a visitor scrolls to them.
 * The pictures are left alone when the phone is saving data; they then load as they come near.
 */
export default function AfterLoad() {
  const path = usePathname();
  useEffect(() => {
    const phone = navigator as Navigator & { connection?: { saveData?: boolean } };
    let timer = 0;
    const rest = () => {
      timer = window.setTimeout(() => {
        document.documentElement.dataset.ready = 'yes';
        if (phone.connection?.saveData) return;
        document.querySelectorAll<HTMLImageElement>('main img[loading="lazy"]').forEach((img) => { img.loading = 'eager'; });
      }, 200);
    };
    if (document.readyState === 'complete') rest();
    else window.addEventListener('load', rest, { once: true });
    return () => { window.clearTimeout(timer); window.removeEventListener('load', rest); };
  }, [path]);
  return null;
}
