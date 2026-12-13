import fs from 'node:fs/promises';
import {
    assertLoggedIn,
    dataPath,
    parseArgs,
    randomDelayMs,
    selectSourceList,
    selectUsers,
    sleep,
    validateLimit,
} from './lib.js';
import { launchContext } from './browser.js';

const FOLLOWING_RE = /^(Siguiendo|Following|Solicitado|Requested)$/i;
const UNFOLLOW_RE = /^(Dejar de seguir|Unfollow)$/i;

async function unfollowByUi(page, { username }) {
    await page.goto(`https://www.instagram.com/${username}/`, {
        waitUntil: 'domcontentloaded',
    });
    assertLoggedIn(page);

    // Un solo locator por rol/nombre, en vez de recorrer cada botón de la página.
    const followingBtn = page.getByRole('button', { name: FOLLOWING_RE }).first();
    await followingBtn.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {
        throw new Error(`No se encontró el botón "Siguiendo" en @${username}`);
    });
    await followingBtn.click();

    const confirmBtn = page
        .locator('[role="dialog"]')
        .getByRole('button', { name: UNFOLLOW_RE })
        .first();
    await confirmBtn.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {
        throw new Error(`No se encontró el botón de confirmación en @${username}`);
    });
    await confirmBtn.click();

    // Espera a que el botón deje de decir "Siguiendo", sin sleeps fijos largos.
    await page
        .getByRole('button', { name: FOLLOWING_RE })
        .first()
        .waitFor({ state: 'hidden', timeout: 5000 })
        .catch(() => {
            throw new Error(`@${username} sigue apareciendo como seguido tras confirmar.`);
        });
}

function describe(user) {
    const extras = [
        user.full_name,
        user.is_verified ? 'verificada' : null,
        user.is_private ? 'privada' : null,
        user.follows_viewer ? 'te sigue' : 'no te sigue',
    ].filter(Boolean);
    return `@${user.username}${extras.length ? ` (${extras.join(' · ')})` : ''}`;
}

async function main() {
    const { limit, onlyNonFollowers, dryRun, headless, list, users } = parseArgs(
        process.argv.slice(2)
    );
    const parsed = JSON.parse(await fs.readFile(dataPath, 'utf8'));
    const { totalFollowing, candidates } = selectSourceList(parsed, onlyNonFollowers);
    validateLimit(limit, totalFollowing);

    // Con --users la cola es solo quien pediste por nombre; si un nombre no
    // está entre los candidatos, se detiene todo en vez de procesar a medias.
    let selected = candidates;
    if (users.length > 0) {
        const { queue, missing } = selectUsers(candidates, users);
        if (missing.length > 0) {
            throw new Error(
                `Estos usuarios no están en la lista de candidatos: ${missing
                    .map((u) => `@${u}`)
                    .join(', ')}. Revisa el nombre o refresca con: npm run fetch`
            );
        }
        selected = queue;
    }

    const queue = limit === null ? selected : selected.slice(0, limit);

    // --list solo muestra quiénes son, para decidir a quién dejar de seguir.
    // No abre navegador ni deja de seguir a nadie.
    if (list) {
        console.log(
            onlyNonFollowers
                ? `No te siguen de vuelta (${queue.length}):`
                : `Cuentas que sigues (${queue.length}):`
        );
        queue.forEach((user, i) => console.log(`${i + 1}. ${describe(user)}`));
        return;
    }

    console.log(
        `Cola lista: ${queue.length} usuario(s) | onlyNonFollowers=${onlyNonFollowers} | dryRun=${dryRun}`
    );
    if (!onlyNonFollowers && !dryRun) {
        console.warn('Aviso: sin --only-non-followers también dejarás de seguir a quien sí te sigue.');
    }
    if (queue.length === 0) return console.log('No hay usuarios para procesar.');

    // Dry-run no necesita navegador ni sesión: solo lista la cola.
    if (dryRun) {
        queue.forEach((user, i) =>
            console.log(`[${i + 1}/${queue.length}] @${user.username} -> DRY-RUN (simulado).`)
        );
        return;
    }

    const { context, page } = await launchContext({ headless });
    let done = 0;
    let failed = 0;
    try {
        for (let i = 0; i < queue.length; i++) {
            const user = queue[i];
            const etiqueta = `[${i + 1}/${queue.length}] @${user.username}`;
            try {
                await unfollowByUi(page, user);
                done++;
                console.log(`${etiqueta} -> Dejado de seguir.`);
            } catch (err) {
                failed++;
                console.error(`${etiqueta} -> Error: ${err.message}`);
                if (err.message.includes('Sesión caducada')) break; // no seguir golpeando sin sesión
            }

            if (i < queue.length - 1) {
                const waitMs = randomDelayMs();
                console.log(`Pausa de ${(waitMs / 1000).toFixed(1)}s antes del siguiente...`);
                await sleep(waitMs);
            }
        }
    } finally {
        await context.close();
    }
    console.log(`Resumen: ${done} dejados de seguir, ${failed} con error. Refresca con: npm run fetch`);
}

main().catch((err) => {
    console.error('Error en unfollow.js:', err.message);
    process.exit(1);
});
