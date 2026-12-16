// The showcase: one screenshot of every page and main state, to show what the app does.
// Run with `pnpm showcase`; the PNGs and their list land in /showcase (not committed).
// Phone only, plus a single desktop frame of Home. A new page gets a line in SHOTS and a step.
import { expect, test, type Page } from '@playwright/test';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { demoStanding } from '../src/lib/league-demo';
import {
  answerLevelTest,
  onboard,
  openSettingsSection,
  pinAnalytics,
  seedOnboarded,
  setSettings,
  setStudySettings,
} from './fixtures';

const OUT = fileURLToPath(new URL('../../../showcase/', import.meta.url));
/** Frames taken for the thesis with a learner who has a history: they show these screens better. */
const THESIS = fileURLToPath(new URL('../../../thesis-appendix/screens/', import.meta.url));

function fromThesis(file: 'v4b' | 'v6a' | 'v6b', name: Shot) {
  mkdirSync(OUT, { recursive: true });
  copyFileSync(`${THESIS}${file}.png`, `${OUT}${name}.png`);
}

/** File name → caption, by section, in the order of the list. */
const SHOTS = {
  'Первый запуск': {
    '01-onboarding-welcome': 'Приветствие',
    '02-onboarding-languages': 'Выбор языков',
    '03-onboarding-pace': 'Темп занятий и тема оформления',
    '04-onboarding-start': 'С чего начать: тест уровня',
    '05-onboarding-test': 'Тест уровня: вопрос',
    '06-onboarding-result': 'Результат теста',
  },
  'Главный экран': {
    '07-home-light': 'Главная, светлая тема',
    '08-home-dark': 'Главная, тёмная тема',
    '09-home-desktop': 'Главная, компьютерная версия',
  },
  Повторение: {
    '10-review-card-front': 'Карточка: слово',
    '11-review-card-back': 'Карточка: перевод и оценка',
    '12-review-quiz': 'Выбор перевода из четырёх вариантов',
    '13-review-sentence-choice': 'Слово в предложении: выбор',
    '14-review-sentence-speak': 'Слово в предложении: произнести',
    '15-review-sentence-type': 'Слово в предложении: вписать',
  },
  'Слова и колоды': {
    '16-words': 'Мои слова',
    '17-word-details': 'Подробности о слове',
    '18-word-add': 'Добавление своего слова',
    '19-decks-mine': 'Мои колоды',
    '20-deck': 'Страница колоды',
    '21-library': 'Библиотека колод',
    '22-library-deck': 'Колода из библиотеки',
    '23-word-picker': 'Отбор слов из колоды',
    '24-import': 'Импорт списка слов',
  },
  Чтение: {
    '25-reading-topics': 'Выбор тем для чтения',
    '26-reading-list': 'Список текстов',
    '27-reading-reader': 'Чтение: подсветка новых слов',
    '28-reading-warmup': 'Разминка: новые слова из текста',
    '29-reading-own-text': 'Добавление своего текста',
  },
  'Лига, профиль, настройки': {
    '30-league-intro': 'Лига: до вступления',
    '31-league': 'Лига: таблица недели (демонстрационные участники)',
    '32-profile': 'Профиль',
    '33-settings': 'Настройки',
    '34-settings-open': 'Настройки с открытыми разделами',
  },
  Информация: {
    '35-privacy': 'Политика конфиденциальности',
    '36-terms': 'Условия использования',
    '37-credits': 'Источники и благодарности',
  },
};
type Shot = { [S in keyof typeof SHOTS]: keyof (typeof SHOTS)[S] }[keyof typeof SHOTS];

/**
 * Phone frames are all one size: what the learner sees on the screen. `tall` (the desktop frame):
 * the window grows to the whole page.
 */
