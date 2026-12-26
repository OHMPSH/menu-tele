#!/bin/bash
# Instala Tele para el usuario actual, desde la carpeta donde está este archivo
set -e
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
case "$AQUI" in *[!A-Za-z0-9/._-]*) echo "Usa una carpeta sin espacios ni símbolos en su ruta."; exit 1;; esac

chmod +x "$AQUI/cerrar.py" "$AQUI/tele.py" "$AQUI/vigilante.py"
mkdir -p ~/.config/systemd/user ~/.local/share/applications

cat > ~/.config/systemd/user/tele-vigilante.service <<FIN
[Unit]
Description=Abre Tele al elegir la Raspberry en la televisión

[Service]
ExecStart=/usr/bin/python3 -S $AQUI/vigilante.py
Restart=on-failure
RestartSec=10
Nice=5

[Install]
WantedBy=default.target
FIN

cat > ~/.local/share/applications/tele.desktop <<FIN
[Desktop Entry]
Type=Application
Name=Tele
Comment=Menú de streaming para la tele
Exec=/usr/bin/python3 $AQUI/tele.py
Icon=video-display
Terminal=false
Categories=AudioVideo;
FIN

systemctl --user daemon-reload
systemctl --user enable tele-vigilante
systemctl --user restart tele-vigilante
echo "Listo. Elige la Raspberry en la tele o abre Tele desde el menú de aplicaciones."
