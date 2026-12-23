export const defaultCategoryColor = "#5F051F";
export const categoryName = value => value.trim().replace(/\s+/gu," ");
export const categoryKey = value => categoryName(value).toLocaleLowerCase("ru");
export const categoryColor = value => typeof value==="string" && /^#[0-9a-f]{6}$/i.test(value.trim())
  ? value.trim().toUpperCase() : null;

export const categoryPalette = {
  "Бордовый":"#5F051F","Вишнёвый":"#A52C45","Красный":"#BD3D32","Терракотовый":"#AA4D28",
  "Янтарный":"#B66A13","Оливковый":"#77711F","Хвойный":"#3E713A","Зелёный":"#25865C",
  "Изумрудный":"#126A58","Бирюзовый":"#168D9A","Морской":"#17657E","Голубой":"#287BAA",
  "Синий":"#3478C5","Кобальтовый":"#3251A5","Индиго":"#5056B3","Сливовый":"#673C75",
  "Фиолетовый":"#8055B5","Лиловый":"#95679F","Малиновый":"#C24479","Розово-коричневый":"#925568",
  "Коричневый":"#95613E","Каштановый":"#654631","Графитовый":"#526174","Серо-зелёный":"#576F69",
};

export function nextCategoryColor(colors) {
  const usage = new Map(Object.values(categoryPalette).map(color=>[color,0]));
  for (const color of colors) if (usage.has(color)) usage.set(color,usage.get(color)+1);
  const minimum = Math.min(...usage.values());
  const choices = [...usage.keys()].filter(color=>usage.get(color)===minimum);
  return choices[Math.floor(Math.random()*choices.length)];
}
