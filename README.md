# VeloPlay — Plataforma de Streaming de Juegos (Interfaz Blanca)

Clon independiente inspirado en plataformas de streaming de videojuegos, con identidad propia (nombre **VeloPlay**, paleta blanca limpia con acentos Índigo y Coral), listo para desplegar en **Render** directamente desde **GitHub**.

## Cómo subir y desplegar desde el celular (sin Termux)

1. Crea un repositorio nuevo en **GitHub** (por ejemplo: `veloplay-live`).
2. Sube los archivos descomprimidos de este ZIP (o usa `github.dev` desde Chrome) manteniendo esta estructura:
   - `package.json`
   - `server.js`
   - `public/index.html`
   - `public/styles.css`
   - `public/app.js`
   - `public/manifest.json`
   - `public/icon.svg`
3. Entra a **Render.com** -> **New +** -> **Web Service**.
4. Conecta tu repositorio `veloplay-live`.
5. Configuración en Render:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
6. Haz clic en **Create Web Service**. En 1–2 minutos tu plataforma estará en línea con HTTPS automático (necesario para cámara y micrófono).

## Sobre transmitir juegos desde el celular

- **En navegador móvil (Chrome/Safari):** Por seguridad del sistema operativo, el navegador bloquea la captura de pantalla de otras apps (`getDisplayMedia`). Para probar hoy mismo desde el celular tienes dos opciones integradas:
  1. **Modo Cámara:** Transmite en vivo directo con tu cámara y micrófono.
  2. **Modo Stream Externo:** Transmite tu juego con una app de captura (como PRISM Live o Glip) hacia un servidor RTMP/HLS y pega el enlace en VeloPlay.
- **Para capturar juegos en segundo plano de forma 100% nativa:** El siguiente paso es empaquetar esta web en un APK de Android añadiendo el servicio nativo `MediaProjection` de Android.
