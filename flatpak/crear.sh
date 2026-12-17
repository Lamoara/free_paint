#!/usr/bin/env bash
# Empaqueta un binario ya compilado: flatpak/crear.sh <binario> <salida.flatpak>
# Necesita org.gnome.Platform//50, que incluye WebKitGTK 4.1.
set -euo pipefail
binario=$(realpath "$1"); salida=$(realpath -m "$2")
raiz=$(cd "$(dirname "$0")/.." && pwd)
id=io.github.lamoara.freepaint
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

flatpak build-init "$tmp/app" "$id" org.gnome.Platform org.gnome.Platform 50
install -Dm755 "$binario" "$tmp/app/files/bin/free_paint"
install -Dm644 "$raiz/flatpak/$id.desktop" "$tmp/app/files/share/applications/$id.desktop"
install -Dm644 "$raiz/src-tauri/icons/128x128.png" "$tmp/app/files/share/icons/hicolor/128x128/apps/$id.png"
# Acceso a archivos: hace falta para leer lo que se arrastra y guardar donde se elija.
flatpak build-finish "$tmp/app" --command=free_paint \
  --share=ipc --socket=wayland --socket=fallback-x11 --device=dri --filesystem=host
flatpak build-export "$tmp/repo" "$tmp/app" stable
flatpak build-bundle --runtime-repo=https://flathub.org/repo/flathub.flatpakrepo \
  "$tmp/repo" "$salida" "$id" stable
