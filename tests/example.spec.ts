import { test, expect } from '@playwright/test';

// Test Isolation: each test is completely isolated 

// 1
test('example test 1', async ({ page }) => {
    // "page" belongs to an isolated BrowserContext, created for this specific test.
})

// 2
test('example test 2', async ({ page }) => {
  // "page" in this second test is completely isolated from the first test.
});

// 3
test('has title (example 3)', async ({ page }) => {
    // Navigation
    await page.goto('https://playwright.dev/');

    await expect(page).toHaveTitle(/Playwright/);
});

// 4
test('get started link (example 4)', async ({ page }) => {
    // Create locator
    const getStarted = page.getByRole('link', { name: 'Get started' });

    // Navigation
    await page.goto('https://playwright.dev/');

    // Click the locator
    await getStarted.click();

    // Expects page to have a heading with the name of Installation
    await expect(page.getByRole('heading', { name: 'Installation' })).toBeVisible();
});

// Test Hooks
/** Antes de cada prueba, abre la página de Playwright
 *  y luego verifica que la URL sea la esperada
 */
test.describe('navigation (example 5)', () => {
    test.beforeEach(async ({ page }) => {
        // Go to the starting url before each test.
        await page.goto('https://playwright.dev/');
    });

    test('main navigation', async ({ page }) => {
        // Assertions use the expect API
        await expect(page).toHaveURL('https://playwright.dev/');
    })
});