async function shot(page: Page, name: Shot, o: { tall?: boolean; keepScroll?: boolean } = {}) {
  mkdirSync(OUT, { recursive: true });
  // Fonts, pictures and entrance animations settle.
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(700);
  if (!o.keepScroll) await page.evaluate(() => window.scrollTo(0, 0));
  const size = page.viewportSize()!;
  if (o.tall) {
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width: size.width, height: Math.max(height, size.height) });
    await page.waitForTimeout(500);
  }
  await page.screenshot({ path: `${OUT}${name}.png`, animations: 'disabled' });
  if (o.tall) await page.setViewportSize(size);
}

const heading = (page: Page) => expect(page.getByRole('heading', { level: 1 })).toBeVisible();

async function open(page: Page, path: string) {
  await page.goto(`/uk${path}`);
  await heading(page);
}

/** A learner after onboarding, with the review set as a new learner has it. */
async function start(page: Page, themeId = 'light') {
  await onboard(page);
  await setStudySettings(page, { gradeButtonsOnPhone: false, twoGrades: true });
  await setSettings(page, { themeId });
  await page.reload();
}

async function mockLookups(page: Page) {
  await page.route('**/api/dictionary?**', (route) => route.fulfill({ json: null }));
  await page.route('https://api.tatoeba.org/**', (route) => route.fulfill({ json: { data: [] } }));
  await page.route('https://en.wiktionary.org/**', (route) => route.fulfill({ json: {} }));
}

test.use({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});

test('onboarding', async ({ page }) => {
  await pinAnalytics(page);
  await open(page, '/onboarding');
  await shot(page, '01-onboarding-welcome');
  const next = page.getByRole('button', { name: 'Далі' });
  await expect(async () => {
    await next.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Мови' })).toBeVisible({
      timeout: 1000,
    });
  }).toPass();
  await shot(page, '02-onboarding-languages');
  await next.click();
  await page.getByRole('radio', { name: /Звичайний/ }).click();
  await shot(page, '03-onboarding-pace');
  await next.click();
  await expect(page.getByRole('button', { name: 'Пройти тест' })).toBeVisible();
  await shot(page, '04-onboarding-start');
  await page.getByRole('button', { name: 'Пройти тест' }).click();
  await expect(page.getByTestId('level-card')).toBeVisible();
  await shot(page, '05-onboarding-test');
  await answerLevelTest(page, [...Array<boolean>(9).fill(true), false, false]);
  await expect(page.getByRole('button', { name: 'Почати навчання' })).toBeVisible();
  await shot(page, '06-onboarding-result');
});

for (const [theme, name] of [
  ['light', '07-home-light'],
  ['dark', '08-home-dark'],
] as const) {
  test(`home ${theme}`, async ({ page }) => {
    await start(page, theme);
    await open(page, '');
    await shot(page, name);
  });
}

test.describe('desktop', () => {
  test.use({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  });
  test('home desktop', async ({ page }) => {
    await start(page);
    await open(page, '');
    await shot(page, '09-home-desktop', { tall: true });
  });
});

test('review: cards', async ({ page }) => {
  await start(page);
  await page.goto('/uk/review');
  const card = page.getByTestId('review-card');
  await expect(card).toBeVisible();
  await shot(page, '10-review-card-front');
  await card.click();
  await expect(card).toHaveAttribute('data-side', 'back');
  await shot(page, '11-review-card-back');
});

test('review: four choices', async ({ page }) => {
  await start(page);
  await setSettings(page, { quizMode: true });
  await page.goto('/uk/review');
  await expect(page.getByTestId('review-card').getByRole('list').getByRole('button')).toHaveCount(
    4,
  );
  await shot(page, '12-review-quiz');
});

