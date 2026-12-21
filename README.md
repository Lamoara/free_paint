# Free Paint

Programa de dibujo sencillo hecho con Tauri 2: pincel, goma, líneas, cuadrados, círculos, selección con rectángulo o lazo, color RGB, imágenes arrastrables y exportación a PNG, JPG, WebP y BMP.

![Ventana de Free Paint con varias formas dibujadas](docs/captura.jpg)

## Instalar

Descarga la AppImage, el Flatpak o el .deb desde [Releases](https://github.com/Lamoara/free_paint/releases/latest).

    chmod +x Free-Paint_*.AppImage && ./Free-Paint_*.AppImage
    flatpak install --user ./Free-Paint_*.flatpak

## Atajos

| Atajo | Acción |
|---|---|
| B, E, L, R, C | Pincel, goma, línea, cuadrado, círculo |
| S, A | Selección rectangular, lazo |
| Ctrl+C, Ctrl+X, Ctrl+V | Copiar, cortar, pegar |
| Supr, Ctrl+A | Borrar la selección, seleccionar todo |
| Mayús al dibujar | Cuadrado o círculo exactos, línea cada 45° |
| Ctrl+Z, Ctrl+Mayús+Z | Deshacer, rehacer |
| Ctrl+O, Ctrl+V | Insertar o pegar imagen |
| Intro, Esc | Colocar o descartar la imagen |
| Ctrl+S | Exportar |

## Desarrollo

Necesitas Rust, Node y las [dependencias de Tauri](https://tauri.app/start/prerequisites/).

    npm install
    npm run dev
    npm run build

La interfaz está en `ui/` (sin paso de compilación) y la exportación en `src-tauri/src/main.rs`. Al subir una etiqueta `v*`, GitHub Actions crea los paquetes y una release en borrador.
