import { encodeAction } from './dialog-state';
import { replyMarkup } from './dialog-render';

describe('Reply → reply_markup', () => {
  it('рисует инлайн-клавиатуру построчно, callback_data = data кнопки', () => {
    const markup = replyMarkup({
      text: 'Выберите время:',
      buttons: [
        [
          { text: '10:00', data: encodeAction('slot', '2027-03-15T07:00:00.000Z') },
          { text: '11:00', data: encodeAction('slot', '2027-03-15T08:00:00.000Z') },
        ],
        [{ text: 'Отменить', data: encodeAction('cancel') }],
      ],
    });
    expect(markup).toEqual({
      inline_keyboard: [
        [
          { text: '10:00', callback_data: 'slot:2027-03-15T07:00:00.000Z' },
          { text: '11:00', callback_data: 'slot:2027-03-15T08:00:00.000Z' },
        ],
        [{ text: 'Отменить', callback_data: 'cancel' }],
      ],
    });
  });

  it('на requestContact поднимает reply-кнопку «Поделиться контактом» — инлайн номер не отдаёт', () => {
    const markup = replyMarkup({ text: 'Поделитесь номером', requestContact: true });
    expect(markup).toEqual({
      keyboard: [[{ text: 'Поделиться контактом', request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    });
  });

  it('requestContact сильнее buttons — Reply не несёт обе, и телефон отдаёт только reply-клавиатура', () => {
    const markup = replyMarkup({
      text: 'Поделитесь номером',
      requestContact: true,
      buttons: [[{ text: 'Не сюда', data: encodeAction('cancel') }]],
    });
    expect(markup).toHaveProperty('keyboard');
    expect(markup).not.toHaveProperty('inline_keyboard');
  });

  it('без кнопок снимает клавиатуру — иначе под завершённым диалогом висит живая «поделиться телефоном»', () => {
    expect(replyMarkup({ text: 'Заявка отправлена.' })).toEqual({ remove_keyboard: true });
    // Пустой массив рядов — это тоже «кнопок нет»: пустой inline_keyboard Telegram отвергает.
    expect(replyMarkup({ text: 'Заявка отправлена.', buttons: [] })).toEqual({ remove_keyboard: true });
  });
});
