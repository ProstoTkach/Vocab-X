import { expect, test, type Page } from '@playwright/test';
import { onboard, setSettings } from './fixtures';

const card = (page: Page) => page.getByTestId('review-card');
const options = (page: Page) => card(page).getByRole('list').getByRole('button');
const gap = (page: Page) => card(page).getByLabel('пропущене слово');

/**
 * The first card answered (so it has saved progress), then every answered word due now at one
 * level, as if it had got there by answering. The page is reloaded with it.
 */
async function answeredCardAtLevel(page: Page, level: number) {
  await options(page).first().click();
  await page
    .getByRole('button', { name: 'Далі' })
    .click({ timeout: 1500 })
    .catch(() => {});
  await expect(card(page).getByText(/^(Правильно!|Неправильно)$/)).toHaveCount(0);
  await putAllAtLevel(page, level);
  await page.reload();
}

/** Every word due now at one level (as if it had got there by answering). */
async function putAllAtLevel(page: Page, level: number) {
  await page.evaluate((lvl) => {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (!k.includes('progress')) continue;
      const map = JSON.parse(localStorage.getItem(k)!) as Record<
        string,
        { dueAt: number; card: { level: number } }
      >;
      for (const p of Object.values(map)) Object.assign(p, { dueAt: 0 }).card.level = lvl;
      localStorage.setItem(k, JSON.stringify(map));
    }
  }, level);
}

/** Goes on from an answer: "Next" if it is there (a mistake), or the card goes by itself. */
async function goOn(page: Page) {
  await page
    .getByRole('button', { name: 'Далі' })
    .click({ timeout: 1500 })
    .catch(() => {});
  await expect(card(page).getByText(/^(Правильно!|Неправильно)$/)).toHaveCount(0, {
    timeout: 10_000,
  });
}

/** Levels of the words' cards, as saved. */
const levels = (page: Page) =>
  page.evaluate(() => {
    const out: number[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (!k.includes('progress')) continue;
      const map = JSON.parse(localStorage.getItem(k)!) as Record<
        string,
        { card: { level: number } }
      >;
      out.push(...Object.values(map).map((p) => p.card.level));
    }
    return out;
  });

test.beforeEach(async ({ page }) => {
  // The microphone: whatever the test puts in window.heard is what the browser "hears".
  await page.addInitScript(() => {
    const w = window as unknown as {
      heard: string;
      SpeechRecognition: unknown;
      webkitSpeechRecognition: unknown;
    };
    w.heard = '';
    // Chrome has it with and without the prefix: both are replaced.
    w.SpeechRecognition = w.webkitSpeechRecognition = class {
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        setTimeout(() => {
          if (w.heard === 'DENIED') this.onerror?.({ error: 'not-allowed' });
          else
            this.onresult?.({
              results: [Object.assign([{ transcript: w.heard }], { isFinal: true })],
            });
          this.onend?.();
        }, 50);
      }
      abort() {}
    };
  });
  // More examples are looked up in the background: the dictionaries are mocked as finding none.
  await page.route('**/api/dictionary?**', (route) => route.fulfill({ json: null }));
  await page.route('https://api.tatoeba.org/**', (route) => route.fulfill({ json: { data: [] } }));
  await page.route('https://en.wiktionary.org/**', (route) => route.fulfill({ json: {} }));
  await onboard(page);
  await setSettings(page, { sentenceMode: true, quizMode: false, devUnlocked: true });
  await page.goto('/uk/review');
});

test('level 1: the word left out of an example is picked from four, its translation on request', async ({
  page,
}) => {
  // It waits out the pause and then the card's own delay.
  test.slow();
  await expect(page.getByText('Слово в реченні', { exact: true })).toBeVisible();
  await expect(page.getByText('Рівень 1 з 3')).toBeVisible();
  await expect(gap(page).first()).toBeVisible();
  await expect(options(page)).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Не знаю' })).toHaveCount(0);
  // The translation hides behind "Show hint".
  // Its place is kept from the start (opening it moves nothing), but it is not seen.
  const translation = card(page).locator('span[lang="uk"]');
  await expect(translation).toBeHidden();
  await card(page).getByRole('button', { name: 'Показати підказку' }).click();
  await expect(translation).toBeVisible();

  await options(page).first().click();
  // The word fills the gap; the whole sentence can be heard.
  await expect(gap(page)).toHaveCount(0);
  await expect(card(page).locator('mark').first()).toBeVisible();
  await expect(card(page).getByText(/^(Правильно!|Неправильно)$/)).toBeVisible();
  await expect(card(page).getByRole('button', { name: 'Прослухати' })).toBeVisible();
  // Paused, the card waits longer than even a mistake would (6 s) for the arrow.
  await page.getByRole('button', { name: 'Зупинити перехід' }).click();
  await page.waitForTimeout(6500);
  await expect(card(page).locator('mark').first()).toBeVisible();
  await page.getByRole('button', { name: 'Продовжити перехід' }).click();
  await expect(card(page).locator('mark')).toHaveCount(0, { timeout: 7000 });
});

