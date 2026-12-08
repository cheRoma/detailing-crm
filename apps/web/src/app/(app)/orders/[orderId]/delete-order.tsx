'use client';

import { useState } from 'react';
import { deleteOrder } from './actions';


export function DeleteOrder({ orderId }: { orderId: string }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="btn danger" onClick={() => setAsking(true)}>
        Удалить заказ
      </button>
    );
  }
  return (
    <form action={deleteOrder.bind(null, orderId)}>
      <p style={{ margin: '0 0 .5rem' }}>Удалить заказ со всеми строками? Записи останутся в календаре.</p>
      <div className="segment">
        <button type="submit" className="btn danger">
          Да, удалить
        </button>
        <button type="button" className="btn" onClick={() => setAsking(false)}>
          Отмена
        </button>
      </div>
    </form>
  );
}
