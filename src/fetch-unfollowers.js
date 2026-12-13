import fs from 'node:fs/promises';
import path from 'node:path';
import { assertLoggedIn, computeFollowing, dataPath, parseArgs } from './lib.js';
import { launchContext } from './browser.js';

/**
 * Lee seguidores/seguidos con el endpoint interno que usa la propia web de
 * Instagram, desde la sesión ya iniciada. No hay API oficial para estas listas.
 */
async function fetchListsInPage(page) {
    return page.evaluate(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const getCookie = (name) =>
            `; ${document.cookie}`.split(`; ${name}=`)[1]?.split(';')[0] ?? null;

        const userId = getCookie('ds_user_id');
        const csrfToken = getCookie('csrftoken');
        if (!userId || !csrfToken) throw new Error('No se encontraron cookies de sesión activa.');

        const headers = {
            'X-IG-App-ID': '936619743392459',
            'X-ASBD-ID': '359341',
            'X-CSRFToken': csrfToken,
            'X-Requested-With': 'XMLHttpRequest',
            Accept: '*/*',
        };

        async function fetchAll(type) {
            const users = [];
            const seenCursors = new Set();
            let nextMaxId = null;

            while (true) {
                const url = new URL(`https://www.instagram.com/api/v1/friendships/${userId}/${type}/`);
                url.searchParams.set('count', '50');
                url.searchParams.set('search_surface', 'follow_list_page');
                if (nextMaxId) url.searchParams.set('max_id', nextMaxId);

                let res = await fetch(url, { credentials: 'same-origin', headers });
                if (res.status === 429) {
                    // Un solo reintento con espera; si sigue limitado, se detiene.
                    await sleep(15000);
                    res = await fetch(url, { credentials: 'same-origin', headers });
                }
                if (!res.ok) throw new Error(`Error HTTP ${res.status} al leer ${type}`);

                const data = await res.json();
                for (const u of data.users ?? []) {
                    users.push({
                        id: String(u.pk_id ?? u.pk),
                        username: u.username,
                        full_name: u.full_name ?? '',
                        is_verified: Boolean(u.is_verified),
                        is_private: Boolean(u.is_private),
                    });
                }

                if (!data.next_max_id || data.has_more === false) break;
                if (seenCursors.has(data.next_max_id)) break; // cursor repetido: evita bucle infinito
                seenCursors.add(data.next_max_id);
                nextMaxId = data.next_max_id;

                await sleep(1200 + Math.floor(Math.random() * 800));
            }
            return users;
        }

        return {
            followers: await fetchAll('followers'),
            following: await fetchAll('following'),
        };
    });
}

async function main() {
    const { headless } = parseArgs(process.argv.slice(2));
    const { context, page } = await launchContext({ headless });

    try {
        await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });
        assertLoggedIn(page);

        console.log('Extrayendo seguidores y seguidos...');
        const { followers, following } = await fetchListsInPage(page);
        const data = { fetched_at: new Date().toISOString(), ...computeFollowing(followers, following) };

        await fs.mkdir(path.dirname(dataPath), { recursive: true });
        await fs.writeFile(dataPath, JSON.stringify(data, null, 2), 'utf8');
        console.log(
            `Listo: ${data.following_count} seguidos | ${data.unfollowers.length} no te siguen -> ${dataPath}`
        );
        console.log('Para ver quiénes no te siguen: npm run unfollow -- --only-non-followers --list');
    } finally {
        await context.close();
    }
}

main().catch((err) => {
    console.error('Error en fetch-unfollowers.js:', err.message);
    process.exit(1);
});