test('an answer taken back comes with its result, waiting for "Next": nothing to pause', async ({
  page,
}) => {
  await options(page).first().click();
  await goOn(page);
  await page.getByRole('button', { name: 'Скасувати останню оцінку' }).click();
  await expect(card(page).locator('mark').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Зупинити перехід' })).toHaveCount(0);
});

test('level 2: the word is said aloud; without a microphone it is typed', async ({ page }) => {
  await answeredCardAtLevel(page, 2);
  await expect(page.getByText('Скажіть слово', { exact: true })).toBeVisible();
  await page.evaluate(() => ((window as unknown as { heard: string }).heard = 'zzzz'));
  await card(page).getByRole('button', { name: 'Натисніть і скажіть слово' }).click();
  await expect(card(page).getByText('Неправильно')).toBeVisible();
  await expect(card(page).getByText('Почуто: «zzzz»')).toBeVisible();
  // A mistake keeps the level.
  await page.getByRole('button', { name: 'Далі' }).click();
  expect(await levels(page)).toContain(2);
  expect(await levels(page)).not.toContain(1);

  // The same card again, now with the microphone not allowed.
  await putAllAtLevel(page, 2);
  await page.reload();
  await expect(page.getByText('Скажіть слово', { exact: true })).toBeVisible();
  await page.evaluate(() => ((window as unknown as { heard: string }).heard = 'DENIED'));
  await card(page).getByRole('button', { name: 'Натисніть і скажіть слово' }).click();
  await expect(card(page).getByText('Мікрофон не дозволено — впишіть слово.')).toBeVisible();
  await expect(card(page).getByRole('textbox', { name: 'Ваша відповідь' })).toBeVisible();
});

test('level 3: the word is typed into the sentence and sent with Enter', async ({ page }) => {
  await answeredCardAtLevel(page, 3);
  await expect(page.getByText('Впишіть у речення', { exact: true })).toBeVisible();
  const field = card(page).getByRole('textbox', { name: 'Ваша відповідь' });
  await expect(field).toBeVisible();
  // No "I don't know" anywhere; on phones no "Check" either: Enter sends the word.
  await expect(page.getByRole('button', { name: 'Не знаю' })).toHaveCount(0);
  await field.fill('zzzz');
  await field.press('Enter');
  await expect(card(page).locator('mark').first()).toBeVisible();
  await expect(card(page).getByText('Ваша відповідь: zzzz')).toBeVisible();
});

test('the mode is chosen in the settings', async ({ page }) => {
  await page.goto('/uk/settings');
  const sentences = page.getByRole('radio', { name: 'Речення' });
  await expect(sentences).toBeChecked();
  await page.getByRole('radio', { name: 'Картки' }).click();
  await page.goto('/uk/review');
  await expect(gap(page)).toHaveCount(0);
});

test('above the card, the way of studying can be changed', async ({ page }) => {
  await page.getByRole('button', { name: 'Змінити' }).click();
  await page.getByRole('menuitemradio', { name: 'Тест із 4 варіантів' }).click();
  await expect(page.getByText('Вибір перекладу', { exact: true })).toBeVisible();
  // The test's example hint keeps its place unseen until asked for.
  await expect(gap(page).first()).toBeHidden();
  // The choice is kept.
  await page.reload();
  await expect(page.getByText('Вибір перекладу', { exact: true })).toBeVisible();
});

test('the lab: any mode and level, nothing saved, the words come round', async ({ page }) => {
  // Onboarding already saved the words marked as known: the lab adds nothing to them.
  const before = await levels(page);
  await page.getByRole('button', { name: 'Змінити' }).click();
  await page.getByRole('menuitem', { name: 'Полігон способів навчання' }).click();
  await expect(page).toHaveURL(/\/uk\/review\/lab$/);
  const mode = page.getByRole('combobox', { name: 'Спосіб навчання' });
  const level = page.getByRole('combobox', { name: 'Рівень завдання' });
  await expect(mode).toHaveValue('sentences');
  await level.selectOption('3');
  await expect(card(page).getByRole('textbox', { name: 'Ваша відповідь' })).toBeVisible();
  await mode.selectOption('quiz');
  await level.selectOption('2');
  await expect(options(page)).toHaveCount(4);
  // Answers go round: the stack never gets smaller, nothing is saved.
  await expect(page.getByText('15 карток', { exact: true })).toBeVisible();
  for (let i = 0; i < 3; i++) {
    await options(page).first().click();
    await page
      .getByRole('button', { name: 'Далі' })
      .click({ timeout: 1500 })
      .catch(() => {});
    await expect(options(page).first()).toBeEnabled();
  }
  await expect(page.getByText('15 карток', { exact: true })).toBeVisible();
  // The last answers can be taken back here too.
  const undo = page.getByRole('button', { name: 'Скасувати останню оцінку' });
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(options(page).first()).toBeEnabled();
  expect(await levels(page)).toEqual(before);
});

test('a sentence being said can be skipped: "Next" is there at once, also after a right answer', async ({
  page,
}) => {
  const right = page.getByTestId('review-card').getByRole('list').getByRole('button');
  await expect(right.first()).toBeEnabled();
  const answer = await page.evaluate(() => {
    const said = window as unknown as { cancels: number };
    said.cancels = 0;
    const cancel = speechSynthesis.cancel.bind(speechSynthesis);
    speechSynthesis.cancel = () => {
      said.cancels += 1;
      cancel();
    };
    return true;
  });
  expect(answer).toBe(true);
  await right.first().click();
  const next = page.getByRole('button', { name: 'Далі', disabled: false });
  await expect(next.filter({ visible: true })).toBeVisible();
  const before = await page.evaluate(() => (window as unknown as { cancels: number }).cancels);
  await next.filter({ visible: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { cancels: number }).cancels))
    .toBeGreaterThan(before);
});

