# Social Audit

> Herramienta en Node.js y Playwright para consultar seguidores y seguidos de Instagram y gestionar acciones de dejar de seguir desde una sesión persistente local.

---

## Instalación

1. Clona o descarga el repositorio y entra a la carpeta del proyecto:

```bash
git clone <url-del-repositorio>
cd social-audit
```

2. Instala las dependencias de Node.js (incluyendo Playwright):

```bash
npm install
```

3. Instala el navegador Chromium requerido por Playwright (si aún no está instalado en el sistema):

```bash
npx playwright install chromium
```

4. Crea la carpeta local de datos y sesión si aún no existe:

```bash
mkdir -p data/user-data
```

> Nota: toda la carpeta `data/` (incluyendo `data/user-data/` y `data/instagram_unfollowers.json`) se genera de forma local y está ignorada por completo en `.gitignore` para no exponer sesiones ni listas personales ni causar conflictos en el repositorio.

---

## Uso

### 1. Iniciar y guardar sesión
Ejecuta el script de sesión para abrir Chromium con un perfil persistente (`data/user-data/`):

```bash
npm run session
```

Inicia sesión manualmente en Instagram (incluyendo el código de verificación en dos pasos si lo solicita) y cierra la ventana al terminar. La sesión queda guardada para las siguientes ejecuciones.

### 2. Extraer o refrescar las listas de usuarios
Para generar o actualizar `data/instagram_unfollowers.json` con la información más reciente de tu cuenta:

```bash
npm run fetch
```

Vuelve a ejecutar este comando después de realizar limpiezas o cada vez que quieras refrescar tus listas de seguidores, seguidos y no-seguidores.

### 3. Dejar de seguir (`src/unfollow.js`)
El script lee `data/instagram_unfollowers.json` y admite banderas opcionales:

* `--dry-run`: simula el proceso sin dejar de seguir a nadie y sin abrir el navegador.
* `--headless`: ejecuta sin ventana visible (también válido en `npm run fetch -- --headless`), una vez guardada la sesión.
* `--only-non-followers`: filtra únicamente a quienes no te siguen de vuelta; si no se indica, considera toda la lista cargada.
* `--limit <n>`: procesa como máximo `<n>` cuentas. Valida que sea un número entero mayor o igual a `0` y que no supere el total de cuentas que sigues (`following_count`); si se excede, lanza error.

---

## Ejemplos de prueba con `--dry-run`

```bash
# Simular dejar de seguir a 15 cuentas que no te siguen
npm run unfollow -- --only-non-followers --limit 15 --dry-run

# Simular dejar de seguir a 20 cuentas de toda la lista (sin filtrar por no-seguidores)
npm run unfollow -- --limit 20 --dry-run

# Simular todos los candidatos disponibles sin límite fijo
npm run unfollow -- --only-non-followers --dry-run

# Verificar la validación de error al superar el total de cuentas seguidas
npm run unfollow -- --limit 999999 --dry-run
```

---

## Proceso real (sin `--dry-run`)

Una vez que hayas revisado la simulación con `--dry-run`, omite `--dry-run` para ejecutar la acción real en Instagram. Se recomienda trabajar en lotes moderados con `--limit` y refrescar el JSON al terminar:

```bash
# 1. Dejar de seguir una cantidad exacta de cuentas seguidas en un lote moderado (ej. 20 cuentas)
npm run unfollow -- --limit 20

# 2. Lote moderado sobre cuentas que no te siguen (ej. 15 cuentas)
npm run unfollow -- --only-non-followers --limit 15

# 3. Dejar de seguir a todos los no-seguidores sin límite fijo (ideal si tu lista es corta)
npm run unfollow -- --only-non-followers

# 4. Refrescar las listas en data/instagram_unfollowers.json tras el cambio
npm run fetch
```

> Recomendación: haz los procesos reales en lotes moderados (por ejemplo, de **15 a 30 cuentas por tanda**, dejando descansar unos minutos entre tandas) en lugar de vaciar listas grandes de golpe, para evitar límites o bloqueos temporales en tu cuenta.

---

## Limpiar datos y cambiar de cuenta

Para borrar la sesión actual y los datos generados y dejar el proyecto listo para otra cuenta o persona:

```bash
rm -rf data
mkdir -p data/user-data
npm run session
npm run fetch
```
---

## Pruebas

La lógica pura (comparar listas, argumentos y límites) se prueba sin navegador ni sesión:

```bash
npm test
```
