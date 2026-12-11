import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';

const userDataDir = path.resolve('data/user-data');
const outputPath = path.resolve('data/instagram_unfollowers.json');

async function extractFollowDataInPage(page) {
    return page.evaluate(async () => {
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

        const getCookie = (name) => {
            const parts = `; ${document.cookie}`.split(`; ${name}=`);
            return parts.length === 2 ? parts.pop().split(';').shift() : null;
        };

        const userId = getCookie('ds_user_id');
        const csrfToken = getCookie('csrftoken');
        if (!userId || !csrfToken) {
            throw new Error('No se encontraron cookies de sesión activa.');
        }

        const headers = {
            'X-IG-App-ID': '936619743392459',
            'X-ASBD-ID': '359341',
            'X-CSRFToken': csrfToken,
            'X-Requested-With': 'XMLHttpRequest',
            Accept: '*/*',
        };

        async function fetchAll(type) {
            const users = [];
            let nextMaxId = null;

            while (true) {
                const url = new URL(`https://www.instagram.com/api/v1/friendships/${userId}/${type}/`);
                url.searchParams.set('count', '50');
                url.searchParams.set('search_surface', 'follow_list_page');
                if (nextMaxId) url.searchParams.set('max_id', nextMaxId);

                const res = await fetch(url.toString(), {
                    credentials: 'same-origin',
                    headers,
                });

                if (!res.ok) {
                    throw new Error(`Error HTTP ${res.status} al leer ${type}`);
                }

                const data = await res.json();
                users.push(...(data.users ?? []));

                if (!data.next_max_id || data.has_more === false) break;
                nextMaxId = data.next_max_id;

                // Pausa entre páginas para reducir riesgo de límite de peticiones.
                await sleep(1200 + Math.floor(Math.random() * 800));
            }

            return users;
        }

        const followers = await fetchAll('followers');
        const followerIds = new Set(followers.map((u) => String(u.pk_id ?? u.pk)));

        const following = await fetchAll('following');

        // Guardamos todos los seguidos con follows_viewer para filtrar opcionalmente después.
        const followingMapped = following.map((u) => {
            const id = String(u.pk_id ?? u.pk);
            return {
                id,
                username: u.username,
                full_name: u.full_name ?? '',
                is_verified: Boolean(u.is_verified),
                is_private: Boolean(u.is_private),
                follows_viewer: followerIds.has(id),
            };
        });

        return {
            following_count: followingMapped.length,
            followers_count: followers.length,
            unfollowers: followingMapped.filter((u) => !u.follows_viewer),
            following: followingMapped,
        };
    });
}

async function main() {
    const context = await chromium.launchPersistentContext(userDataDir, {
        headless: false,
        viewport: { width: 1280, height: 800 },
    });

    try {
        const page = context.pages()[0] ?? (await context.newPage());
        await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });

        if (page.url().includes('/accounts/login')) {
            throw new Error('Sesión caducada. Ejecuta primero: node src/session.js');
        }

        console.log('Extrayendo seguidores y seguidos...');
        const data = await extractFollowDataInPage(page);

        await fs.mkdir(path.dirname(outputPath), { recursive: true });
        await fs.writeFile(outputPath, JSON.stringify(data, null, 2), 'utf8');

        console.log(
            `Listo: ${data.following_count} seguidos | ${data.unfollowers.length} no te siguen -> ${outputPath}`
        );
    } finally {
        await context.close();
    }
}

main().catch((err) => {
    console.error('Error en fetch-unfollowers.js:', err);
    process.exit(1);
});