test('review: sentences', async ({ page }) => {
  await mockLookups(page);
  await start(page);
  await setSettings(page, { sentenceMode: true, quizMode: false });
  await page.goto('/uk/review');
  const card = page.getByTestId('review-card');
  const options = card.getByRole('list').getByRole('button');
  await expect(options).toHaveCount(4);
  await shot(page, '13-review-sentence-choice');
  // One answer saves progress; then every answered word is due now at the wanted level.
  await options.first().click();
  await page
    .getByRole('button', { name: 'Далі' })
    .click({ timeout: 1500 })
    .catch(() => {});
  await expect(card.getByText(/^(Правильно!|Неправильно)$/)).toHaveCount(0, { timeout: 10_000 });
  for (const [level, title, name] of [
    [2, 'Скажіть слово', '14-review-sentence-speak'],
    [3, 'Впишіть у речення', '15-review-sentence-type'],
  ] as const) {
    await page.evaluate((lvl) => {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)!;
        if (!key.includes('progress')) continue;
        const map = JSON.parse(localStorage.getItem(key)!) as Record<
          string,
          { dueAt: number; card: { level: number } }
        >;
        for (const p of Object.values(map)) Object.assign(p, { dueAt: 0 }).card.level = lvl;
        localStorage.setItem(key, JSON.stringify(map));
      }
    }, level);
    await page.reload();
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await shot(page, name);
  }
});

