#!/usr/bin/env python3
"""Abre el menú de la tele a pantalla completa, en Chromium y con un perfil propio."""
import hashlib
import json
import os

from lista import BASE, guardar_datos

EXTENSION = BASE / "extension"
PERFIL = BASE / "perfil"
PRIORIDAD = 10  # 0 es lo normal; más alto cede el procesador a los servicios

# Chromium deriva el identificador de una extensión local de la ruta de su carpeta
ID = hashlib.sha256(str(EXTENSION).encode()).hexdigest()[:32].translate(
    str.maketrans("0123456789abcdef", "abcdefghijklmnop"))
MENU = f"chrome-extension://{ID}/menu.html"


def preparar_perfil():
    PERFIL.mkdir(mode=0o700, exist_ok=True)
    # Permite que solo esta extensión hable con cerrar.py, sin usar la red
    enlace = PERFIL / "NativeMessagingHosts" / "tele.cerrar.json"
    enlace.parent.mkdir(exist_ok=True)
    enlace.write_text(json.dumps({
        "name": "tele.cerrar", "description": "Botón Cerrar de Tele", "type": "stdio",
        "path": str(BASE / "cerrar.py"), "allowed_origins": [f"chrome-extension://{ID}/"],
    }), encoding="utf-8")

    preferencias = PERFIL / "Default" / "Preferences"
    if preferencias.exists():
        return
    preferencias.parent.mkdir(mode=0o700, exist_ok=True)
    preferencias.write_text(json.dumps({
        "homepage": MENU,
        "homepage_is_newtabpage": False,
        "credentials_enable_service": False,  # no ofrece guardar contraseñas
        "translate": {"enabled": False},
        "extensions": {"ui": {"developer_mode": True}},  # lo pide Chromium para extensiones locales
        "intl": {"accept_languages": "es,en"},
    }), encoding="utf-8")


def main():
    guardar_datos()
    preparar_perfil()
    os.nice(PRIORIDAD)
    os.execvp("chromium", [
        "chromium",
        f"--user-data-dir={PERFIL}",
        f"--load-extension={EXTENSION}",
        "--password-store=basic",  # sin ventana que pida la contraseña del llavero
        "--force-dark-mode",  # los sitios que lo admiten, como YouTube, salen oscuros
        "--class=tele",  # así el control remoto sabe si esta ventana está enfrente
        "--no-first-run",
        "--hide-crash-restore-bubble",
        "--kiosk",
        MENU,
    ])


if __name__ == "__main__":
    main()
