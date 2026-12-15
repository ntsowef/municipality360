import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * Control Tower browser smoke + WCAG 2.2 AA accessibility check (E1-3, NFR-6).
 * Runs against the live Next.js Control Tower build without requiring external credentials.
 */
test.describe('Control Tower E2E smoke & WCAG 2.2 AA', () => {
  test('renders sign-in landing view, no-endorsement disclaimer, and passes WCAG 2.2 AA axe-core audit', async ({
    page,
  }) => {
    await page.goto('/');

    await expect(page.getByRole('heading', { name: /Municipal360 Control Tower/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Sign in with OIDC/i })).toBeVisible();
    await expect(page.getByText(/not endorsed or certified by National Treasury/i)).toBeVisible();

    const accessibilityScan = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();

    expect(accessibilityScan.violations).toEqual([]);
  });
});
