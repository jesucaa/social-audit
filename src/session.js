import { chromium } from 'playwright';
import path from 'node:path';

// Carpeta local donde se guardan las cookies y el perfil persistente.
const userDataDir = path.resolve('data/user-data');

async function main() {
    const context = await chromium.launchPersistentContext(userDataDir, {
        headless: false, // Visible para poder loguearte y resolver códigos 2FA a mano.
        viewport: { width: 1280, height: 800 },
    });

    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto('https://www.instagram.com/', {
        waitUntil: 'domcontentloaded',
    });

    console.log('Inicia sesión manualmente y cierra la ventana al terminar.');

    // timeout: 0 evita que cancele por tiempo mientras ingresas el código.
    await context.waitForEvent('close', { timeout: 0 });
}

main().catch((err) => {
    console.error('Error en session.js:', err);
    process.exit(1);
});