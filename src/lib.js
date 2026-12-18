/**
 * lib.js — Lógica compartida y pura del proyecto.
 *
 * "Pura" significa que estas funciones no abren el navegador, no leen
 * archivos y no tocan Instagram: solo reciben datos, calculan y devuelven
 * datos. Por eso se pueden probar con `npm test` sin sesión ni navegador.
 *
 * Los tres scripts usan este archivo:
 *   - session.js          (iniciar sesión a mano, una vez)
 *   - fetch-unfollowers.js (descargar seguidores/seguidos a un JSON)
 *   - unfollow.js          (listar, simular o dejar de seguir)
 *
 * Flujo de datos general:
 *   Instagram -> fetch-unfollowers.js -> data/instagram_unfollowers.json
 *             -> unfollow.js lee ese JSON y arma la cola de usuarios.
 */

import path from 'node:path';

/**
 * Carpeta donde Chromium guarda tu sesión de Instagram (cookies, etc.).
 * Es un perfil persistente: inicias sesión una vez con `npm run session`
 * y los demás scripts reutilizan esa sesión sin pedirte la contraseña.
 * `path.resolve` convierte la ruta relativa en absoluta según la carpeta
 * desde donde corres el comando (debe ser la raíz del proyecto).
 */
export const userDataDir = path.resolve('data/user-data');

/**
 * Archivo JSON donde fetch-unfollowers.js guarda las listas ya comparadas
 * y de donde unfollow.js las lee. Toda la carpeta `data/` está en
 * `.gitignore`: tu sesión y tus listas nunca se suben a GitHub.
 */
export const dataPath = path.resolve('data/instagram_unfollowers.json');

/** Espera `ms` milisegundos. Se usa para pausar entre acciones. */
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Devuelve una pausa aleatoria entre minMs y maxMs (por defecto 3.5 a 6.5
 * segundos). Entre cada unfollow se espera un tiempo distinto para no
 * hacer las acciones a ritmo de robot, que es lo que Instagram castiga.
 */
export const randomDelayMs = (minMs = 3500, maxMs = 6500) =>
    minMs + Math.floor(Math.random() * (maxMs - minMs + 1));

/**
 * Revisa que la sesión siga viva. Si Instagram redirigió a la página de
 * login, la sesión caducó: se lanza un error claro en vez de seguir
 * intentando acciones que van a fallar una por una.
 * Recibe `page`, la pestaña de Playwright que está abierta.
 */
export function assertLoggedIn(page) {
    if (page.url().includes('/accounts/login')) {
        throw new Error('Sesión caducada. Ejecuta primero: npm run session');
    }
}

/**
 * Limpia el texto de un botón para poder compararlo: quita espacios al
 * inicio/final y convierte saltos de línea y espacios repetidos en un
 * solo espacio. El texto visible de Instagram a veces trae el ícono de
 * flecha o saltos que harían fallar una comparación exacta.
 */
