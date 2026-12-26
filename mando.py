"""Control remoto de la tele: convierte sus teclas CEC en teclado y puntero, solo dentro de Tele."""
import array
import os
import socket
import struct
import subprocess
import time

import apuntar

ELEGIR, ARRIBA, ABAJO, IZQUIERDA, DERECHA = range(5)
TECLAS = {
    ELEGIR: "OK", ARRIBA: "Arriba", ABAJO: "Abajo", IZQUIERDA: "Izquierda", DERECHA: "Derecha",
    0x09: "Menú raíz", 0x0A: "Configuración", 0x0B: "Menú de contenido", 0x0C: "Favoritos", 0x0D: "Exit",
    0x2B: "Enter", 0x2C: "Borrar", 0x30: "Canal +", 0x31: "Canal -", 0x32: "Canal anterior", 0x35: "Info",
    0x40: "Encendido", 0x41: "Volumen +", 0x42: "Volumen -", 0x43: "Silencio", 0x44: "Reproducir",
    0x45: "Detener", 0x46: "Pausa", 0x47: "Grabar", 0x48: "Retroceder", 0x49: "Adelantar", 0x4B: "Siguiente",
    0x4C: "Anterior", 0x53: "Guía", 0x60: "Función reproducir", 0x61: "Función reproducir/pausa",
    0x64: "Función detener", 0x71: "Azul", 0x72: "Rojo", 0x73: "Verde", 0x74: "Amarillo", 0x91: "Volver",
    **{0x20 + n: f"Número {n}" for n in range(10)},
}
FLECHAS = {ARRIBA: (103, 0, -1), ABAJO: (108, 0, 1), IZQUIERDA: (105, -1, 0), DERECHA: (106, 1, 0)}
VOLVER = 0x91            # Return: las Samsung lo mandan en un mensaje propio (0x8A)
CERRAR = (0x0D, 0x71)    # Exit y el botón azul
COLORES = (0x72, 0x74)  # A (rojo) y C (amarillo)
TECLADO = 0x73          # B (verde)
VIDEO = {0x44: "Play", 0x60: "PlayPause", 0x61: "PlayPause", 0x46: "PlayPause", 0x45: "Pause", 0x64: "Pause"}  # tras Stop, Chromium ya no reanuda
SALTOS = {0x49: 106, 0x4B: 106, 0x48: 105, 0x4C: 105}  # adelantar y retroceder: flechas del reproductor
ENTER, ESCAPE, ALT, LETRA_C = 28, 1, 56, 46
SUELTA = 0.6   # sin repetición en este tiempo, la tecla se da por soltada
PASO = 1 / 60
VENTANAS = "zwlr_foreign_toplevel_manager_v1"
MAPA = ('xkb_keymap { xkb_keycodes { include "evdev+aliases(qwerty)" }; xkb_types { include "complete" }; '
        'xkb_compatibility { include "complete" }; xkb_symbols { include "pc+us+inet(evdev)" }; };\0').encode()


