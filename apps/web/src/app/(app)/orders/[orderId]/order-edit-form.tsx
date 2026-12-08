'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { callAction } from '@/lib/call-action';
import { updateOrder } from './actions';

export function OrderEditForm({ orderId, children }: { orderId: string; children: ReactNode }) {
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  return (
    <form onSubmit={(event) => {
      event.preventDefault();
      if (pending) return;
      const fields = new FormData(event.currentTarget);
      setError('');
      start(async () => {
        const result = await callAction(() => updateOrder(orderId, fields));
        if (result) setError(result.error);
      });
    }}>
      {children}
      {error && <p className="banner err" role="alert">{error}</p>}
      <div className="row" style={{ marginTop: '.9rem' }}>
        <button className="btn primary fixed" type="submit" disabled={pending}>{pending ? 'Сохраняем…' : 'Сохранить'}</button>
      </div>
    </form>
  );
}
