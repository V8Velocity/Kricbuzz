import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, type Browser } from '@playwright/test';
import { createHubApp } from '../apps/server/src/app.js';
import { loadEnv } from '../apps/server/src/config/env.js';
import { DEMO_MATCH_ID } from '../apps/server/src/db/demoFixture.js';
import { seedDatabase } from '../apps/server/src/db/seed.js';
import { createLogger } from '../apps/server/src/lib/logger.js';
import { createRedisHandle } from '../apps/server/src/lib/redis.js';
import { advanceMatchDelivery } from '../apps/server/src/services/deliveryService.js';
import { setupIsolatedTestDb } from '../apps/server/src/test/testDb.js';

async function launchBrowser(): Promise<Browser> {
  // Prefer system-installed Chrome or Edge so visual verification works without large browser downloads;
  // fallback to Playwright bundled Chromium if present.
  for (const channel of ['chrome', 'msedge'] as const) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch {
      // Try next channel
    }
  }
  return chromium.launch({ headless: true });
}

async function main(): Promise<void> {
  const outputDir =
    process.env.UI_AUDIT_OUT_DIR ??
    path.resolve(process.cwd(), 'test-results', 'phase05-screenshots');
  fs.mkdirSync(outputDir, { recursive: true });

  const env = loadEnv({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });
  const logger = createLogger('verify-ui', 'silent');
  const testDb = await setupIsolatedTestDb();
  const redis = createRedisHandle(env.REDIS_URL, logger);

  await testDb.truncateAll();
  await seedDatabase(testDb.handle.db);

  // Seed 65 deliveries (10+ overs ending on a dot/wide/wicket) to verify A1 (zero blank page tail) & rich tabs
  const basePattern = [
    { runsBat: 4, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 1, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 6, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 0, runsExtra: 1, extraType: 'wide' as const, isWicket: false },
    { runsBat: 0, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 2, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 1, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 0, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 4, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 0, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 1, runsExtra: 0, extraType: 'none' as const, isWicket: false },
    { runsBat: 0, runsExtra: 1, extraType: 'no_ball' as const, isWicket: false },
  ];
  const scripted = Array.from({ length: 62 }, (_, idx) => {
    if (idx === 7) {
      return {
        runsBat: 0,
        runsExtra: 0,
        extraType: 'none' as const,
        isWicket: true,
        wicketType: 'caught' as const,
      };
    }
    if (idx === 17) {
      return {
        runsBat: 0,
        runsExtra: 0,
        extraType: 'none' as const,
        isWicket: true,
        wicketType: 'bowled' as const,
      };
    }
    if (idx === 61) {
      return { runsBat: 0, runsExtra: 0, extraType: 'none' as const, isWicket: false };
    }
    return basePattern[idx % basePattern.length]!;
  });

  const baseMs = Date.now() - scripted.length * 2400;
  for (let i = 0; i < scripted.length; i++) {
    await advanceMatchDelivery(testDb.handle.db, {
      matchId: DEMO_MATCH_ID,
      intervalMs: 2400,
      respectDueTime: false,
      overrideOutcome: scripted[i],
      now: new Date(baseMs + i * 2400),
    });
  }

  const hub = createHubApp({
    db: testDb.handle.db,
    redis,
    env,
    logger,
    serveStaticWeb: true,
    eventBusNamespace: `ui-audit-${crypto.randomBytes(4).toString('hex')}`,
  });
  await hub.ready;
  await new Promise<void>((resolve) => hub.server.listen(0, '127.0.0.1', () => resolve()));
  const port = (hub.server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const browser = await launchBrowser();
  const report: Array<Record<string, unknown>> = [];

  try {
    const viewports = [
      { name: '1363', width: 1363, height: 936 },
      { name: '768', width: 768, height: 1024 },
      { name: '390', width: 390, height: 844 },
      { name: '360', width: 360, height: 800 },
    ];

    for (const vp of viewports) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.getByText('Wankhede Stadium').waitFor({ timeout: 8000 });
      await page.getByRole('status').filter({ hasText: 'Live' }).waitFor({ timeout: 5000 });
      await page.evaluate(() => document.fonts.ready);

      const layoutAudit = await page.evaluate(() => {
        const doc = document.documentElement;
        const overflowPx = Math.max(0, doc.scrollWidth - window.innerWidth);
        const loadedFonts = Array.from(document.fonts)
          .filter((f) => f.status === 'loaded')
          .map((f) => f.family);
        const heroImg = document.querySelector(
          'img[src="/images/stadium-hero.jpg"]',
        ) as HTMLImageElement | null;
        const headerBrand = document.querySelector(
          'header button[aria-label*="Krikbuzz Live home"]',
        );
        const headerStatus = document.querySelector('header [role="status"]');
        const brandRect = headerBrand?.getBoundingClientRect();
        const statusRect = headerStatus?.getBoundingClientRect();
        const headerOverlapPx =
          brandRect && statusRect ? Math.max(0, Math.round(brandRect.right - statusRect.left)) : 0;
        const statusText = headerStatus?.textContent?.trim() ?? '';
        const mainEl = document.querySelector('main');
        const mainBottom = mainEl
          ? Math.round(mainEl.getBoundingClientRect().bottom + window.scrollY)
          : 0;
        const documentHeight = doc.scrollHeight;
        const blankTailPx = Math.max(0, documentHeight - Math.max(window.innerHeight, mainBottom));
        return {
          innerWidth: window.innerWidth,
          scrollWidth: doc.scrollWidth,
          overflowPx,
          headerOverlapPx,
          statusText,
          mainBottom,
          documentHeight,
          blankTailPx,
          loadedFonts: Array.from(new Set(loadedFonts)),
          heroImageLoaded: Boolean(heroImg && heroImg.complete && heroImg.naturalWidth > 0),
        };
      });

      await page.screenshot({ path: path.join(outputDir, `screen-${vp.name}-live.png`) });

      if (vp.name === '1363') {
        await page.getByRole('tab', { name: 'Scorecard' }).click();
        await page.getByText('India Batting').waitFor({ timeout: 5000 });
        await page.screenshot({ path: path.join(outputDir, 'screen-1363-scorecard.png') });

        await page.getByRole('tab', { name: 'Analysis' }).click();
        await page.getByText('Runs per Over & Wickets').waitFor({ timeout: 5000 });
        await page.screenshot({ path: path.join(outputDir, 'screen-1363-analysis.png') });

        // Return to Live feed, open manual Last 12 legal balls snapshot, and confirm zero blank page tail
        await page.getByRole('tab', { name: 'Live feed' }).click();
        await page.getByRole('button', { name: 'Last 12 legal balls' }).click();
        await page.getByText(/Last 12 legal balls/i).waitFor({ timeout: 3000 });

        // Test Ask drawer open + Escape close
        await page.getByRole('button', { name: 'Ask the match' }).click();
        await page
          .getByRole('dialog', { name: /Ask India vs Australia/i })
          .waitFor({ timeout: 3000 });
        await page.keyboard.press('Escape');
      }

      let stickyMiniScoreShown = false;
      if (vp.name === '390') {
        await page.evaluate(() => window.scrollTo(0, 600));
        await page.waitForTimeout(250);
        stickyMiniScoreShown = await page
          .getByRole('region', { name: 'Pinned live mini score' })
          .isVisible();
        await page.screenshot({ path: path.join(outputDir, 'screen-390-scrolled.png') });
      }

      if (
        layoutAudit.overflowPx > 0 ||
        layoutAudit.headerOverlapPx > 0 ||
        layoutAudit.blankTailPx > 120 ||
        layoutAudit.statusText !== 'Live' ||
        pageErrors.length > 0 ||
        !layoutAudit.heroImageLoaded
      ) {
        throw new Error(
          `Layout/runtime failure at ${vp.name}px: overflowPx=${layoutAudit.overflowPx}, headerOverlapPx=${layoutAudit.headerOverlapPx}, blankTailPx=${layoutAudit.blankTailPx}, documentHeight=${layoutAudit.documentHeight}, mainBottom=${layoutAudit.mainBottom}, statusText=${JSON.stringify(layoutAudit.statusText)}, heroImageLoaded=${layoutAudit.heroImageLoaded}, errors=${JSON.stringify(pageErrors)}`,
        );
      }

      report.push({
        viewport: `${vp.width}x${vp.height}`,
        ...layoutAudit,
        stickyMiniScoreShown,
        pageErrors,
      });

      await context.close();
    }

    console.log(JSON.stringify({ outputDir, report }, null, 2));
  } finally {
    await browser.close();
    await hub.close();
    await redis.close();
    await testDb.close();
  }
}

main().catch((err) => {
  console.error('[verify:ui] FAILED:', err);
  process.exit(1);
});
