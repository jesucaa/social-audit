import { chromium } from 'playwright';
import { userDataDir } from './lib.js';

export async function launchContext({ headless = false } = {}) {
    const context = await chromium.launchPersistentContext(userDataDir, {
        headless,
        viewport: { width: 1280, height: 800 },
    });
    const page = context.pages()[0] ?? (await context.newPage());
    return { context, page };
}
