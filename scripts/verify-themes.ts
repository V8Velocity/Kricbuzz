import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { createHubApp } from '../apps/server/src/app.js';
import { loadEnv } from '../apps/server/src/config/env.js';
import { DEMO_MATCH_ID } from '../apps/server/src/db/demoFixture.js';
import { seedDatabase } from '../apps/server/src/db/seed.js';
import { createLogger } from '../apps/server/src/lib/logger.js';
import { createRedisHandle } from '../apps/server/src/lib/redis.js';
import { advanceMatchDelivery } from '../apps/server/src/services/deliveryService.js';
import { setupIsolatedTestDb } from '../apps/server/src/test/testDb.js';

async function launchBrowser(): Promise<Browser> {
  for (const channel of ['chrome', 'msedge'] as const) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // Try next channel
    }
  }
  return chromium.launch({ headless: true });
}

async function auditLayout(page: Page, expectedTheme: 'light' | 'dark') {
  return page.evaluate((theme) => {
    const doc = document.documentElement;
    const overflowPx = Math.max(0, doc.scrollWidth - window.innerWidth);
    const headerBrand = document.querySelector('header button[aria-label*="Krikbuzz Live home"]');
    const headerStatus = document.querySelector('header [role="status"]');
    const brandRect = headerBrand?.getBoundingClientRect();
    const statusRect = headerStatus?.getBoundingClientRect();
    const headerOverlapPx =
      brandRect && statusRect ? Math.max(0, Math.round(brandRect.right - statusRect.left)) : 0;
    const statusText = headerStatus?.textContent?.trim() ?? '';

    const themeBtn = document.querySelector('header button[aria-label^="Color theme:"]');
    const bellBtn = document.querySelector('header button[aria-label="Match alerts"]');
    const themeRect = themeBtn?.getBoundingClientRect();
    const bellRect = bellBtn?.getBoundingClientRect();

    const bodyBg = getComputedStyle(document.body).backgroundColor;
    const bodyColor = getComputedStyle(document.body).color;
    const heroEl = document.querySelector('article[aria-label*="live scoreboard"]');
    const heroBg = heroEl ? getComputedStyle(heroEl).backgroundColor : '';
    const metaThemeColor =
      document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? '';

    const mainEl = document.querySelector('main');
    const mainBottom = mainEl
      ? Math.round(mainEl.getBoundingClientRect().bottom + window.scrollY)
      : 0;
    const blankTailPx = Math.max(0, doc.scrollHeight - Math.max(window.innerHeight, mainBottom));

    return {
      expectedTheme: theme,
      actualTheme: doc.dataset.theme ?? '',
      actualPreference: doc.dataset.themePreference ?? '',
      bodyBg,
      bodyColor,
      heroBg,
      metaThemeColor,
      innerWidth: window.innerWidth,
      scrollWidth: doc.scrollWidth,
      overflowPx,
      headerOverlapPx,
      statusText,
      blankTailPx,
      themeBtnSize: themeRect
        ? `${Math.round(themeRect.width)}x${Math.round(themeRect.height)}`
        : 'missing',
      bellBtnSize: bellRect
        ? `${Math.round(bellRect.width)}x${Math.round(bellRect.height)}`
        : 'missing',
    };
  }, expectedTheme);
}

async function selectThemeViaUi(page: Page, option: 'Light' | 'Dark' | 'System') {
  const trigger = page.locator('header button[aria-label^="Color theme:"]');
  const triggerBox = await trigger.boundingBox();
  if (!triggerBox) {
    throw new Error('Theme menu trigger button not visible');
  }
  await page.mouse.click(triggerBox.x + triggerBox.width / 2, triggerBox.y + triggerBox.height / 2);
  const menuItem = page.getByRole('menuitemradio', { name: option });
  await menuItem.waitFor({ timeout: 3000 });
  const itemBox = await menuItem.boundingBox();
  if (!itemBox) {
    throw new Error(`Theme menu option "${option}" not visible`);
  }
  await page.mouse.click(itemBox.x + itemBox.width / 2, itemBox.y + itemBox.height / 2);
}

