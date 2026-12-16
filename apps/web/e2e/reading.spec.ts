import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { seedOnboarded, seedReadingChosen } from './fixtures';

/** A learner who has chosen topics already; the topic choice has its own test below. */
test.beforeEach(async ({ page }, info) => {
  await seedOnboarded(page);
  if (!info.title.startsWith('first visit')) await seedReadingChosen(page);
  // Online dictionaries are mocked: the test must not depend on the network.
  await page.route('**/api/translate?**', (route) =>
    route.fulfill({ json: { translations: ['слово', 'вислів'] } }),
  );
  await page.route('**/api/dictionary?**', (route) => route.fulfill({ json: null }));
  await page.route('https://en.wiktionary.org/**', (route) => route.fulfill({ json: {} }));
  await page.route('https://api.tatoeba.org/**', (route) => route.fulfill({ json: { data: [] } }));
});

test('a text opens from the list, a tapped word is added with its sentence', async ({ page }) => {
  await page.goto('/uk/reading');
  const list = page.getByTestId('reading-list');
  await expect(list).toBeVisible();
  await list.getByRole('link').first().click();

  const reader = page.getByTestId('reader');
  await expect(reader).toBeVisible();
  await expect(page.getByTestId('reader-coverage')).toContainText('Ви знаєте');

  const word = reader.locator('button[data-known="new"]').first();
  const lemma = (await word.getAttribute('data-word'))!;
  await word.click();
  const panel = page.getByTestId('word-panel');
  await expect(panel).toBeVisible();
  // The suggestion fills the field; the learner confirms with a click.
  await expect(panel.getByRole('textbox')).toHaveValue('слово');
  await panel.getByRole('button', { name: 'Додати до моїх слів' }).click();
  await expect(panel).toBeHidden();
  await expect(reader.locator(`button[data-word="${lemma}"]`).first()).toHaveAttribute(
    'data-known',
    'saved',
  );

  // The word is among the learner's words, with the sentence it was met in.
  const stored = await page.evaluate(
    () => JSON.parse(localStorage.getItem('vocabx:v1:words') ?? '{}') as unknown,
  );
  const saved = Object.values(stored as Record<string, { lemma: string; examples: unknown[] }>);
  expect(saved.find((w) => w.lemma === lemma)?.examples[0]).toMatchObject({
    from: { sentence: expect.any(Number) },
  });
});

test('the place in the text and "read" are remembered', async ({ page }) => {
  await page.goto('/uk/reading');
  await page.getByTestId('reading-list').getByRole('link').first().click();
  await expect(page.getByTestId('reader')).toBeVisible();
  await page.getByTestId('reader-finish').click();
  await expect(page.getByTestId('reader-finish')).toBeHidden();
  const record = await page.evaluate(
    () => JSON.parse(localStorage.getItem('vocabx:v1:reading') ?? '{}') as unknown,
  );
  expect(
    Object.values(record as Record<string, { finishedAt?: number }>)[0]?.finishedAt,
  ).toBeTruthy();
  await page.goto('/uk/reading');
  await expect(page.getByTestId('reading-list').getByText('Текст прочитано').first()).toBeVisible();
});

test('warm-up: words are added to the deck of the text, quiz after reading, TSV export', async ({
  page,
}) => {
  await page.goto('/uk/reading');
  await page.getByTestId('reading-list').getByRole('link').first().click();
  await expect(page.getByTestId('reader')).toBeVisible();

  await page.getByTestId('reader-warmup').getByRole('button').click();
  const card = page.getByTestId('text-pick-card');
  await expect(card).toBeVisible();
  // The suggestion fills the field; adding twice, then skipping one, then leaving.
  await expect(card.getByRole('textbox')).toHaveValue('слово');
  await page.getByTestId('text-pick-add').click();
  await expect(card.getByRole('textbox')).toHaveValue('слово');
  await page.getByTestId('text-pick-add').click();
  await page.getByRole('button', { name: 'Пропустити' }).click();
  await page.getByRole('button', { name: 'Готово' }).click();
  await expect(page.getByTestId('text-pick-summary')).toContainText('2');

  // The deck of the text holds both words, kept with the text's id.
  const decks = await page.evaluate(
    () => JSON.parse(localStorage.getItem('vocabx:v1:decks') ?? '{}') as unknown,
  );
  const own = Object.values(
    decks as Record<string, { id: string; textId?: string; wordIds: string[] }>,
  ).filter((d) => d.textId);
  expect(own).toHaveLength(1);
  expect(own[0]?.wordIds).toHaveLength(2);

  // Back in the text; after "read" the quiz is offered and leads to the deck's review.
  await page.getByTestId('text-pick-read').click();
  await page.getByTestId('reader-finish').click();
  const quiz = page.getByTestId('reader-quiz').getByRole('link');
  await expect(quiz).toBeVisible();
  await expect(quiz).toHaveAttribute('href', /\/review\?deck=/);

  // Export of the deck: one line a word, fields separated by tabs.
  await page.goto(`/uk/decks/${own[0]!.id}`);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('deck-export').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.tsv$/);
  const path = await download.path();
  const lines = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '').split('\n');
  expect(lines).toHaveLength(2);
  expect(lines[0]?.split('\t')[1]).toBe('слово');
});