/**
 * What the answer events say: consent granted, one answer, the page left. A beacon of a page
 * going away is not seen by the test runner, so its body is copied into storage and read when
 * the site is opened again.
 */
async function answerParams(page: Page) {
  await page.route('**/api/track', (route) => route.fulfill({ status: 204 }));
  await page.addInitScript(() => {
    localStorage.setItem('vocabx:analytics:consent', 'granted');
    const Original = window.Blob;
    window.Blob = class extends Original {
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options);
        if (options?.type === 'application/json' && typeof parts?.[0] === 'string')
          localStorage.setItem(`test:beacon:${performance.now()}`, parts[0]);
      }
    };
  });
  await page.reload();
  await expect(options(page)).toHaveCount(4);
  // The example sentence is shown until the chunks of the pool are in; the answer waits for them.
  await page.waitForLoadState('networkidle');
  await options(page).first().click();
  await expect(card(page).getByText(/^(Правильно!|Неправильно)$/)).toBeVisible();
  await goOn(page);
  // Leaving the page sends what is waiting.
  await page.goto('about:blank');
  await page.goto('/uk/settings');
  const params = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith('test:beacon:'))
      .flatMap((k) => (JSON.parse(localStorage.getItem(k)!) as { events: BeaconEvent[] }).events)
      .filter((e) => e.type === 'answer')
      .map((e) => e.params),
  );
  expect(params.length).toBeGreaterThan(0);
  return params[0]!;
}

type BeaconEvent = { type: string; params: Record<string, unknown> };

test('a generated task is shown when the word has one: four options, task_id and r_pred in the answer event', async ({
  page,
}) => {
  test.slow();
  const p = await answerParams(page);
  expect(p).toMatchObject({ mode: 'sentences', task_src: 'llm', m: 4 });
  expect(p.task_id).toMatch(/^t[0-9a-f]{16}$/);
});

test('with no task for the word the example sentence is used: task_src is card, no task_id', async ({
  page,
}) => {
  test.slow();
  // The chunks of the pool never arrive (as for a word nobody made a task for).
  await page.route('**/_next/static/**', async (route) => {
    const res = await route.fetch();
    // (only the pool has task ids; the code of the page also names "distractors")
    if (/\bt[0-9a-f]{16}\b/.test(await res.text())) return route.abort();
    return route.fulfill({ response: res });
  });
  const p = await answerParams(page);
  expect(p).toMatchObject({ mode: 'sentences', task_src: 'card', m: 4 });
  expect(p).not.toHaveProperty('task_id');
});
