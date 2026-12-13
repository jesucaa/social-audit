/**
 * unfollow.js — Paso 3 del flujo: ver, simular o dejar de seguir.
 *
 * Se corre con `npm run unfollow -- <banderas>`. El primer `--` es para
 * npm: le dice que todo lo que sigue es para este script, no para npm.
 *
 * Lee data/instagram_unfollowers.json (lo genera fetch-unfollowers.js)
 * y según las banderas hace UNA de estas tres cosas:
 *
 *   --list     Solo imprime la lista de candidatos. No abre navegador.
 *              Sirve para ver quiénes no te siguen y decidir.
 *   --dry-run  Imprime la cola que se procesaría, sin abrir navegador
 *              y sin dejar de seguir a nadie. Simulación segura.
 *   (sin esas) Abre Instagram y deja de seguir a cada cuenta de la
 *              cola, una por una, con pausas entre cada una.
 *
 * Banderas para armar la cola (se pueden combinar):
 *   --only-non-followers  Solo quienes no te siguen de vuelta.
 *   --users ana,beto      Solo los usuarios que nombres. También vale
 *                         con espacio tras la coma: --users ana, beto
 *   --limit 15            Máximo 15 cuentas de la cola ya filtrada.
 *   --headless            Navegador sin ventana visible (proceso real).
 *
 * Ejemplos:
 *   npm run unfollow -- --only-non-followers --list
 *   npm run unfollow -- --users ana, beto --dry-run
 *   npm run unfollow -- --only-non-followers --limit 15
 */

import fs from 'node:fs/promises';
import {
    assertLoggedIn,
    dataPath,
    matchesButtonLabel,
    normalizeButtonText,
    parseArgs,
    randomDelayMs,
    selectSourceList,
    selectUsers,
    sleep,
    validateLimit,
} from './lib.js';
import { launchContext } from './browser.js';

/**
 * Textos exactos que puede decir el botón de un perfil que ya sigues,
 * en español o inglés: "Siguiendo", "Following", o "Solicitado" /
 * "Requested" si es cuenta privada y tu solicitud está pendiente.
 * Es una expresión regular: ^ y $ exigen que el texto completo sea una
 * de esas opciones, y la `i` final ignora mayúsculas/minúsculas.
 */
const FOLLOWING_RE = /^(Siguiendo|Following|Solicitado|Requested)$/i;

/** Texto del botón de confirmación en el diálogo de dejar de seguir. */
const UNFOLLOW_RE = /^(Dejar de seguir|Unfollow)$/i;

/** Texto del botón cuando NO sigues a la cuenta (o no hay sesión). */
const FOLLOW_RE = /^(Seguir|Follow|Seguir también|Follow back)$/i;

/**
 * Revisa todos los botones visibles de la página y devuelve los que
 * coinciden con `regex`, junto con los textos vistos para diagnóstico.
 *
 * ¿Por qué recorrer botones en vez de un solo locator de Playwright?
 * Porque el botón "Siguiendo" de Instagram no siempre es un <button>
 * normal: a veces es un <div role="button">, a veces su nombre está en
 * el aria-label y no en el texto visible, y a veces trae el ícono de
 * flecha pegado. Recorrer los botones visibles y comparar texto y
 * aria-label ya limpios (matchesButtonLabel en lib.js) cubre esos casos.
 *
 * `scope` limita la búsqueda: por defecto toda la página; para el
 * diálogo de confirmación se pasa '[role="dialog"]' y solo se buscan
 * botones dentro de ese diálogo.
 */
async function scanButtons(page, regex, scope = '') {
    const candidates = page.locator(
        `${scope} button:visible, ${scope} div[role="button"]:visible`.trim()
    );
    const count = await candidates.count();
    const seenTexts = [];

    for (let i = 0; i < count; i++) {
        const el = candidates.nth(i);
        // Si un botón desaparece mientras lo revisamos, se ignora y se
        // sigue con el siguiente en vez de tronar todo el escaneo.
        const text = await el.innerText().catch(() => '');
        const label = await el.getAttribute('aria-label').catch(() => '');
        const shown = normalizeButtonText(text) || normalizeButtonText(label);
        if (shown && !seenTexts.includes(shown)) seenTexts.push(shown);
        if (matchesButtonLabel(text, label, regex)) {
            return { button: el, seenTexts };
        }
    }
    return { button: null, seenTexts };
}

