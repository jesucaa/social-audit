import { launchContext } from './browser.js';

async function main() {
    // Visible para poder loguearte y resolver códigos 2FA a mano.
    const { context, page } = await launchContext();
    await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });

    console.log('Inicia sesión manualmente y cierra la ventana al terminar.');
    // timeout: 0 evita que cancele por tiempo mientras ingresas el código.
    await context.waitForEvent('close', { timeout: 0 });
}

main().catch((err) => {
    console.error('Error en session.js:', err);
    process.exit(1);
});