export function normalizeButtonText(text) {
    return String(text ?? '')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Dice si un botón es el que buscamos, revisando su texto visible y su
 * aria-label (el nombre accesible que Instagram pone para lectores de
 * pantalla). A veces el texto visible viene vacío y el nombre real
 * está solo en el aria-label, o al revés; por eso se revisan los dos.
 * `regex` debe venir anclada (^...$) para no confundir, por ejemplo,
 * "Seguir" con "Siguiendo".
 */
export function matchesButtonLabel(text, ariaLabel, regex) {
    return regex.test(normalizeButtonText(text)) || regex.test(normalizeButtonText(ariaLabel));
}

/**
 * El corazón del proyecto: compara seguidores contra seguidos.
 *
 * Recibe dos arreglos de usuarios tal como vienen de Instagram:
 *   followers = cuentas que te siguen
 *   following = cuentas que tú sigues
 *
 * La comparación se hace por ID numérico, no por nombre, porque el
 * nombre de usuario puede cambiar pero el ID no. Instagram a veces manda
 * el ID como `pk_id`, a veces como `pk` y en las pruebas como `id`;
 * por eso se prueban los tres campos y se convierte a texto (String)
 * para comparar siempre el mismo tipo.
 *
 * Devuelve un objeto con:
 *   following_count = cuántas cuentas sigues (sin duplicados)
 *   followers_count = cuántas cuentas te siguen
 *   unfollowers     = los que sigues y NO te siguen de vuelta
 *   following       = todos los que sigues, cada uno marcado con
 *                     `follows_viewer: true/false` (te sigue o no)
 */
export function computeFollowing(followers, following) {
    // Set = conjunto sin duplicados; buscar en un Set es instantáneo.
    // Aquí guardamos solo los IDs de quienes te siguen.
    const followerIds = new Set(followers.map((u) => String(u.pk_id ?? u.pk ?? u.id)));

    // `seen` recuerda qué seguidos ya procesamos: la paginación de
    // Instagram a veces repite usuarios entre página y página.
    const seen = new Set();
    const mapped = [];

    for (const u of following) {
        const id = String(u.pk_id ?? u.pk ?? u.id);
        // Sin nombre de usuario no se puede abrir su perfil: se descarta.
        // Si ya lo vimos (duplicado de paginación), también se salta.
        if (!u.username || seen.has(id)) continue;
        seen.add(id);

        // Guardamos solo los campos que el proyecto necesita, ya limpios:
        // textos con valor por defecto y booleanos de verdad (true/false).
        mapped.push({
            id,
            username: u.username,
            full_name: u.full_name ?? '',
            is_verified: Boolean(u.is_verified),
            is_private: Boolean(u.is_private),
            // La pregunta clave: ¿este ID está entre mis seguidores?
            follows_viewer: followerIds.has(id),
        });
    }

    return {
        following_count: mapped.length,
        followers_count: followerIds.size,
        // filter se queda solo con los que NO te siguen de vuelta.
        unfollowers: mapped.filter((u) => !u.follows_viewer),
        following: mapped,
    };
}

/**
 * Normaliza la lista de usuarios de la bandera --users.
 *
 * Acepta texto como "@Ana, beto,ANA" y devuelve ['ana', 'beto']:
 *   - separa por comas
 *   - quita espacios y el "@" inicial de cada nombre
 *   - pasa todo a minúsculas (Instagram no distingue mayúsculas)
 *   - elimina duplicados y pedazos vacíos (ej. una coma al final)
 *
 * Si no queda ningún usuario, lanza error: --users sin nombres casi
 * seguro es un error al escribir el comando, y es mejor detenerse.
 */
export function parseUsers(value) {
    const users = [
        ...new Set(
            String(value ?? '')
                .split(',')
                .map((u) => u.trim().replace(/^@/, '').toLowerCase())
                .filter(Boolean)
        ),
    ];
    if (users.length === 0) {
        throw new Error('La bandera --users necesita al menos un usuario, ej. --users ana,beto');
    }
    return users;
}

/**
 * Interpreta las banderas que escribes en la terminal.
 *
 * `argv` es el arreglo de palabras después del nombre del script.
 * Ejemplo: en `npm run unfollow -- --users ana, beto --dry-run`,
 * argv llega como ['--users', 'ana,', 'beto', '--dry-run'].
 *
 * Ojo con el espacio después de la coma: la terminal separa por
 * espacios, así que "ana, beto" llega en DOS pedazos ('ana,' y 'beto'),
 * mientras que "ana,beto" llega en uno solo. Para que ambas formas
 * funcionen, al leer --users se siguen consumiendo las palabras
 * siguientes mientras no empiecen con '--' (eso sería otra bandera),
 * y se unen con comas antes de normalizar con parseUsers.
 *
 * Devuelve un objeto con todas las opciones y sus valores por defecto:
 *   limit            = null (sin límite) o el número de --limit
 *   onlyNonFollowers = true si pusiste --only-non-followers
 *   dryRun           = true si pusiste --dry-run (simular)
 *   headless         = true si pusiste --headless (navegador invisible)
 *   list             = true si pusiste --list (solo mostrar la lista)
 *   users            = [] o los nombres de --users ya normalizados
 *
 * Cualquier bandera desconocida lanza error a propósito: si escribes
 * mal una opción, es mejor que el programa se detenga a que ignore tu
 * intención y haga otra cosa.
 */
export function parseArgs(argv) {
    const args = {
        limit: null,
        onlyNonFollowers: false,
        dryRun: false,
        headless: false,
        list: false,
        users: [],
    };

    // Junta los pedazos de --users: el valor inicial más las palabras
    // siguientes que no sean otra bandera. Así funcionan igual
    // "--users ana,beto", "--users ana, beto" y "--users ana beto".
    // `i` avanza dentro de esta función y se devuelve ya actualizado.
    const readUsers = (firstValue, i) => {
        const parts = firstValue === undefined ? [] : [firstValue];
        while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
            parts.push(argv[++i]);
        }
        return { users: parseUsers(parts.join(',')), nextIndex: i };
    };

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--dry-run') args.dryRun = true;
        else if (arg === '--only-non-followers') args.onlyNonFollowers = true;
        else if (arg === '--headless') args.headless = true;
        else if (arg === '--list') args.list = true;
        // --limit 15 (valor en la siguiente palabra)
        else if (arg === '--limit') args.limit = Number(argv[++i]);
        // --limit=15 (valor pegado con "=")
        else if (arg.startsWith('--limit=')) args.limit = Number(arg.slice('--limit='.length));
        // --users ana,beto  /  --users ana, beto  /  --users ana beto
        else if (arg === '--users') {
            const result = readUsers(argv[++i], i);
            args.users = result.users;
            i = result.nextIndex;
        }
        // --users=ana,beto  /  --users=ana, beto
        else if (arg.startsWith('--users=')) {
            const result = readUsers(arg.slice('--users='.length), i);
            args.users = result.users;
            i = result.nextIndex;
        } else throw new Error(`Argumento no reconocido: ${arg}`);
    }

    return args;
}