/**
 * Busca un botón reintentando durante `timeoutMs`, porque el perfil
 * puede tardar en terminar de pintar sus botones después de cargar.
 * Devuelve el botón encontrado o null si nunca apareció, junto con los
 * textos de botones vistos en el último intento (para el diagnóstico).
 */
async function findButton(page, regex, { scope = '', timeoutMs = 10000 } = {}) {
    const deadline = Date.now() + timeoutMs;
    let seenTexts = [];
    while (true) {
        const result = await scanButtons(page, regex, scope);
        seenTexts = result.seenTexts;
        if (result.button) return result;
        if (Date.now() >= deadline) return { button: null, seenTexts };
        await sleep(500);
    }
}

/** Resume los botones vistos para incluirlos en un mensaje de error. */
function describeSeenButtons(seenTexts) {
    if (seenTexts.length === 0) return 'no se vio ningún botón con texto';
    const shown = seenTexts.slice(0, 12).map((t) => `"${t.slice(0, 40)}"`);
    return `botones vistos: ${shown.join(', ')}`;
}

/**
 * Deja de seguir a UN usuario haciendo los mismos clics que harías tú:
 *   1. Abre su perfil y espera a que termine de cargar.
 *   2. Clic en el botón "Siguiendo".
 *   3. Clic en "Dejar de seguir" en el diálogo que se abre.
 *   4. Verifica que el botón ya no diga "Siguiendo".
 *
 * No hay API oficial para dejar de seguir, por eso se usa la interfaz.
 * Si un botón no aparece, el error incluye qué botones SÍ se vieron en
 * la página: con eso se distingue si ya no sigues a la cuenta (se ve
 * "Seguir"), si no hay sesión, o si Instagram cambió su interfaz.
 */
async function unfollowByUi(page, { username }) {
    await page.goto(`https://www.instagram.com/${username}/`, {
        waitUntil: 'domcontentloaded',
    });
    // Si la sesión caducó a mitad del proceso, se detiene todo.
    assertLoggedIn(page);

    // Esperar a que la red se calme (máximo 6 segundos) para que el
    // encabezado del perfil ya tenga sus botones pintados. Si Instagram
    // sigue cargando cosas en segundo plano, no importa: findButton
    // reintenta por su cuenta hasta 10 segundos.
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});

    const { button: followingBtn, seenTexts } = await findButton(page, FOLLOWING_RE);
    if (!followingBtn) {
        // Diagnóstico: si se ve el botón "Seguir", lo más probable es
        // que ya no sigues a esta cuenta o que la sesión guardada es de
        // otra cuenta. Si no, Instagram pudo cambiar su interfaz.
        const followsAlready = seenTexts.some((t) => FOLLOW_RE.test(t));
        const pista = followsAlready
            ? 'Se ve el botón "Seguir": parece que ya no sigues a esta cuenta o la sesión guardada es de otra cuenta. Refresca con npm run fetch y revisa tu sesión con npm run session.'
            : 'Puede que Instagram haya cambiado su interfaz o que el perfil no cargó completo.';
        throw new Error(
            `No se encontró el botón "Siguiendo" en @${username}. ${pista} (${describeSeenButtons(seenTexts)})`
        );
    }

    await followingBtn.scrollIntoViewIfNeeded().catch(() => {});
    await followingBtn.click();

    // El clic anterior abre un diálogo de confirmación. Primero se busca
    // el botón "Dejar de seguir" dentro del diálogo; si el diálogo no
    // usa role="dialog", se busca en toda la página como respaldo.
    let confirm = await findButton(page, UNFOLLOW_RE, {
        scope: '[role="dialog"]',
        timeoutMs: 5000,
    });
    if (!confirm.button) {
        confirm = await findButton(page, UNFOLLOW_RE, { timeoutMs: 3000 });
    }
    if (!confirm.button) {
        throw new Error(
            `No se encontró el botón de confirmación en @${username} (${describeSeenButtons(confirm.seenTexts)})`
        );
    }
    await confirm.button.scrollIntoViewIfNeeded().catch(() => {});
    await confirm.button.click();

    // Verificación final: el botón "Siguiendo" debe desaparecer (pasa a
    // decir "Seguir"). Se revisa varias veces durante 5 segundos en vez
    // de dormir un tiempo fijo y asumir que funcionó.
    const deadline = Date.now() + 5000;
    while (true) {
        const { button: stillFollowing } = await scanButtons(page, FOLLOWING_RE);
        if (!stillFollowing) return;
        if (Date.now() >= deadline) {
            throw new Error(`@${username} sigue apareciendo como seguido tras confirmar.`);
        }
        await sleep(500);
    }
}

