import path from 'node:path';

export const userDataDir = path.resolve('data/user-data');
export const dataPath = path.resolve('data/instagram_unfollowers.json');

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const randomDelayMs = (minMs = 3500, maxMs = 6500) =>
    minMs + Math.floor(Math.random() * (maxMs - minMs + 1));

export function assertLoggedIn(page) {
    if (page.url().includes('/accounts/login')) {
        throw new Error('Sesión caducada. Ejecuta primero: npm run session');
    }
}

/** Lógica pura y testeable: seguidos marcados según si te siguen de vuelta. */
export function computeFollowing(followers, following) {
    const followerIds = new Set(followers.map((u) => String(u.pk_id ?? u.pk ?? u.id)));
    const seen = new Set();
    const mapped = [];

    for (const u of following) {
        const id = String(u.pk_id ?? u.pk ?? u.id);
        if (!u.username || seen.has(id)) continue;
        seen.add(id);
        mapped.push({
            id,
            username: u.username,
            full_name: u.full_name ?? '',
            is_verified: Boolean(u.is_verified),
            is_private: Boolean(u.is_private),
            follows_viewer: followerIds.has(id),
        });
    }

    return {
        following_count: mapped.length,
        followers_count: followerIds.size,
        unfollowers: mapped.filter((u) => !u.follows_viewer),
        following: mapped,
    };
}

export function parseArgs(argv) {
    const args = { limit: null, onlyNonFollowers: false, dryRun: false, headless: false };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--dry-run') args.dryRun = true;
        else if (arg === '--only-non-followers') args.onlyNonFollowers = true;
        else if (arg === '--headless') args.headless = true;
        else if (arg === '--limit') args.limit = Number(argv[++i]);
        else if (arg.startsWith('--limit=')) args.limit = Number(arg.slice('--limit='.length));
        else throw new Error(`Argumento no reconocido: ${arg}`);
    }

    return args;
}

export function validateLimit(limit, totalFollowing) {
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

export function selectSourceList(parsed, onlyNonFollowers) {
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

    return {
        totalFollowing:
            typeof parsed?.following_count === 'number'
                ? parsed.following_count
                : (allFollowing ?? unfollowers).length,
        candidates: onlyNonFollowers
            ? (unfollowers ?? allFollowing.filter((u) => !u.follows_viewer))
            : (allFollowing ?? unfollowers),
    };
}
