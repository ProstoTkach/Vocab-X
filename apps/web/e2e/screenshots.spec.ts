// Visual review: /dev/ui and key routes in every control viewport and theme.
// Output goes to apps/web/screenshots (not committed).
import { expect, test } from '@playwright/test';
import { onboard, openSettingsSection, seedOnboarded, seedStartedWords } from './fixtures';

const VIEWPORTS = [
  { name: '360x740', width: 360, height: 740 },
  { name: '390x844', width: 390, height: 844 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '1280x800', width: 1280, height: 800 },
  { name: '1920x1080', width: 1920, height: 1080 },
];
const THEMES = ['light', 'dark', 'ocean', 'sunset', 'system'];
const ROUTES = ['', '/settings'];

for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('dev/ui', async ({ page }) => {
      await page.goto('/uk/dev/ui');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.screenshot({ path: `screenshots/devui-${vp.name}.png`, fullPage: true });
    });

    test('review', async ({ page }) => {
      await onboard(page);
      await page.goto('/uk/review');
      const card = page.getByTestId('review-card');
      await expect(card).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `screenshots/review-front-${vp.name}.png` });
      await card.click();
      await expect(card).toHaveAttribute('data-side', 'back');
      await page.waitForTimeout(400);
      await page.screenshot({ path: `screenshots/review-back-${vp.name}.png` });
    });

    test('reading', async ({ page }) => {
      await seedOnboarded(page);
      // The first visit: the topic choice, then the shelves with a topic of their own.
      await page.goto('/uk/reading');
      await expect(page.getByTestId('topic-picker')).toBeVisible();
      await page.screenshot({ path: `screenshots/reading-topics-${vp.name}.png` });
      await page.getByTestId('topic-picker').getByRole('button', { name: 'Подорожі' }).click();
      await page.getByTestId('topic-picker-done').click();
      const list = page.getByTestId('reading-list');
      await expect(list).toBeVisible();
      await page.screenshot({ path: `screenshots/reading-list-${vp.name}.png` });
      await list.getByRole('link').first().click();
      await expect(page.getByTestId('reader')).toBeVisible();
      await page.getByRole('switch', { name: 'Переклад речень' }).click();
      await page.getByTestId('reader').locator('button[data-known="new"]').first().click();
      await expect(page.getByTestId('word-panel')).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `screenshots/reading-reader-${vp.name}.png` });
      // The warm-up: the new words of the text one by one.
      await page.keyboard.press('Escape');
      await page.getByTestId('reader-warmup').getByRole('button').click();
      await expect(page.getByTestId('text-pick-card').getByRole('textbox')).toHaveValue(/.+/);
      await page.screenshot({ path: `screenshots/reading-pick-${vp.name}.png` });
    });

    test('decks', async ({ page }) => {
      test.setTimeout(90_000);
      await onboard(page);
      await page.goto('/uk/review');
      await page.keyboard.press('3');
      await page.goto('/uk/decks');
      await page.getByRole('searchbox', { name: 'Пошук слів' }).fill('achieve');
      await page.getByRole('button', { name: 'Подробиці про «achieve»' }).click();
      await expect(page.getByText('До наступного повторення')).toBeVisible();
      await page.screenshot({ path: `screenshots/words-${vp.name}.png` });
      await page.goto('/uk/decks/library');
      await expect(page.getByRole('heading', { name: 'Бібліотека колод' })).toBeVisible();
      await page.screenshot({ path: `screenshots/library-${vp.name}.png` });
      await page.locator('a[href$="builtin%3Aen-b2-advanced"]').click();
      await page.getByRole('button', { name: 'Обрати слова' }).click();
      await expect(page.getByTestId('picker-card')).toBeVisible();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `screenshots/picker-${vp.name}.png` });
      await page.goto('/uk/decks/mine');
      await expect(page.getByRole('heading', { name: 'Уся колода' })).toBeVisible();
      await page.screenshot({ path: `screenshots/decks-${vp.name}.png`, fullPage: true });
      await page.getByRole('link', { name: 'Англійська B1: основне' }).click();
      await expect(page.getByRole('heading', { name: 'Слова' })).toBeVisible();
      await page.screenshot({ path: `screenshots/deck-${vp.name}.png` });
      await page.goto('/uk/settings');
      // The default view has the sections closed (the '/settings' frame); this one has them open.
      for (const title of ['Параметри навчання', 'Картка і жести', 'Вигляд'])
        await openSettingsSection(page, title);
      await expect(page.getByRole('slider')).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `screenshots/settings-study-${vp.name}.png`, fullPage: true });
    });

    test('word form past the free suggestions', async ({ page }) => {
      // One phone and one desktop are enough for this one notice.
      test.skip(vp.name !== '390x844' && vp.name !== '1280x800');
      await page.route('**/api/translate?**', (route) =>
        route.fulfill({
          status: 429,
          headers: { 'Retry-After': '3600' },
          json: { translations: [], limited: 'anonymous' },
        }),
      );
      await page.route('**/api/dictionary?**', (route) => route.fulfill({ json: null }));
      await page.route('https://api.tatoeba.org/**', (route) =>
        route.fulfill({ json: { data: [] } }),
      );
      await onboard(page);
      await page.goto('/uk/decks');
      await page.getByRole('button', { name: /^Додати нове слово/ }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Слово або вираз').fill('revenue');
      await dialog.getByRole('button', { name: 'Знайти' }).click();
      await expect(dialog.getByRole('button', { name: 'Увійти', exact: true })).toBeVisible();
      await page.screenshot({ path: `screenshots/word-limit-${vp.name}.png` });
    });

    test('word form with suggestions switched off', async ({ page }) => {
      test.skip(vp.name !== '390x844' && vp.name !== '1280x800');
      await page.route('**/api/translate?**', (route) =>
        route.fulfill({ status: 503, json: { translations: [], unavailable: true } }),
      );
      await page.route('**/api/dictionary?**', (route) => route.fulfill({ json: null }));
      await page.route('https://api.tatoeba.org/**', (route) =>
        route.fulfill({ json: { data: [] } }),
      );
      await onboard(page);
      await page.goto('/uk/decks');
      await page.getByRole('button', { name: /^Додати нове слово/ }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Слово або вираз').fill('revenue');
      await dialog.getByRole('button', { name: 'Знайти' }).click();
      await expect(dialog.getByText(/ненадовго на паузі/)).toBeVisible();
      await page.screenshot({ path: `screenshots/word-paused-${vp.name}.png` });
    });

    test('word form: English words for a translation', async ({ page }) => {
      test.skip(vp.name !== '390x844' && vp.name !== '1280x800');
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
      await page.route('**/api/dictionary?**', (route) => route.fulfill({ json: null }));
      await page.route('https://api.tatoeba.org/**', (route) =>
        route.fulfill({ json: { data: [] } }),
      );
      await onboard(page);
      await page.goto('/uk/decks');
      await page.getByRole('button', { name: /^Додати нове слово/ }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel(/Переклади/).fill('дохід');
      await dialog.getByRole('button', { name: 'Знайти' }).click();
      await expect(dialog.getByRole('radio', { name: 'revenue' })).toBeChecked();
      await page.screenshot({ path: `screenshots/word-choices-${vp.name}.png` });
    });

    test('onboarding', async ({ page }) => {
      await page.goto('/uk/onboarding');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.screenshot({ path: `screenshots/onboarding-${vp.name}.png`, fullPage: true });
    });

    // Step 1.5: the trust screens (consent window, policy, "My data"), light and dark.
    test('data trust', async ({ page }) => {
      test.skip(vp.name !== '390x844' && vp.name !== '1280x800');
      for (const theme of ['light', 'dark']) {
        await seedOnboarded(page);
        await page.addInitScript((themeId) => {
          const settings = JSON.parse(localStorage.getItem('vocabx:v1:settings') ?? '{}') as object;
          localStorage.setItem('vocabx:v1:settings', JSON.stringify({ ...settings, themeId }));
        }, theme);
        await page.goto('/uk/settings');
        await openSettingsSection(page, 'Дані');
        const card = page.locator('section[aria-labelledby="settings-data"]');
        await expect(card.getByRole('button', { name: 'Завантажити мої дані' })).toBeVisible();
        await expect(card.getByText('Слова з прогресом')).toBeVisible();
        await page.waitForTimeout(400);
        await card.screenshot({ path: `screenshots/data-trust/my-data-${theme}-${vp.name}.png` });
      }
    });

    // Step 6.4: "keep your words" on Home, for a learner without an account.
    test('backup nudge', async ({ page }) => {
      test.skip(vp.name !== '390x844' && vp.name !== '1280x800');
      await seedOnboarded(page);
      await seedStartedWords(page, 20);
      await page.addInitScript(() => localStorage.removeItem('vocabx:backup-nudge'));
      await page.goto('/uk');
      await expect(page.getByRole('heading', { name: 'Збережіть свої слова' })).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `screenshots/data-trust/backup-nudge-${vp.name}.png` });
    });

    test('consent window', async ({ page }) => {
      test.skip(vp.name !== '390x844' && vp.name !== '1280x800');
      await seedOnboarded(page);
      await page.addInitScript(() => localStorage.removeItem('vocabx:analytics:consent'));
      await page.goto('/uk/settings');
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `screenshots/data-trust/consent-${vp.name}.png` });
    });

    test('account changes', async ({ page }) => {
      test.skip(vp.name !== '360x740' && vp.name !== '1280x800');
      await onboard(page);
      await page.goto('/uk/profile');
      await page.getByRole('button', { name: 'Email', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: 'Забули пароль?' }).click();
      await expect(page.getByRole('dialog', { name: 'Новий пароль' })).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `screenshots/account/forgot-${vp.name}.png` });

      await page.route('**/api/auth/session', (route) =>
        route.fulfill({ json: { user: { email: 'olena@example.com', id: 'u1' } } }),
      );
      await page.route('**/api/account', (route) =>
        route.fulfill({ json: { password: true, google: false } }),
      );
      await page.goto('/uk/profile');
      const card = page.locator('section[aria-labelledby="profile-account"]');
      await card.scrollIntoViewIfNeeded();
      await card.screenshot({ path: `screenshots/account/card-closed-${vp.name}.png` });
      await card.getByRole('button', { name: 'Дані та акаунт' }).click();
      await expect(card.getByRole('button', { name: 'Змінити пошту' })).toBeVisible();
      await page.waitForTimeout(400);
      await card.screenshot({ path: `screenshots/account/card-${vp.name}.png` });
      await card.getByRole('button', { name: 'Змінити пароль' }).click();
      await expect(page.getByRole('dialog', { name: 'Змінити пароль' })).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `screenshots/account/change-password-${vp.name}.png` });
      await page.keyboard.press('Escape');
      await card.getByRole('button', { name: 'Вийти на всіх пристроях' }).click();
      await expect(page.getByRole('dialog', { name: 'Вийти на всіх пристроях?' })).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `screenshots/account/sign-out-all-${vp.name}.png` });
    });

    // Step 6.6: the "update the app" screen, and the account card when the server asks for it.
    test('update the app', async ({ page }) => {
      test.skip(vp.name !== '360x740' && vp.name !== '1280x800');
      await onboard(page);
      await page.route('**/api/auth/session', (route) =>
        route.fulfill({ json: { user: { email: 'olena@example.com', id: 'u1' } } }),
      );
      await page.route('**/api/account', (route) =>
        route.fulfill({ json: { password: true, google: false } }),
      );
      await page.route('**/api/sync', (route) => route.fulfill({ status: 426 }));
      await page.evaluate(() =>
        localStorage.setItem(
          'vocabx:sync',
          JSON.stringify({
            owner: 'u1',
            active: true,
            cursor: 0,
            syncedAt: 0,
            tick: 0,
            dirty: { state: {}, words: {}, decks: {}, cards: {}, events: {} },
          }),
        ),
      );
      await page.goto('/uk/profile');
      const card = page.locator('section[aria-labelledby="profile-account"]');
      await expect(card.getByRole('button', { name: 'Оновити застосунок' })).toBeVisible();
      await card.scrollIntoViewIfNeeded();
      await card.screenshot({ path: `screenshots/update/card-${vp.name}.png` });

      await page.evaluate(() =>
        localStorage.setItem('vocabx:v1:meta', JSON.stringify({ schemaVersion: 99 })),
      );
      await page.goto('/uk');
      await expect(page.getByRole('heading', { name: 'Оновіть VocabX' })).toBeVisible();
      await page.screenshot({ path: `screenshots/update/screen-${vp.name}.png` });
    });

    test('profile signed in', async ({ page }) => {
      test.skip(vp.name !== '390x844' && vp.name !== '1280x800');
      await onboard(page);
      // The server answers late: what is below must not move when the address and the card come.
      await page.route('**/api/auth/session', async (route) => {
        await new Promise((r) => setTimeout(r, 1500));
        await route.fulfill({ json: { user: { email: 'olena@example.com', id: 'u1' } } });
      });
      await page.route('**/api/account', (route) =>
        route.fulfill({ json: { password: true, google: false } }),
      );
      await page.route('**/api/sync', (route) =>
        route.fulfill({ json: { cursor: 0, changes: {} } }),
      );
      await page.evaluate(() =>
        localStorage.setItem(
          'vocabx:sync',
          JSON.stringify({
            owner: 'u1',
            active: true,
            cursor: 0,
            syncedAt: 1700000000000,
            tick: 0,
            dirty: { state: {}, words: {}, decks: {}, cards: {}, events: {} },
          }),
        ),
      );
      await page.goto('/uk/profile');
      const tiles = page.getByRole('list').first();
      await expect(tiles).toBeVisible();
      const before = await tiles.boundingBox();
      const skeleton = await page.getByTestId('account-skeleton').boundingBox();
      await page.screenshot({ path: `screenshots/profile/loading-${vp.name}.png` });
      await expect(page.getByText('olena@example.com')).toBeVisible();
      const after = await tiles.boundingBox();
      expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThanOrEqual(1);
      // The card takes the room the skeleton kept.
      const card = await page.locator('section[aria-labelledby="profile-account"]').boundingBox();
      expect(Math.abs((card?.height ?? 0) - (skeleton?.height ?? 0))).toBeLessThanOrEqual(2);
      await page.screenshot({
        path: `screenshots/profile/signed-in-${vp.name}.png`,
        fullPage: true,
      });
    });

    test('legal pages', async ({ page }) => {
      await seedOnboarded(page);
      for (const name of ['privacy', 'credits']) {
        await page.goto(`/uk/${name}`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await page.screenshot({
          path: `screenshots/${name}-${vp.name}.png`,
          fullPage: name === 'credits',
        });
      }
    });

    for (const theme of THEMES) {
      test(`app in ${theme}`, async ({ page }) => {
        await seedOnboarded(page);
        await page.addInitScript((themeId) => {
          localStorage.setItem('vocabx:v1:settings', JSON.stringify({ themeId }));
        }, theme);
        for (const route of ROUTES) {
          await page.goto(`/uk${route}`);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          const name = route.replace('/', '') || 'home';
          await page.screenshot({ path: `screenshots/${name}-${theme}-${vp.name}.png` });
        }
      });
    }
  });
}