/**
 * Elige de los candidatos solo los usuarios pedidos con --users.
 *
 * `candidates` es la lista que salió de selectSourceList (todos los que
 * sigues, o solo los que no te siguen si usaste --only-non-followers) y
 * `users` son los nombres ya normalizados por parseUsers.
 *
 * Devuelve { queue, missing }:
 *   queue   = los usuarios encontrados, en el orden que los pediste
 *   missing = nombres que NO están entre los candidatos (error de dedo,
 *             o cuentas que sí te siguen y filtraste con
 *             --only-non-followers)
 *
 * Quien llama decide qué hacer con `missing`; unfollow.js se detiene
 * con error para no procesar a medias sin avisar.
 */
export function selectUsers(candidates, users) {
    // Map = diccionario nombre -> usuario, para buscar cada nombre al
    // instante en vez de recorrer toda la lista por cada uno.
    const byUsername = new Map(candidates.map((u) => [u.username.toLowerCase(), u]));
    const queue = [];
    const missing = [];
    for (const username of users) {
        const found = byUsername.get(username);
        if (found) queue.push(found);
        else missing.push(username);
    }
    return { queue, missing };
}

/**
 * Valida el --limit antes de hacer nada.
 * Sin límite (null) no hay nada que validar. Con límite, debe ser un
 * entero mayor o igual a 0 y no puede superar el total de cuentas que
 * sigues: pedir más de lo que existe casi seguro es un error al
 * escribir, y se avisa en vez de procesar "lo que haya".
 */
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

/**
 * Funciones para la interfaz gráfica (app.js).
 *
 * isUsername: valida que un texto sea un nombre de usuario de Instagram
 * (letras, números, punto y guion bajo, máximo 30). La app lo usa antes
 * de pasar nombres a unfollow.js, para que nadie cuele una bandera como
 * "--headless" haciéndola pasar por usuario.
 */
export const isUsername = (u) => typeof u === 'string' && /^[a-z0-9._]{1,30}$/i.test(u);

/** Parte una lista en tandas de `size`: chunk([1,2,3], 2) -> [[1,2],[3]]. */
export function chunk(items, size) {
    const out = [];
    for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
    return out;
}

/**
 * Lee un renglón de progreso de unfollow.js, por ejemplo:
 *   "[2/30] @ana -> Dejado de seguir."  -> { username: 'ana', ok: true, error: null }
 *   "[3/30] @beto -> Error: No se ..."  -> { username: 'beto', ok: false, error: 'No se ...' }
 * Cualquier otro renglón devuelve null.
 */
export function parseUnfollowLine(line) {
    const m = /^\[\d+\/\d+\] @(\S+) -> (?:Dejado de seguir\.|Error: (.*))$/.exec(String(line).trim());
    return m ? { username: m[1], ok: m[2] === undefined, error: m[2] ?? null } : null;
}

/**
 * Decide de qué lista salen los candidatos a dejar de seguir.
 *
 * `parsed` es el contenido ya leído de data/instagram_unfollowers.json.
 * El formato actual es un objeto { following, unfollowers, ... } que
 * guarda fetch-unfollowers.js; también se acepta el formato viejo de
 * un arreglo simple de usuarios, por compatibilidad.
 *
 * Si `onlyNonFollowers` es true, los candidatos son solo los que no te
 * siguen de vuelta; si es false, son todas las cuentas que sigues.
 *
 * Devuelve { totalFollowing, candidates }:
 *   totalFollowing = total de cuentas que sigues (para validar --limit)
 *   candidates     = la lista de la que saldrá la cola final
 *
 * Si el JSON no tiene ninguna de las listas esperadas, lanza error:
 * probablemente el archivo está corrupto o es de otra versión, y toca
 * regenerarlo con `npm run fetch`.
 */
export function selectSourceList(parsed, onlyNonFollowers) {
    // Formato viejo: el JSON era directamente un arreglo de usuarios.
    if (Array.isArray(parsed)) {
        return {
            totalFollowing: parsed.length,
            candidates: onlyNonFollowers
                ? parsed.filter((u) => u.follows_viewer !== true)
                : parsed,
        };
    }

    // Formato actual: objeto con las listas `following` y `unfollowers`.
    // Si alguna no es un arreglo, se trata como ausente (null).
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
        // Con --only-non-followers se prefiere la lista `unfollowers` ya
        // calculada; si no viniera, se filtra `following` al momento.
        // Sin esa bandera, candidatos = todos los que sigues.
        candidates: onlyNonFollowers
            ? (unfollowers ?? allFollowing.filter((u) => !u.follows_viewer))
            : (allFollowing ?? unfollowers),
    };
}