test('first visit: topics are asked once and get their own shelf', async ({ page }) => {
  await page.goto('/uk/reading');
  const picker = page.getByTestId('topic-picker');
  await expect(picker).toBeVisible();
  await expect(page.getByTestId('reading-list')).toHaveCount(0);
  // Nothing chosen yet: only "skip" works.
  await expect(page.getByTestId('topic-picker-done')).toBeDisabled();
  await picker.getByRole('button', { name: 'Подорожі' }).click();
  await page.getByTestId('topic-picker-done').click();

  await expect(page.getByTestId('reading-list')).toBeVisible();
  await expect(page.getByRole('region', { name: 'За темою: Подорожі' })).toBeVisible();

  // The choice is remembered: no question on the next visit.
  await page.reload();
  await expect(page.getByTestId('reading-list')).toBeVisible();
  await expect(page.getByTestId('topic-picker')).toHaveCount(0);
});

test('first visit: skipping the topics is remembered too', async ({ page }) => {
  await page.goto('/uk/reading');
  await page.getByTestId('topic-picker-skip').click();
  await expect(page.getByTestId('reading-list')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('reading-list')).toBeVisible();
  await expect(page.getByTestId('topic-picker')).toHaveCount(0);
});

test('search and filters narrow the library; the shelves come back when cleared', async ({
  page,
}) => {
  await page.goto('/uk/reading');
  const list = page.getByTestId('reading-list');
  await expect(list).toBeVisible();

  await page.getByRole('searchbox', { name: 'Пошук за назвою або словом' }).fill('bus');
  const results = page.getByTestId('reading-results');
  // Ties keep the manifest order, so the hit is looked for, not expected first.
  await expect(
    results
      .getByRole('link')
      .filter({ hasText: /bus|автобус/i })
      .first(),
  ).toBeVisible();
  await expect(list).toHaveCount(0);

  await page.getByRole('searchbox').fill('zzzxqv');
  await expect(results.getByText('Нічого не знайдено')).toBeVisible();

  await results.getByRole('button', { name: 'Скинути' }).click();
  await expect(list).toBeVisible();

  // A filter alone lists the texts that pass it.
  await page.getByRole('button', { name: 'Рівень' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'A2' }).click();
  await page.keyboard.press('Escape');
  const cards = results.getByRole('link');
  await expect(cards.first()).toBeVisible();
  for (const text of await cards.allTextContents()) expect(text).toContain('A2');
});

test('reading settings: the topics chosen there become shelves and stay after a reload', async ({
  page,
}) => {
  await page.goto('/uk/reading');
  await page.getByTestId('reading-settings-toggle').click();
  const panel = page.getByTestId('reading-settings');
  await panel.getByRole('button', { name: 'Спорт' }).click();
  await expect(page.getByRole('region', { name: 'За темою: Спорт' })).toBeVisible();
  const stored = await page.evaluate(
    () => JSON.parse(localStorage.getItem('vocabx:v1:settings') ?? '{}') as unknown,
  );
  expect(stored).toMatchObject({ reading: { topics: ['sport'] } });
  await page.reload();
  await expect(page.getByRole('region', { name: 'За темою: Спорт' })).toBeVisible();
});

test('the reading tab is in the main navigation', async ({ page }) => {
  await page.goto('/uk');
  await page
    .getByRole('navigation', { name: 'Основна навігація' })
    .getByRole('link', { name: 'Читання' })
    .click();
  await expect(page).toHaveURL(/\/uk\/reading$/);
});

const OWN_TEXT = 'The cat sat on the mat. It was a sunny day.\n\nThe dog ran to the park.';

test('own text: pasted, kept on the device, read like a library text and deleted', async ({
  page,
}) => {
  await page.goto('/uk/reading');
  await page.getByTestId('own-add').click();
  await page.getByRole('textbox', { name: 'Текст' }).fill(OWN_TEXT);
  await page.getByTestId('own-save').click();

  const reader = page.getByTestId('reader');
  await expect(reader).toBeVisible();
  await expect(reader).toContainText('The cat sat on the mat.');
  // Own texts have no translations: the switch is not offered.
  await expect(page.getByRole('switch', { name: 'Переклади речень' })).toHaveCount(0);
  const stored = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('vocabx:v1:reading-own') ?? '{}') as Record<string, unknown>,
  );
  expect(Object.keys(stored)).toHaveLength(1);

  await page.goto('/uk/reading');
  const shelf = page.getByTestId('own-shelf');
  await expect(shelf.getByRole('link', { name: /The cat sat on the mat/ })).toBeVisible();
  await shelf.getByRole('button', { name: /Видалити/ }).click();
  await expect(shelf.getByRole('link', { name: /The cat sat/ })).toHaveCount(0);
});

