import type { ServiceRef } from './references';

/** Куда попадает услуга, которой не назначили категорию. */
export const UNCATEGORISED = 'Прочее';

/**
 * Фильтрует услуги по подстроке имени и раскладывает по категориям. Общий закон для двух экранов —
 * формы заказа и листа брони. Копия этого кода в компоненте означала бы, что однажды категории на
 * одном экране начнут отличаться от категорий на другом.
 *
 * Категории идут в порядке первого появления: API уже отдаёт услуги отсортированными по имени, так
 * что порядок групп стабилен и не требует отдельной сортировки.
 */
export function groupServices(services: ServiceRef[], query: string): Array<[string, ServiceRef[]]> {
  const q = query.trim().toLowerCase();
  const hits = q ? services.filter((s) => s.name.toLowerCase().includes(q)) : services;
  const byCat = new Map<string, ServiceRef[]>();
  for (const s of hits) {
    const key = s.category ?? UNCATEGORISED;
    const arr = byCat.get(key);
    if (arr) arr.push(s);
    else byCat.set(key, [s]);
  }
  return [...byCat.entries()];
}

/**
 * Рисовать ли заголовки групп. Единственная группа «Прочее» — это студия, которая категориями не
 * пользуется; заголовок над всем списком ей ничего не сообщает. Пустой список групп заголовков не
 * требует тоже — без этой ветки функция отвечает «да» на вопрос о списке, которого нет, и первый
 * же вызывающий без внешней проверки на пустоту получит заголовок над пустотой.
 */
export function needsHeaders(groups: Array<[string, ServiceRef[]]>): boolean {
  return groups.length > 1 || (groups.length === 1 && groups[0][0] !== UNCATEGORISED);
}
