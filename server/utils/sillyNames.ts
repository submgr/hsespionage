const RUSSIAN = [
  'Пельмень', 'Барсук', 'Пончик', 'Шпрот', 'Бублик', 'Сырок', 'Утюг',
  'Кактус', 'Блинчик', 'Компот', 'Тапок', 'Вафля', 'Пряник', 'Сухарик', 'Котик',
  'Ёжик', 'Батон', 'Селёдка', 'Пирожок', 'Ватрушка', 'Зефир', 'Крендель', 'Супчик',
  'Вареник', 'Чебурек', 'Сырник', 'Пломбир', 'Редиска', 'Тыковка', 'Котлета',
  'Сосиска', 'Гренка', 'Омлет', 'Носок', 'Ластик', 'Бутер', 'Оладушек', 'Пюрешка',
  'Изюм', 'Халва', 'Баранка', 'Колобок', 'Грибок',
]

const ENGLISH = [
  'Pickle', 'Noodle', 'Waffle', 'Muffin', 'Biscuit', 'Potato', 'Nugget', 'Bagel',
  'Taco', 'Pretzel', 'Gremlin', 'Wombat', 'Penguin', 'Cactus', 'Donut', 'Cookie',
  'Brownie', 'Pancake', 'Dumpling', 'Sprout', 'Mochi', 'Goblin', 'Pirate', 'Banana',
  'Pumpkin', 'Nacho', 'Toast', 'Pudding', 'Hamster', 'Walrus', 'Otter', 'Llama',
  'Corgi', 'Crumpet', 'Jelly', 'Cupcake', 'Mango', 'Kiwi', 'Nibbles', 'Burrito',
  'Radish', 'Turnip', 'Tofu', 'Scone', 'Boba',
]

function poolFor(name: string): string[] {
  const russian = (name.match(/[а-яё]/gi) || []).length
  const english = (name.match(/[a-z]/gi) || []).length
  return russian > english ? RUSSIAN : ENGLISH
}

function toRoman(value: number): string {
  const pairs: [number, string][] = [
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ]
  let rest = value
  let out = ''
  for (const [amount, glyph] of pairs) {
    while (rest >= amount) {
      out += glyph
      rest -= amount
    }
  }
  return out
}

function pickFrom(options: string[]): string {
  return options[Math.floor(Math.random() * options.length)]
}

export function pickSillyName(current: string, taken: string[]): string {
  const pool = poolFor(current)
  const used = new Set(taken.map((name) => name.trim().toLowerCase()))
  const currentKey = current.trim().toLowerCase()
  const plain = pool.filter((name) => !used.has(name.toLowerCase()))
  if (plain.length) return pickFrom(plain)

  for (let n = 2; n <= 39; n++) {
    const prefix = toRoman(n)
    const numbered = pool
      .map((word) => `${prefix} ${word}`)
      .filter((name) => !used.has(name.toLowerCase()) && name.toLowerCase() !== currentKey)
    if (numbered.length) return pickFrom(numbered)
  }

  return `II ${pool[0]}`
}
