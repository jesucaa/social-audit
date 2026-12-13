/**
 * fetch-unfollowers.js — Paso 2 del flujo: descargar y comparar listas.
 *
 * Se corre con `npm run fetch` (o `npm run fetch -- --headless` para
 * hacerlo sin ventana visible, una vez guardada la sesión).
 *
 * Qué hace, en orden:
 *   1. Abre Instagram con tu sesión guardada.
 *   2. Lee tus seguidores y tus seguidos usando el mismo endpoint
 *      interno que usa la propia página web de Instagram. No existe
 *      una API oficial para estas listas, por eso se lee desde tu
 *      sesión local, como si tú abrieras la lista en el navegador.
 *   3. Compara ambas listas con computeFollowing() de lib.js.
 *   4. Guarda el resultado en data/instagram_unfollowers.json, que es
 *      el archivo que después lee unfollow.js.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { assertLoggedIn, computeFollowing, dataPath, parseArgs } from './lib.js';
import { launchContext } from './browser.js';

/**
 * Lee seguidores y seguidos ejecutando código DENTRO de la página.
 *
 * page.evaluate() toma la función que le pasas y la corre en el
 * navegador, no en Node. Eso importa porque ahí adentro sí existen
 * `document.cookie` y el `fetch` con tu sesión iniciada. Lo que la
 * función devuelve (las dos listas) regresa a Node como datos normales.
 *
 * Por eso dentro de evaluate se redefine `sleep`: el de lib.js vive en
 * Node y no existe dentro de la página.
 */
async function fetchListsInPage(page) {
    return page.evaluate(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

        // Lee una cookie por nombre. document.cookie es un solo texto
        // tipo "a=1; b=2; c=3"; este truco lo parte buscando "; nombre=".
        const getCookie = (name) =>
            `; ${document.cookie}`.split(`; ${name}=`)[1]?.split(';')[0] ?? null;

        // ds_user_id = tu ID numérico de Instagram.
        // csrftoken  = token de seguridad que Instagram exige en cada
        //              petición para comprobar que viene de su página.
        const userId = getCookie('ds_user_id');
        const csrfToken = getCookie('csrftoken');
        if (!userId || !csrfToken) throw new Error('No se encontraron cookies de sesión activa.');

        // Encabezados que la web de Instagram manda en sus peticiones.
        // Sin ellos, el endpoint responde error aunque tengas sesión.
        const headers = {
            'X-IG-App-ID': '936619743392459',
            'X-ASBD-ID': '359341',
            'X-CSRFToken': csrfToken,
            'X-Requested-With': 'XMLHttpRequest',
            Accept: '*/*',
        };

        /**
         * Descarga una lista completa ('followers' o 'following').
         *
         * Instagram no entrega la lista entera de golpe: la parte en
         * páginas de 50. Cada respuesta trae `next_max_id`, un "cursor"
         * que se manda en la siguiente petición para pedir la página
         * que sigue. Se repite hasta que ya no haya cursor o Instagram
         * diga has_more: false.
         */
        async function fetchAll(type) {
            const users = [];
            // Cursores ya vistos: si Instagram repite uno, se corta el
            // ciclo en vez de pedir la misma página para siempre.
            const seenCursors = new Set();
            let nextMaxId = null;

            while (true) {
                const url = new URL(`https://www.instagram.com/api/v1/friendships/${userId}/${type}/`);
                url.searchParams.set('count', '50');
                url.searchParams.set('search_surface', 'follow_list_page');
                if (nextMaxId) url.searchParams.set('max_id', nextMaxId);

                // credentials: 'same-origin' manda tus cookies de sesión.
                let res = await fetch(url, { credentials: 'same-origin', headers });

                // 429 = "demasiadas peticiones". Se espera 15 segundos y
                // se reintenta UNA vez; si sigue limitado, se detiene
                // todo en vez de seguir golpeando y arriesgar la cuenta.
                if (res.status === 429) {
                    await sleep(15000);
                    res = await fetch(url, { credentials: 'same-origin', headers });
                }
                if (!res.ok) throw new Error(`Error HTTP ${res.status} al leer ${type}`);

                const data = await res.json();
                for (const u of data.users ?? []) {
                    // Se guardan solo los campos que el proyecto usa.
                    users.push({
                        id: String(u.pk_id ?? u.pk),
                        username: u.username,
                        full_name: u.full_name ?? '',
                        is_verified: Boolean(u.is_verified),
                        is_private: Boolean(u.is_private),
                    });
                }

                // ¿Ya no hay más páginas? Se termina.
                if (!data.next_max_id || data.has_more === false) break;
                // ¿Cursor repetido? Se termina para no ciclar infinito.
                if (seenCursors.has(data.next_max_id)) break;
                seenCursors.add(data.next_max_id);
                nextMaxId = data.next_max_id;

                // Pausa corta y variable entre páginas, como haría una
                // persona revisando la lista, para no disparar límites.
                await sleep(1200 + Math.floor(Math.random() * 800));
            }
            return users;
        }

        // Primero seguidores, luego seguidos, en ese orden.
        return {
            followers: await fetchAll('followers'),
            following: await fetchAll('following'),
        };
    });
}

async function main() {
    // De las banderas, este script solo usa --headless.
    // process.argv.slice(2) = las palabras que escribiste después del
    // nombre del script (argv[0] es node y argv[1] es este archivo).
    const { headless } = parseArgs(process.argv.slice(2));
    const { context, page } = await launchContext({ headless });

    try {
        await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });
        // Si la sesión caducó, aquí se detiene con un mensaje claro.
        assertLoggedIn(page);

        console.log('Extrayendo seguidores y seguidos...');
        const { followers, following } = await fetchListsInPage(page);

        // computeFollowing compara las listas (ver lib.js). Se agrega
        // fetched_at para saber qué tan vieja es la información guardada.
        const data = { fetched_at: new Date().toISOString(), ...computeFollowing(followers, following) };

        // mkdir con recursive crea data/ si aún no existe, sin error si
        // ya existía. El JSON se guarda con sangría de 2 espacios para
        // que puedas abrirlo y leerlo tú mismo.
        await fs.mkdir(path.dirname(dataPath), { recursive: true });
        await fs.writeFile(dataPath, JSON.stringify(data, null, 2), 'utf8');

        console.log(
            `Listo: ${data.following_count} seguidos | ${data.unfollowers.length} no te siguen -> ${dataPath}`
        );
        console.log('Para ver quiénes no te siguen: npm run unfollow -- --only-non-followers --list');
    } finally {
        // finally = esto se ejecuta siempre, salga bien o mal, para no
        // dejar el navegador abierto colgando.
        await context.close();
    }
}

// Cualquier error de main() cae aquí: se imprime solo el mensaje (sin
// el rastro técnico completo) y se termina con código de error 1.
main().catch((err) => {
    console.error('Error en fetch-unfollowers.js:', err.message);
    process.exit(1);
});
