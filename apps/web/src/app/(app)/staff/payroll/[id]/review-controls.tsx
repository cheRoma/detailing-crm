'use client';

import { useFormStatus } from 'react-dom';
import styles from '../statement.module.css';

export function ReviewControls({ children }: { children: React.ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <fieldset className={styles.controls} disabled={pending} aria-label="Решение">
      {children}
      {pending && <small className="faint" role="status">Сохраняем решение…</small>}
    </fieldset>
  );
}
