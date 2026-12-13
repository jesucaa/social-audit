/**
 * browser.js — Una sola forma de abrir el navegador para todo el proyecto.
 *
 * Antes cada script abría Chromium a su manera y el código se repetía.
 * Ahora session.js, fetch-unfollowers.js y unfollow.js llaman a
 * launchContext() y reciben el navegador ya listo.
 */

import { chromium } from 'playwright';
import { userDataDir } from './lib.js';

/**
 * Abre Chromium con un perfil persistente y devuelve { context, page }.
 *
 * - "Perfil persistente" (launchPersistentContext) significa que el
 *   navegador guarda cookies y sesión en la carpeta `data/user-data/`
 *   (userDataDir). Por eso inicias sesión una vez con `npm run session`
 *   y los demás scripts ya entran logueados, sin guardar tu contraseña
 *   en ningún archivo del proyecto.
 * - `headless: true` abre el navegador SIN ventana visible, en segundo
 *   plano. Solo conviene cuando la sesión ya está guardada; si Instagram
 *   pide login, código o captcha, sin ventana no puedes resolverlo.
 * - `context` es la sesión completa del navegador (hay que cerrarla con
 *   context.close() al terminar) y `page` es la pestaña donde se trabaja.
 */
export async function launchContext({ headless = false } = {}) {
    const context = await chromium.launchPersistentContext(userDataDir, {
        headless,
        // Tamaño de ventana fijo, como una laptop normal, para que la
        // página de Instagram se comporte igual en cada corrida.
        viewport: { width: 1280, height: 800 },
    });
    // El perfil persistente ya trae una pestaña abierta; si no, se crea.
    const page = context.pages()[0] ?? (await context.newPage());
    return { context, page };
}