class Escritorio(apuntar.Wayland):
    """Teclado y puntero virtuales de Wayland. El puntero se queda en la pantalla de la tele."""

    def __init__(self, salida):
        super().__init__()
        self.lista = None
        self.ventanas = {}  # objeto: [aplicación, está enfrente]
        registro = self.nuevo()
        self.pedir(1, 1, struct.pack("I", registro))
        objetos, pantallas = {}, []
        for objeto, _, datos in self.sincronizar():
            if objeto != registro:
                continue
            interfaz = apuntar.texto(datos[4:])
            version = {"wl_seat": 1, "zwp_virtual_keyboard_manager_v1": 1, apuntar.PUNTERO: 2, VENTANAS: 1,
                       "wl_output": 4}.get(interfaz)
            if version and (interfaz == "wl_output" or interfaz not in objetos):
                nuevo, letras = self.nuevo(), interfaz.encode() + b"\0"
                self.pedir(registro, 0, datos[:4] + struct.pack("I", len(letras)) + letras
                           + b"\0" * (-len(letras) % 4) + struct.pack("II", version, nuevo))
                objetos[interfaz] = nuevo
                if interfaz == VENTANAS:
                    self.lista = nuevo
                if interfaz == "wl_output":
                    pantallas.append(nuevo)
        nombres = {o: apuntar.texto(d) for o, evento, d in self.sincronizar() if o in pantallas and evento == 4}
        pantalla = next((o for o in pantallas if nombres.get(o) == salida), 0)
        self.teclado, self.puntero = self.nuevo(), self.nuevo()
        self.pedir(objetos["zwp_virtual_keyboard_manager_v1"], 0, struct.pack("II", objetos["wl_seat"], self.teclado))
        self.pedir(objetos[apuntar.PUNTERO], 2, struct.pack("III", objetos["wl_seat"], pantalla, self.puntero))
        mapa = os.memfd_create("teclado")
        os.write(mapa, MAPA)
        orden = struct.pack("IIII", self.teclado, 16 << 16, 1, len(MAPA))
        self.enchufe.sendmsg([orden], [(socket.SOL_SOCKET, socket.SCM_RIGHTS, array.array("i", [mapa]))])
        os.close(mapa)
        self.sincronizar()
        time.sleep(0.15)  # la ventana necesita enterarse del teclado nuevo o pierde la primera tecla
        self.x = self.y = 0.5

    def sincronizar(self):
        eventos = super().sincronizar()
        for objeto, evento, datos in eventos:
            if objeto == self.lista and evento == 0:
                self.ventanas[struct.unpack("I", datos)[0]] = ["", False]
            elif objeto in self.ventanas:
                if evento == 1:
                    self.ventanas[objeto][0] = apuntar.texto(datos)
                elif evento == 4:
                    self.ventanas[objeto][1] = 2 in struct.unpack_from(f"{len(datos) // 4 - 1}I", datos, 4)
                elif evento == 6:
                    del self.ventanas[objeto]
        return eventos

    def tele_enfrente(self):
        """Falso si se está usando otra ventana, como una terminal: ahí no se escribe nada."""
        self.sincronizar()
        return ["tele", True] in self.ventanas.values()

    def hora(self):
        return int(time.monotonic() * 1000) & 0xFFFFFFFF

    def tecla(self, codigo, alt=False):
        def pulsar(cual, estado):
            self.pedir(self.teclado, 1, struct.pack("III", self.hora(), cual, estado))

        if alt:
            pulsar(ALT, 1)
            self.pedir(self.teclado, 2, struct.pack("IIII", 8, 0, 0, 0))
        pulsar(codigo, 1)
        pulsar(codigo, 0)
        if alt:
            pulsar(ALT, 0)
            self.pedir(self.teclado, 2, bytes(16))
        self.sincronizar()

    def mover(self, dx, dy):
        """En fracciones de la pantalla. Contra la orilla de arriba o abajo, desplaza la página."""
        x, y = self.x + dx, self.y + dy
        self.x, self.y = min(max(x, 0.002), 0.998), min(max(y, 0.004), 0.99)
        self.pedir(self.puntero, 1, struct.pack("IIIII", self.hora(), int(self.x * 10000), int(self.y * 10000),
                                                10000, 10000))
        if dy and y != self.y:
            self.pedir(self.puntero, 5, struct.pack("I", 0))
            self.pedir(self.puntero, 3, struct.pack("IIi", self.hora(), 0, int(dy * 1080 * 256)))
        self.pedir(self.puntero, 4)
        self.sincronizar()

    def apartar(self):
        """Deja el puntero en la esquina de abajo a la derecha, donde no se ve. Al volver a usarlo sale del centro."""
        self.pedir(self.puntero, 1, struct.pack("IIIII", self.hora(), 9999, 9999, 10000, 10000))
        self.pedir(self.puntero, 4)
        self.sincronizar()
        self.x = self.y = 0.5

    def clic(self):
        self.mover(0, 0)
        for estado in (1, 0):
            self.pedir(self.puntero, 2, struct.pack("III", self.hora(), 0x110, estado))
            self.pedir(self.puntero, 4)
        self.sincronizar()

    def cerrar(self):
        self.enchufe.close()