/**
 * Arma el renglón que se imprime por usuario en --list, por ejemplo:
 *   @carlosbelcast (CARLOS BELCAST · verificada · no te sigue)
 * Los datos que no apliquen (sin nombre, no verificada) se omiten.
 */
function describe(user) {
    const extras = [
        user.full_name,
        user.is_verified ? 'verificada' : null,
        user.is_private ? 'privada' : null,
        user.follows_viewer ? 'te sigue' : 'no te sigue',
    ].filter(Boolean); // filter(Boolean) quita los null y textos vacíos
    return `@${user.username}${extras.length ? ` (${extras.join(' · ')})` : ''}`;
}

async function main() {
    // 1) Interpretar las banderas de la terminal (ver parseArgs en lib.js).
    const { limit, onlyNonFollowers, dryRun, headless, list, users } = parseArgs(
        process.argv.slice(2)
    );

    // 2) Leer el JSON que guardó fetch-unfollowers.js.
    //    Si el archivo no existe, el error te dirá que falta: corre
    //    primero `npm run fetch`.
    const parsed = JSON.parse(await fs.readFile(dataPath, 'utf8'));

    // 3) Elegir la lista de candidatos: todos los que sigues, o solo los
    //    que no te siguen si pusiste --only-non-followers.
    const { totalFollowing, candidates } = selectSourceList(parsed, onlyNonFollowers);

    // 4) Validar el --limit contra el total real de seguidos.
    validateLimit(limit, totalFollowing);

    // 5) Si pediste usuarios por nombre con --users, la cola es solo
    //    ellos. Si un nombre no está entre los candidatos, se detiene
    //    TODO con error: es mejor no procesar a nadie que dejar de
    //    seguir a medias por un error de dedo.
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

    // 6) Aplicar el límite al final, sobre la cola ya filtrada.
    //    slice(0, limit) = los primeros `limit` elementos.
    const queue = limit === null ? selected : selected.slice(0, limit);

    // 7a) Modo --list: imprimir y terminar. No se abre el navegador.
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

    // Aviso de seguridad: sin --only-non-followers y sin --users, la cola
    // incluye también a quien SÍ te sigue. Que no sea por accidente.
    if (!onlyNonFollowers && users.length === 0 && !dryRun) {
        console.warn('Aviso: sin --only-non-followers también dejarás de seguir a quien sí te sigue.');
    }
    if (queue.length === 0) return console.log('No hay usuarios para procesar.');

    // 7b) Modo --dry-run: imprimir la simulación y terminar.
    //     Tampoco se abre el navegador ni se toca tu cuenta.
    if (dryRun) {
        queue.forEach((user, i) =>
            console.log(`[${i + 1}/${queue.length}] @${user.username} -> DRY-RUN (simulado).`)
        );
        return;
    }

    // 7c) Proceso real: abrir el navegador y procesar la cola en orden.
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
                // Un usuario que falla no detiene a los demás: se cuenta
                // el error y se sigue con el siguiente de la cola.
                failed++;
                console.error(`${etiqueta} -> Error: ${err.message}`);
                // Excepción: si la sesión caducó, todos los demás van a
                // fallar igual. Se corta el proceso de una vez.
                if (err.message.includes('Sesión caducada')) break;
            }

            // Pausa aleatoria entre usuarios (no después del último),
            // para no hacer los unfollows a ritmo de robot.
            if (i < queue.length - 1) {
                const waitMs = randomDelayMs();
                console.log(`Pausa de ${(waitMs / 1000).toFixed(1)}s antes del siguiente...`);
                await sleep(waitMs);
            }
        }
    } finally {
        // Cerrar el navegador siempre, aunque algo haya fallado.
        await context.close();
    }
    console.log(`Resumen: ${done} dejados de seguir, ${failed} con error. Refresca con: npm run fetch`);
}

// Cualquier error de main() cae aquí: se imprime solo el mensaje y se
// termina con código de error 1.
main().catch((err) => {
    console.error('Error en unfollow.js:', err.message);
    process.exit(1);
});
