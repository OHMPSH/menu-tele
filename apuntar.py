#!/usr/bin/env python3
"""Si hay varias pantallas, lleva el puntero a la indicada: el escritorio abre ahí las ventanas nuevas.

Habla el protocolo de Wayland directamente, así no hace falta instalar nada.
"""
import os
import socket
import struct
import sys

PUNTERO = "zwlr_virtual_pointer_manager_v1"


class Wayland:
    def __init__(self):
        ruta = os.path.join(os.environ["XDG_RUNTIME_DIR"], os.environ.get("WAYLAND_DISPLAY", "wayland-0"))
        self.enchufe = socket.socket(socket.AF_UNIX)
        self.enchufe.settimeout(3)
        self.enchufe.connect(ruta)
        self.ultimo = 1
        self.resto = b""

    def nuevo(self):
        self.ultimo += 1
        return self.ultimo

    def pedir(self, objeto, orden, datos=b""):
        self.enchufe.sendall(struct.pack("II", objeto, 8 + len(datos) << 16 | orden) + datos)

    def sincronizar(self):
        """Espera a que el escritorio conteste todo y devuelve [(objeto, evento, datos)]."""
        fin, eventos = self.nuevo(), []
        self.pedir(1, 0, struct.pack("I", fin))
        while True:
            while len(self.resto) >= 8:
                objeto, cabeza = struct.unpack_from("II", self.resto)
                if len(self.resto) < cabeza >> 16:
                    break
                datos, self.resto = self.resto[8:cabeza >> 16], self.resto[cabeza >> 16:]
                if objeto == 1 and cabeza & 0xFFFF == 0:
                    raise OSError("el escritorio rechazó la petición")
                if objeto == fin:
                    return eventos
                eventos.append((objeto, cabeza & 0xFFFF, datos))
            parte = self.enchufe.recv(65536)
            if not parte:
                raise OSError("el escritorio cerró la conexión")
            self.resto += parte


def texto(datos):
    largo = struct.unpack_from("I", datos)[0]
    return datos[4:3 + largo].decode()


def apuntar(salida):
    w = Wayland()
    registro = w.nuevo()
    w.pedir(1, 1, struct.pack("I", registro))
    asiento = gestor = None
    pantallas = {}

    def tomar(nombre, interfaz, version):
        nuevo, letras = w.nuevo(), interfaz.encode() + b"\0"
        w.pedir(registro, 0, struct.pack("II", nombre, len(letras)) + letras + b"\0" * (-len(letras) % 4)
                + struct.pack("II", version, nuevo))
        return nuevo

    for objeto, _, datos in w.sincronizar():
        if objeto != registro:
            continue
        nombre, interfaz = struct.unpack_from("I", datos)[0], texto(datos[4:])
        if interfaz == "wl_seat" and not asiento:
            asiento = tomar(nombre, interfaz, 1)
        elif interfaz == PUNTERO:
            gestor = tomar(nombre, interfaz, 2)
        elif interfaz == "wl_output":
            pantallas[tomar(nombre, interfaz, 4)] = None
    for objeto, evento, datos in w.sincronizar():
        if objeto in pantallas and evento == 4:
            pantallas[objeto] = texto(datos)
    destino = next((o for o, nombre in pantallas.items() if nombre == salida), None)
    if len(pantallas) < 2 or not (destino and gestor and asiento):
        return
    puntero = w.nuevo()
    w.pedir(gestor, 2, struct.pack("III", asiento, destino, puntero))
    for x in (98, 99):  # abajo a la derecha, donde no estorba
        w.pedir(puntero, 1, struct.pack("IIIII", 0, x, 98, 100, 100))
        w.pedir(puntero, 4)
    w.sincronizar()


if __name__ == "__main__":
    apuntar(sys.argv[1])
