'use client';

import { useRef } from 'react';

/**
 * Подложка модального листа, которая закрывается кликом мимо — и ТОЛЬКО им.
 *
 * Прежде здесь висел `onClick={onClose}` на подложке и `stopPropagation` на самом листе. Выглядело
 * правильно и работало неправильно: `click` браузер шлёт не туда, где отпустили кнопку, а на ОБЩЕГО
 * ПРЕДКА точек нажатия и отпускания. Человек зажимает кнопку внутри поля ввода, тянет выделение за
 * край листа и отпускает на подложке — общий предок оказывается подложкой, событие через лист не
 * проходит вовсе, глушить там нечего, и лист закрывается вместе со всем набранным. Именно так студия
 * теряла заполненную наполовину запись, просто поправляя опечатку.
 *
 * Поэтому закрываем, только если ОБА конца жеста легли на подложку. Проверка `target === currentTarget`
 * заодно делает `stopPropagation` на листе ненужным: клик внутри листа целится в его потроха, а не в
 * подложку, и до `onClose` не доходит.
 */
export function SheetBackdrop({
  onClose,
  label,
  className,
  children,
}: {
  onClose: () => void;
  /** Имя диалога для читалок и для тестов (`getByRole('dialog', { name })`). */
  label?: string;
  /** Модификатор подложки — например `has-side`, когда рядом с листом открыта боковая панель. */
  className?: string;
  children: React.ReactNode;
}) {
  const openedOnBackdrop = useRef(false);
  const releasedOnBackdrop = useRef(false);
  return (
    <div
      className={className ? `sheet-backdrop ${className}` : 'sheet-backdrop'}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onPointerDown={(e) => {
        openedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onPointerUp={(e) => {
        releasedOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={() => {
        if (openedOnBackdrop.current && releasedOnBackdrop.current) onClose();
      }}
    >
      {children}
    </div>
  );
}