async function main(): Promise<void> {
  const outputDir =
    process.env.THEME_AUDIT_OUT_DIR ??
    path.resolve(process.cwd(), 'test-results', 'theme-screenshots');
  fs.mkdirSync(outputDir, { recursive: true });

  const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
  const logger = createLogger('verify-themes', 'silent');
  const testDb = await setupIsolatedTestDb();
  const redis = createRedisHandle(env.REDIS_URL, logger);

  await testDb.truncateAll();
  await seedDatabase(testDb.handle.db);

  // Seed 48 deliveries so live feed, scorecard, and analysis chart are all populated
  const pattern = [
    { runsBat: 4, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 1, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 6, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 0, runsExtra: 1, extraType: 'wide' as const, isWicket: false },
    { runsBat: 0, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 2, runsExtra: 0, extraType: 'none' as const, isWicket: false },
  ];
  const baseMs = Date.now() - 48 * 2400;
  for (let i = 0; i < 48; i++) {
    const override =
      i === 7 || i === 19 || i === 33
        ? {
            runsBat: 0,
            runsExtra: 0,
            extraType: 'none' as const,
            isWicket: true,
            wicketType: 'caught' as const,
          }
        : pattern[i % pattern.length]!;
    await advanceMatchDelivery(testDb.handle.db, {
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      respectDueTime: false,
      overrideOutcome: override,
      now: new Date(baseMs + i * 2400),
    });
  }

  const hub = createHubApp({
    db: testDb.handle.db,
    redis,
    env,
    logger,
    serveStaticWeb: true,
    eventBusNamespace: `theme-audit-${crypto.randomBytes(4).toString('hex')}`,
  });
  await hub.ready;
  await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));
  const port = (hub.server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const browser = await launchBrowser();
  const report: Record<string, unknown> = { viewports: [], behavioralChecks: {} };

  try {
    // 1. Behavioral & Critical Invariant Checks at 1440x900
    const mainContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      colorScheme: 'light',
    });
    const page = await mainContext.newPage();
    const pageErrors: string[] = [];
    let wsOpenCount = 0;
    let apiRequestCount = 0;

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('websocket', () => {
      wsOpenCount += 1;
    });
    page.on('request', (req) => {
      if (new URL(req.url()).pathname.startsWith('/api/')) {
        apiRequestCount += 1;
      }
    });

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.getByText('Wankhede Stadium').waitFor({ timeout: 8000 });
    await page.getByRole('status').filter({ hasText: 'Live' }).waitFor({ timeout: 5000 });
    await page.evaluate(() => document.fonts.ready);

    // Check default follows OS colorScheme ('light') with no flash
    const initialLightAudit = await auditLayout(page, 'light');
    if (
      initialLightAudit.actualTheme !== 'light' ||
      initialLightAudit.actualPreference !== 'system' ||
      initialLightAudit.bodyBg !== 'rgb(245, 247, 250)' ||
      initialLightAudit.metaThemeColor !== '#F5F7FA'
    ) {
      throw new Error(`System light default mismatch: ${JSON.stringify(initialLightAudit)}`);
    }

    // Verify dynamic OS colorScheme change while System is selected
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(
      () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    );
    await page.waitForTimeout(260);
    const systemSwitchedDark = await auditLayout(page, 'dark');
    if (
      systemSwitchedDark.actualTheme !== 'dark' ||
      systemSwitchedDark.bodyBg !== 'rgb(9, 13, 17)'
    ) {
      throw new Error(
        `System dynamic switch to dark failed: ${JSON.stringify(systemSwitchedDark)}`,
      );
    }

    await page.emulateMedia({ colorScheme: 'light' });
    await page.evaluate(
      () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    );
    await page.waitForTimeout(260);

    // Prepare in-memory user state before switching themes to prove ZERO interruption:
    // - select prediction bucket '6-10'
    // - type chat message
    // - switch to Analysis tab and scroll down
    await page.getByRole('radio', { name: '6-10' }).click();
    await page.locator('#fan-chat-input').fill('Great knock in light mode!');
    await page.getByRole('tab', { name: 'Analysis' }).click();
    await page.getByText('Runs per Over & Wickets').waitFor({ timeout: 5000 });
    await page.evaluate(() => window.scrollTo(0, 180));
    await page.waitForTimeout(150);

    const wsBeforeSwitch = wsOpenCount;
    const apiBeforeSwitch = apiRequestCount;
    const scrollBeforeSwitch = await page.evaluate(() => window.scrollY);

    // Switch Light -> Dark -> Light via ThemeMenu
    await selectThemeViaUi(page, 'Dark');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(outputDir, 'desktop-1440-dark-analysis.png') });

    await selectThemeViaUi(page, 'Light');
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(outputDir, 'desktop-1440-light-analysis.png') });

    const wsAfterSwitch = wsOpenCount;
    const apiAfterSwitch = apiRequestCount;
    const scrollAfterSwitch = await page.evaluate(() => window.scrollY);
    const bucketStillChecked = await page
      .getByRole('radio', { name: '6-10' })
      .getAttribute('aria-checked');
    const chatValueAfter = await page.locator('#fan-chat-input').inputValue();
    const analysisTabStillSelected = await page
      .getByRole('tab', { name: 'Analysis' })
      .getAttribute('aria-selected');

    if (wsAfterSwitch !== wsBeforeSwitch) {
      throw new Error(
        `WebSocket reconnected on theme switch: ${wsBeforeSwitch} -> ${wsAfterSwitch}`,
      );
    }
    if (apiAfterSwitch !== apiBeforeSwitch) {
      throw new Error(
        `Unexpected API requests on theme switch: ${apiBeforeSwitch} -> ${apiAfterSwitch}`,
      );
    }
    if (Math.abs(scrollAfterSwitch - scrollBeforeSwitch) > 5) {
      throw new Error(
        `Scroll jumped on theme switch: ${scrollBeforeSwitch} -> ${scrollAfterSwitch}`,
      );
    }
    if (
      bucketStillChecked !== 'true' ||
      chatValueAfter !== 'Great knock in light mode!' ||
      analysisTabStillSelected !== 'true'
    ) {
      throw new Error(
        `UI state lost on theme switch: bucket=${bucketStillChecked}, chat=${chatValueAfter}, tab=${analysisTabStillSelected}`,
      );
    }

    // Live delivery continues uninterrupted after theme switch
    const delivered = await advanceMatchDelivery(testDb.handle.db, {
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      respectDueTime: false,
      overrideOutcome: { runsBat: 6, runsExtra: 0, extraType: 'none', isWicket: false },
    });
    if (delivered) {
      await hub.publisher.publish(DEMO_MATCH_ID, delivered.ballEvent);
    }
    await page.waitForTimeout(400);

    // Verify persistence after full reload with ZERO flash (explicit Dark saved while OS is light)
    await selectThemeViaUi(page, 'Dark');
    await page.waitForTimeout(100);
    await page.reload({ waitUntil: 'domcontentloaded' });
    const immediateAfterReload = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      pref: document.documentElement.dataset.themePreference,
      hasDarkClass: document.documentElement.classList.contains('dark'),
    }));
    if (
      immediateAfterReload.theme !== 'dark' ||
      immediateAfterReload.pref !== 'dark' ||
      !immediateAfterReload.hasDarkClass
    ) {
      throw new Error(
        `Theme flash or persistence failure on reload: ${JSON.stringify(immediateAfterReload)}`,
      );
    }
    await page.getByText('Wankhede Stadium').waitFor({ timeout: 8000 });

    // Capture full showcase screenshots in both Light and Dark at 1440px (Live, Scorecard, Ask Drawer, Auth Dialog, Theme Menu)
    for (const mode of ['Light', 'Dark'] as const) {
      const slug = mode.toLowerCase();
      await selectThemeViaUi(page, mode);
      await page.waitForTimeout(250);

      await page.getByRole('tab', { name: 'Live feed' }).click();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(outputDir, `desktop-1440-${slug}-live.png`) });

      // Open ThemeMenu dropdown for visual inspection
      await page.locator('header button[aria-label^="Color theme:"]').click();
      await page.waitForTimeout(200);
      await page.screenshot({ path: path.join(outputDir, `desktop-1440-${slug}-thememenu.png`) });
      await page.keyboard.press('Escape');

      // Scorecard tab
      await page.getByRole('tab', { name: 'Scorecard' }).click();
      await page.getByText('India Batting').waitFor({ timeout: 5000 });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(outputDir, `desktop-1440-${slug}-scorecard.png`) });

      // Ask drawer
      await page.getByRole('button', { name: 'Ask the match' }).click();
      await page
        .getByRole('dialog', { name: /Ask India vs Australia/i })
        .waitFor({ timeout: 3000 });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(outputDir, `desktop-1440-${slug}-ask.png`) });
      await page.keyboard.press('Escape');

      // Auth dialog
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.getByRole('dialog', { name: /Sign in to play along/i }).waitFor({ timeout: 3000 });
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(outputDir, `desktop-1440-${slug}-auth.png`) });
      await page.keyboard.press('Escape');
    }

    report.behavioralChecks = {
      systemLightDefault: true,
      systemLiveSyncToDark: true,
      wsReconnectsOnThemeSwitch: wsAfterSwitch - wsBeforeSwitch,
      apiCallsOnThemeSwitch: apiAfterSwitch - apiBeforeSwitch,
      scrollDeltaPx: Math.abs(scrollAfterSwitch - scrollBeforeSwitch),
      statePreserved: true,
      reloadPersistenceNoFlash: immediateAfterReload,
      pageErrors,
    };

    if (pageErrors.length > 0) {
      throw new Error(`Page errors detected: ${JSON.stringify(pageErrors)}`);
    }

    await mainContext.close();

    // 2. Full Responsive Matrix Audit: 320, 375, 390, 768, 1024, 1440 in BOTH Light and Dark
    const viewports = [
      { width: 320, height: 740 },
      { width: 375, height: 812 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1024, height: 900 },
      { width: 1440, height: 900 },
    ];

    const vpResults: Array<Record<string, unknown>> = [];

    for (const vp of viewports) {
      for (const theme of ['light', 'dark'] as const) {
        const ctx = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          colorScheme: theme,
        });
        const p = await ctx.newPage();
        const errs: string[] = [];
        p.on('pageerror', (e) => errs.push(e.message));

        await p.goto(baseUrl, { waitUntil: 'networkidle' });
        await p.getByText('Wankhede Stadium').waitFor({ timeout: 8000 });
        await p.getByRole('status').filter({ hasText: 'Live' }).waitFor({ timeout: 5000 });
        await p.evaluate(() => document.fonts.ready);

        const audit = await auditLayout(p, theme);
        if (
          audit.actualTheme !== theme ||
          audit.overflowPx > 0 ||
          audit.headerOverlapPx > 0 ||
          audit.blankTailPx > 120 ||
          audit.statusText !== 'Live' ||
          errs.length > 0
        ) {
          throw new Error(
            `Responsive audit FAILED at ${vp.width}px (${theme}): ${JSON.stringify({ ...audit, errs })}`,
          );
        }

        if (vp.width === 320 || vp.width === 390 || vp.width === 768) {
          await p.screenshot({
            path: path.join(outputDir, `vp-${vp.width}-${theme}.png`),
          });
        }

        vpResults.push({ ...audit, pageErrors: errs });
        await ctx.close();
      }
    }

    report.viewports = vpResults;
    console.log(JSON.stringify({ outputDir, ...report }, null, 2));
  } finally {
    await browser.close();
    await hub.close();
    await redis.close();
    await testDb.close();
  }
}

main().catch((err) => {
  console.error('[verify-themes] FAILED:', err);
  process.exit(1);
});
