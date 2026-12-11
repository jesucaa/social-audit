import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';

const userDataDir = path.resolve('data/user-data');
const inputPath = path.resolve('data/instagram_unfollowers.json');

function parseArgs(argv) {
    let limit = null;
    let onlyNonFollowers = false;
    let dryRun = false;

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--dry-run') {
            dryRun = true;
        } else if (arg === '--only-non-followers') {
            onlyNonFollowers = true;
        } else if (arg === '--limit' && argv[i + 1] !== undefined) {
            limit = Number(argv[++i]);
        } else if (arg.startsWith('--limit=')) {
            limit = Number(arg.split('=')[1]);
        }
    }

    return { limit, onlyNonFollowers, dryRun };
}

function validateLimit(limit, totalFollowing) {
    if (limit === null) return;

    if (!Number.isInteger(limit) || limit < 0) {
        throw new Error('El límite (--limit) debe ser un número entero mayor o igual a 0.');
    }

    if (limit > totalFollowing) {
        throw new Error(
            `Límite excedido (${limit}): supera el total de cuentas que sigues (${totalFollowing}).`
        );
    }
}

function selectSourceList(parsed, onlyNonFollowers) {
    if (Array.isArray(parsed)) {
        return {
            totalFollowing: parsed.length,
            candidates: onlyNonFollowers
                ? parsed.filter((u) => u.follows_viewer !== true)
                : parsed,
        };
    }

    const allFollowing = Array.isArray(parsed?.following) ? parsed.following : null;
    const unfollowers = Array.isArray(parsed?.unfollowers) ? parsed.unfollowers : null;

    if (!allFollowing && !unfollowers) {
        throw new Error('Estructura de JSON no reconocida en data/instagram_unfollowers.json.');
    }

    const totalFollowing =
        typeof parsed?.following_count === 'number'
            ? parsed.following_count
            : (allFollowing ?? unfollowers).length;

    const candidates = onlyNonFollowers
        ? (unfollowers ?? allFollowing.filter((u) => !u.follows_viewer))
        : (allFollowing ?? unfollowers);

    return { totalFollowing, candidates };
}

function randomDelayMs(minMs = 3500, maxMs = 6500) {
    return minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
}

async function sleep(ms) {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

async function unfollowByUi(page, targetUser) {
    await page.goto(`https://www.instagram.com/${targetUser.username}/`, {
        waitUntil: 'domcontentloaded',
    });

    if (page.url().includes('/accounts/login')) {
        throw new Error('Sesión caducada. Ejecuta primero: node src/session.js');
    }

    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});

    const candidates = page.locator('button:visible, div[role="button"]:visible');
    const count = await candidates.count();
    let followingBtn = null;

    for (let i = 0; i < count; i++) {
        const el = candidates.nth(i);
        const text = (await el.innerText().catch(() => '')).trim();
        const label = (await el.getAttribute('aria-label').catch(() => '') || '').trim();

        if (
            /^(Siguiendo|Following|Solicitado|Requested)$/i.test(text) ||
            /^(Siguiendo|Following|Solicitado|Requested)$/i.test(label)
        ) {
            followingBtn = el;
            break;
        }
    }

    if (!followingBtn) {
        throw new Error(`No se encontró el botón "Siguiendo" en @${targetUser.username}`);
    }

    await followingBtn.scrollIntoViewIfNeeded().catch(() => {});
    await followingBtn.click();

    // Espera un momento a que se abra el modal y busca el botón de confirmación.
    await sleep(600);

    const confirmCandidates = page.locator(
        '[role="dialog"] button:visible, [role="dialog"] div[role="button"]:visible, button:visible, div[role="button"]:visible'
    );
    const confirmCount = await confirmCandidates.count();
    let clickedConfirm = false;

    for (let i = 0; i < confirmCount; i++) {
        const el = confirmCandidates.nth(i);
        const text = (await el.innerText().catch(() => '')).trim();
        const label = (await el.getAttribute('aria-label').catch(() => '') || '').trim();

        if (/^(Dejar de seguir|Unfollow)$/i.test(text) || /^(Dejar de seguir|Unfollow)$/i.test(label)) {
            await el.scrollIntoViewIfNeeded().catch(() => {});
            await el.click();
            clickedConfirm = true;
            break;
        }
    }

    if (!clickedConfirm) {
        throw new Error(`No se encontró el botón de confirmación en @${targetUser.username}`);
    }

    await sleep(2200);

    const stillFollowing = await followingBtn.isVisible({ timeout: 2000 }).catch(() => false);
    if (stillFollowing) {
        const currentText = (await followingBtn.innerText().catch(() => '')).trim();
        if (/^(Siguiendo|Following|Solicitado|Requested)$/i.test(currentText)) {
            throw new Error(
                `El botón en @${targetUser.username} sigue en "${currentText}" tras intentar dejar de seguir.`
            );
        }
    }
}

async function main() {
    const { limit, onlyNonFollowers, dryRun } = parseArgs(process.argv.slice(2));
    const rawJson = await fs.readFile(inputPath, 'utf8');
    const parsed = JSON.parse(rawJson);

    const { totalFollowing, candidates } = selectSourceList(parsed, onlyNonFollowers);
    validateLimit(limit, totalFollowing);

    const queue = limit === null ? candidates : candidates.slice(0, limit);
    console.log(
        `Cola lista: ${queue.length} usuario(s) | onlyNonFollowers=${onlyNonFollowers} | dryRun=${dryRun}`
    );

    if (queue.length === 0) {
        console.log('No hay usuarios para procesar.');
        return;
    }

    const context = await chromium.launchPersistentContext(userDataDir, {
        headless: false,
        viewport: { width: 1280, height: 800 },
    });

    try {
        const page = context.pages()[0] ?? (await context.newPage());

        for (let i = 0; i < queue.length; i++) {
            const user = queue[i];
            const etiqueta = `[${i + 1}/${queue.length}] @${user.username} (${user.id})`;

            if (dryRun) {
                console.log(`${etiqueta} -> DRY-RUN (simulado).`);
            } else {
                try {
                    await unfollowByUi(page, user);
                    console.log(`${etiqueta} -> Dejado de seguir.`);
                } catch (err) {
                    console.error(`${etiqueta} -> Error: ${err.message}`);
                }
            }

            if (i < queue.length - 1) {
                const waitMs = randomDelayMs(3500, 6500);
                console.log(`Pausa de ${(waitMs / 1000).toFixed(1)}s antes del siguiente...`);
                await sleep(waitMs);
            }
        }
    } finally {
        await context.close();
    }
}

main().catch((err) => {
    console.error('Error en unfollow.js:', err.message);
    process.exit(1);
});