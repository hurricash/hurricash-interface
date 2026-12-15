import { expect, test } from '@playwright/test';

test('the mark opens into a moving hurricane and pauses outside the viewport', async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('hurricash-opening-v1', 'seen');
    const gl = WebGL2RenderingContext.prototype;
    const draw = gl.drawElements;
    gl.drawElements = function (...args) {
      if (this.canvas instanceof HTMLCanvasElement && this.canvas.matches('.storm-sculpture')) {
        this.canvas.dataset.draws = String(Number(this.canvas.dataset.draws || 0) + 1);
      }
      draw.apply(this, args);
    };
  });
  await page.setViewportSize({ width: 1160, height: 620 });
  await page.goto('/');
  test.skip(
    !(await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))),
    'WebGL2 is unavailable in this browser',
  );
  const scene = page.locator('.storm-sculpture');
  const draws = () => scene.evaluate((el) => Number(el.getAttribute('data-draws')));
  await expect(scene).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('.hero-copy p')).toHaveText(
    'A decentralized protocol for a post-quantum future.',
  );
  const first = await scene.screenshot();
  await page.locator('.field-inner').hover({ position: { x: 32, y: 42 } });
  await expect.poll(draws).toBeGreaterThan(14);
  expect(await scene.screenshot()).not.toEqual(first);
  await page.evaluate(() =>
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }),
  );
  await expect(scene).not.toBeInViewport();
  await page.waitForTimeout(120);
  const paused = await draws();
  await page.waitForTimeout(200);
  expect(await draws()).toBe(paused);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect.poll(draws).toBeGreaterThan(paused);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(180);
  const still = await draws();
  await page.waitForTimeout(250);
  expect(await draws()).toBe(still);
  await expect(page.locator('.field-fallback')).toBeHidden();
});

test('a small screen without WebGL keeps the poster, the tagline and working pool navigation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value(this: HTMLCanvasElement, name: string, ...options: unknown[]) {
        return name === 'webgl2' ? null : Reflect.apply(get, this, [name, ...options]);
      },
    });
  });
  await page.goto('/');
  await expect(page.locator('.opening-type p')).toHaveText(
    'Private transactions. A decentralized protocol for a post-quantum future.',
  );
  await page.keyboard.press('Escape');
  const poster = page.locator('.field-fallback.still');
  await expect(poster).toBeVisible();
  await expect.poll(() => poster.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(960);
  await expect(poster).toHaveCSS('animation-name', 'none');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('link', { name: 'Open pools', exact: true }).click();
  await expect(page).toHaveURL(/\/pool$/);
});