test('words and decks', async ({ page }) => {
  test.setTimeout(120_000);
  await mockLookups(page);
  await page.route('**/api/translate?**', (route) =>
    route.fulfill({
      json: {
        translations:
          new URL(route.request().url()).searchParams.get('from') === 'uk'
            ? ['revenue', 'income', 'earnings', 'profit']
            : ['дохід'],
      },
    }),
  );
  await start(page);
  await open(page, '/decks');
  await shot(page, '16-words');
  fromThesis('v4b', '17-word-details');

  await open(page, '/decks');
  await page.getByRole('button', { name: /^Додати нове слово/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/Переклади/).fill('дохід');
  await dialog.getByRole('button', { name: 'Знайти' }).click();
  await expect(dialog.getByRole('radio', { name: 'revenue' })).toBeChecked();
  await shot(page, '18-word-add');

  await open(page, '/decks/mine');
  await expect(page.getByRole('heading', { name: 'Уся колода' })).toBeVisible();
  await shot(page, '19-decks-mine');
  await page.getByRole('link', { name: 'Англійська B1: основне' }).click();
  await expect(page.getByRole('heading', { name: 'Слова' })).toBeVisible();
  await shot(page, '20-deck');

  await open(page, '/decks/library');
  await shot(page, '21-library');
  await page.locator('a[href$="builtin%3Aen-b2-advanced"]').click();
  await expect(page.getByRole('button', { name: 'Обрати слова' })).toBeVisible();
  await shot(page, '22-library-deck');
  await page.getByRole('button', { name: 'Обрати слова' }).click();
  await expect(page.getByTestId('picker-card')).toBeVisible();
  await shot(page, '23-word-picker');

  await open(page, '/decks/import');
  await shot(page, '24-import');
});

test('reading', async ({ page }) => {
  await seedOnboarded(page);
  await page.goto('/uk/reading');
  const picker = page.getByTestId('topic-picker');
  await expect(picker).toBeVisible();
  await shot(page, '25-reading-topics');
  await picker.getByRole('button', { name: 'Подорожі' }).click();
  await page.getByTestId('topic-picker-done').click();
  const list = page.getByTestId('reading-list');
  await expect(list).toBeVisible();
  fromThesis('v6a', '26-reading-list');
  await list.getByRole('link').first().click();
  const reader = page.getByTestId('reader');
  await expect(reader).toBeVisible();
  fromThesis('v6b', '27-reading-reader');
  await page.getByTestId('reader-warmup').getByRole('button').click();
  await expect(page.getByTestId('text-pick-card').getByRole('textbox')).toHaveValue(/.+/);
  await shot(page, '28-reading-warmup');
  await open(page, '/reading/new');
  await shot(page, '29-reading-own-text');
});

test('league', async ({ page }) => {
  await start(page);
  await open(page, '/league');
  const join = page.getByRole('button', { name: 'Спробувати себе в гонитві за кубком' });
  await expect(join).toBeVisible();
  await shot(page, '30-league-intro');

  // The test server has no accounts or database: the group is the developer panel's demo one
  // (different characters, clothes and frames), with plain names in place of its edge cases.
  // Only for the picture: the table says how long is left of the week.
  // eslint-disable-next-line no-restricted-syntax
  const now = Date.now();
  const standing = demoStanding(
    {
      name: 'Софія',
      look: { avatar: 'wolf', worn: ['tshirt_green', 'jeans_black', 'boots_red'], accessories: [] },
      frame: { bg: 'violet', ring: 'gold', mood: 'joy' },
    },
    now,
  );
  const members = standing.members.map((m) => ({
    ...m,
    name: m.name === '' ? 'Юлія' : m.name.startsWith('Дуже довге') ? 'Максим' : m.name,
  }));
  await page.route('**/api/auth/session', (route) =>
    route.fulfill({ json: { user: { email: 'olena@example.com', id: 'u1' } } }),
  );
  const changes = { words: [], decks: [], cards: [], events: [] };
  await page.route('**/api/sync', (route) =>
    route.fulfill({
      json: { applied: true, cursor: 1, more: false, changes: { ...changes, deleted: changes } },
    }),
  );
  await page.route('**/api/league', (route) =>
    route.fulfill({ json: { joined: true, standing: { ...standing, members } } }),
  );
  // The learner's own row takes the name from the profile.
  await page.evaluate(() => {
    const key = 'vocabx:v1:profile';
    const profile = JSON.parse(localStorage.getItem(key)!) as object;
    localStorage.setItem(key, JSON.stringify({ ...profile, displayName: 'Софія' }));
  });
  await page.reload();
  await join.click();
  await expect(page.getByRole('heading', { name: 'Ліга: Срібна' })).toBeVisible();
  await expect(page.locator('svg.lucide-loader-circle').first()).toBeHidden({ timeout: 15_000 });
  await shot(page, '31-league');
});

test('profile and settings', async ({ page }) => {
  await start(page);
  await open(page, '/profile');
  await shot(page, '32-profile');
  await open(page, '/settings');
  await shot(page, '33-settings');
  for (const title of ['Параметри навчання', 'Картка і жести', 'Вигляд'])
    await openSettingsSection(page, title);
  await expect(page.getByRole('slider')).toBeVisible();
  await page
    .getByRole('button', { name: /^Параметри навчання/ })
    .evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.evaluate(() => window.scrollBy(0, -80));
  await shot(page, '34-settings-open', { keepScroll: true });
});

test('legal pages', async ({ page }) => {
  await seedOnboarded(page);
  for (const [path, name] of [
    ['/privacy', '35-privacy'],
    ['/terms', '36-terms'],
    ['/credits', '37-credits'],
  ] as const) {
    await open(page, path);
    // The whole policy is far too long for one picture: its first screen is enough.
    await shot(page, name);
  }
});

// Last (the project runs one test at a time): the list, and no leftovers of removed shots.
test('list', () => {
  const files = Object.values(SHOTS).flatMap((section) => Object.keys(section));
  const missing = files.filter((name) => !existsSync(`${OUT}${name}.png`));
  expect(missing).toEqual([]);
  for (const file of readdirSync(OUT))
    if (file.endsWith('.png') && !files.includes(file.slice(0, -4))) rmSync(`${OUT}${file}`);
  let number = 0;
  const lines = Object.entries(SHOTS).flatMap(([title, section]) => [
    `\n## ${title}\n`,
    ...Object.entries(section).map(([name, caption]) => `${++number}. [${caption}](${name}.png)`),
  ]);
  writeFileSync(
    `${OUT}README.md`,
    `# VocabX: все экраны\n\nТелефон 390×844; один кадр компьютерной версии (1280×800).\n${lines.join('\n')}\n`,
  );
});