class Mando:
    """En el menú, las flechas eligen. En un servicio también, o mueven un puntero; A o C lo alternan. B abre el teclado.

    Return va un paso atrás. Exit, o el botón azul, cierra el servicio."""

    def __init__(self, tele, marca, mostrado="", esconder=3, reloj=time.monotonic, escritorio=Escritorio):
        self.tele, self.marca, self.reloj, self.crear = tele, marca, reloj, escritorio
        self.mostrado, self.esconder = mostrado, esconder
        self.movido = None    # última vez que el control movió el puntero
        self.escritorio = None
        self.visita = None    # modo del servicio abierto; None en el menú
        self.puntero = True
        self.apartado = False  # si el puntero está en la esquina
        self.tecla = None     # la que sigue oprimida
        self.desde = self.ultima = self.paso = 0

    def falta(self):
        """Segundos hasta el siguiente paso del puntero, o None si está quieto."""
        return max(0, self.paso - self.reloj()) if self.moviendo() else None

    def moviendo(self):
        return self.tecla in FLECHAS and self.puntero and self.visita is not None

    def escondido(self):
        if not self.esconder:
            return False
        try:
            if time.time() - os.stat(self.mostrado).st_mtime < self.esconder:
                return False
        except OSError:
            pass
        return self.movido is None or self.reloj() - self.movido > self.esconder

    def soltar(self):
        self.tecla = None

    def oprimir(self, codigo):
        ahora = self.reloj()
        repetida = codigo == self.tecla and ahora - self.ultima < SUELTA
        self.ultima = ahora
        if not self.tele.abierta():
            self.apagar()
            return
        try:
            with open(self.marca) as archivo:
                visita = archivo.read() or "puntero"
        except OSError:
            visita = None
        if visita != self.visita:
            self.visita, self.puntero, repetida = visita, visita != "app", False
            self.movido = None
        self.tecla = codigo
        if not repetida:
            self.desde = self.paso = ahora
        try:
            self.aplicar(codigo, repetida)
        except (OSError, KeyError, struct.error):
            self.apagar()  # el escritorio se reinició: la siguiente tecla vuelve a conectar

    def aplicar(self, codigo, repetida):
        if self.escritorio is None:
            self.tele.preparar()
            self.escritorio = self.crear(self.tele.salida)
        if not self.escritorio.tele_enfrente():
            self.soltar()
            return
        if self.puntero and self.visita is not None:
            self.apartado = False
        elif not self.apartado:
            self.escritorio.apartar()
            self.apartado = True
        if codigo in FLECHAS:
            if self.moviendo():
                self.avanzar()
            else:
                self.escritorio.tecla(FLECHAS[codigo][0])
        elif codigo in SALTOS and self.visita is not None:
            self.escritorio.tecla(SALTOS[codigo])
        elif repetida:
            pass
        elif codigo in (ELEGIR, 0x2B):
            if self.puntero and self.visita is not None:
                if self.escondido():
                    self.tele.pausar()  # sin puntero a la vista no se hace clic a ciegas
                else:
                    self.escritorio.clic()
                    self.movido = self.reloj()
            else:
                self.escritorio.tecla(ENTER)
        elif codigo == VOLVER or codigo in CERRAR:
            if self.visita is None:
                self.escritorio.tecla(ESCAPE)  # en el menú solo cancela «Ordenar»
            elif codigo == VOLVER:
                self.tele.volver()
            else:
                self.escritorio.tecla(LETRA_C, alt=True)
        elif codigo == TECLADO:
            if self.visita is not None:
                self.tele.teclado()
        elif codigo in COLORES:
            if self.visita is not None:
                self.tele.modo()
        elif codigo in VIDEO:
            self.video(VIDEO[codigo])

    def avanzar(self):
        """Un paso del puntero si ya toca: empieza lento y acelera durante segundo y medio."""
        ahora = self.reloj()
        if not self.moviendo() or ahora < self.paso:
            return
        if ahora - self.ultima > SUELTA:
            self.soltar()
            return
        self.paso = ahora + PASO
        self.movido = ahora
        _, x, y = FLECHAS[self.tecla]
        avance = (0.15 + 0.6 * min(1, (ahora - self.desde) / 1.5)) * PASO
        try:
            self.escritorio.mover(x * avance, y * avance * 16 / 9)
        except OSError:
            self.apagar()

    def video(self, accion):
        """Le pide al propio Chromium de Tele que reproduzca o pare (interfaz MPRIS del escritorio)."""
        subprocess.Popen(["busctl", "--user", "--timeout=2", "call",
                          f"org.mpris.MediaPlayer2.chromium.instance{self.tele.pid()}", "/org/mpris/MediaPlayer2",
                          "org.mpris.MediaPlayer2.Player", accion], stderr=subprocess.DEVNULL).wait()

    def apagar(self):
        self.soltar()
        if self.escritorio:
            self.escritorio.cerrar()
            self.escritorio = None
            self.apartado = False