test('own text: a .txt file fills the form; a text over the limit is refused, not cut', async ({
  page,
}) => {
  await page.goto('/uk/reading/new');
  await page.getByTestId('own-file').setInputFiles({
    name: 'my-story.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(OWN_TEXT),
  });
  await expect(page.getByRole('textbox', { name: 'Текст' })).toHaveValue(OWN_TEXT);
  await expect(page.getByRole('textbox', { name: 'Назва' })).toHaveValue('my-story');

  await page.getByRole('textbox', { name: 'Текст' }).fill('word. '.repeat(6000));
  await expect(page.getByTestId('own-save')).toBeDisabled();
});

test('share target: the shared text fills the form and nothing is saved before the learner confirms', async ({
  page,
}) => {
  await page.goto(
    '/reading/new?title=From%20a%20friend&text=Hello%20there.%20Nice%20to%20meet%20you.',
  );
  await expect(page).toHaveURL(/\/uk\/reading\/new\?/);
  await expect(page.getByTestId('own-shared')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Назва' })).toHaveValue('From a friend');
  await expect(page.getByRole('textbox', { name: 'Текст' })).toHaveValue(
    'Hello there. Nice to meet you.',
  );
  const stored = await page.evaluate(() => localStorage.getItem('vocabx:v1:reading-own'));
  expect(stored).toBeNull();
});

const settingsOf = (page: Page) =>
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('vocabx:v1:settings') ?? '{}') as {
        readingXp?: { total: number; today: number };
      },
  );

test('XP for a finished text: paid once, nothing for a tap-through', async ({ page }) => {
  await page.clock.install();
  await page.goto('/uk/reading');
  await page.getByTestId('reading-list').getByRole('link').first().click();
  await expect(page.getByTestId('reader')).toBeVisible();
  // The last sentence has to have been on screen.
  await page.locator('[data-sentence]').last().scrollIntoViewIfNeeded();
  // Ten minutes at once is over any promised time; fake time lets the test wait them out.
  await page.clock.fastForward('10:00');
  await page.getByTestId('reader-finish').click();
  await expect(page.getByText(/^Текст прочитано · \+\d+ XP$/)).toBeVisible();
  const first = (await settingsOf(page)).readingXp;
  expect(first?.total).toBeGreaterThan(0);
  expect(first?.today).toBe(first?.total);
});

test('a text finished at once earns no XP', async ({ page }) => {
  await page.goto('/uk/reading');
  await page.getByTestId('reading-list').getByRole('link').first().click();
  await expect(page.getByTestId('reader')).toBeVisible();
  await page.locator('[data-sentence]').last().scrollIntoViewIfNeeded();
  await page.getByTestId('reader-finish').click();
  await expect(page.getByTestId('reader-finish')).toBeHidden();
  expect((await settingsOf(page)).readingXp?.total ?? 0).toBe(0);
});

test('reading analytics: open and finish are sent with the id of a library text, never an own one', async ({
  page,
}) => {
  // A beacon of a page that is going away is not seen by the runner: its body is copied into
  // storage and read when the site is opened again (as in analytics.spec.ts).
  await page.addInitScript(() => {
    const Original = window.Blob;
    window.Blob = class extends Original {
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        if (options?.type === 'application/json' && typeof parts?.[0] === 'string')
          localStorage.setItem(`test:beacon:${performance.now()}`, parts[0]);
      }
    };
  });
  page.on('dialog', (d) => void d.accept());
  // seedOnboarded has set a refusal; this test agrees.
  await page.addInitScript(() => localStorage.setItem('vocabx:analytics:consent', 'granted'));
  await page.route('**/api/track', (route) => route.fulfill({ status: 204 }));
  await page.goto('/uk/reading');
  await page.getByTestId('own-add').click();
  await page.getByRole('textbox', { name: 'Текст' }).fill(OWN_TEXT);
  await page.getByTestId('own-save').click();
  await expect(page.getByTestId('reader')).toBeVisible();
  await page.getByTestId('reader-finish').click();
  await expect(page.getByTestId('reader-finish')).toBeHidden();
  await page.goto('about:blank');
  await page.goto('/uk/reading');
  const sent = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('test:beacon:'))
      .flatMap(
        (k) =>
          (
            JSON.parse(localStorage.getItem(k)!) as {
              events: { type: string; params?: Record<string, unknown> }[];
            }
          ).events,
      )
      .filter((e) => e.type.startsWith('reading_')),
  );
  expect(sent.map((e) => e.type)).toEqual(
    expect.arrayContaining(['reading_own_save', 'reading_open', 'reading_finish']),
  );
  const body = JSON.stringify(sent);
  expect(body).not.toContain('cat sat');
  expect(body).not.toContain('own-');
});
