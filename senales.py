"""Señales de la tele: conexión HDMI (avisos del kernel) y mensajes CEC. Nunca manda órdenes a la tele."""
import errno
import fcntl
import os
import socket
import struct

DRM = "/sys/class/drm"
SIN_DIRECCION = 0xFFFF

# Del encabezado linux/cec.h
_DIRECCION = 0x80026101
_CONECTOR = 0x8044610A
_LEER_REGISTRO = 0x805C6103
_REGISTRAR = 0xC05C6104
_TRANSMITIR = 0xC0386105
_RECIBIR = 0xC0386106
_EVENTO = 0xC0506107
_MODO = 0x40046109

NOMBRES = {
    0x04: "Image View On", 0x0D: "Text View On", 0x36: "Standby", 0x44: "User Control Pressed",
    0x45: "User Control Released", 0x46: "Give OSD Name", 0x47: "Set OSD Name",
    0x80: "Routing Change", 0x81: "Routing Information", 0x82: "Active Source",
    0x83: "Give Physical Address", 0x84: "Report Physical Address", 0x85: "Request Active Source",
    0x86: "Set Stream Path", 0x87: "Device Vendor ID", 0x8C: "Give Device Vendor ID",
    0x8A: "Vendor Remote Button Down", 0x8B: "Vendor Remote Button Up", 0x8E: "Menu Status", 0x8D: "Menu Request", 0x8F: "Give Device Power Status",
    0x90: "Report Power Status", 0x9D: "Inactive Source", 0x9E: "CEC Version", 0x9F: "Get CEC Version",
}


def _leer(ruta, modo="r"):
    try:
        with open(ruta, modo) as archivo:
            return archivo.read()
    except OSError:
        return b"" if "b" in modo else ""


def salidas():
    """{"HDMI-A-1": (conectada, nombre de la pantalla)}"""
    lista = {}
    for carpeta in sorted(os.listdir(DRM)):
        _, _, nombre = carpeta.partition("-")
        if nombre.startswith("HDMI"):
            conectada = _leer(f"{DRM}/{carpeta}/status").strip() == "connected"
            lista[nombre] = (conectada, _nombre_pantalla(_leer(f"{DRM}/{carpeta}/edid", "rb")))
    return lista


def _nombre_pantalla(edid):
    for inicio in range(54, 126, 18):  # descriptores del EDID; 0xFC es el nombre
        if edid[inicio:inicio + 4] == b"\0\0\0\xfc":
            return edid[inicio + 5:inicio + 18].split(b"\n")[0].decode("ascii", "replace").strip()
    return ""


def abrir_avisos_hdmi():
    enchufe = socket.socket(socket.AF_NETLINK, socket.SOCK_DGRAM | socket.SOCK_NONBLOCK, 15)
    enchufe.bind((0, 1))
    return enchufe


def es_aviso_hdmi(enchufe):
    """Vacía los avisos pendientes; True si alguno es de pantallas (o si se perdió alguno)."""
    pantallas = False
    while True:
        try:
            pantallas |= b"SUBSYSTEM=drm\0" in enchufe.recv(8192)
        except BlockingIOError:
            return pantallas
        except OSError as error:
            if error.errno != errno.ENOBUFS:
                raise
            pantallas = True


def direccion(numero):
    return ".".join(f"{numero >> n & 15:x}" for n in (12, 8, 4, 0))


class Cec:
    """Escucha en una salida HDMI. Se registra como reproductor para que la tele le avise."""

    def __init__(self, salida):
        conector = 0
        for carpeta in os.listdir(DRM):
            if carpeta.partition("-")[2] == salida:
                conector = int(_leer(f"{DRM}/{carpeta}/connector_id") or 0)
        for ruta in sorted(f"/dev/{n}" for n in os.listdir("/dev") if n.startswith("cec")):
            fd = os.open(ruta, os.O_RDWR | os.O_NONBLOCK | os.O_CLOEXEC)
            info = bytearray(68)
            fcntl.ioctl(fd, _CONECTOR, info)
            if conector and struct.unpack_from("III", info)[2] == conector:
                self.fd, self.salida = fd, salida
                break
            os.close(fd)
        else:
            raise OSError(errno.ENODEV, f"no hay CEC para {salida}")
        try:
            fcntl.ioctl(fd, _MODO, struct.pack("I", 0x11))  # enviar respuestas y recibir
            self._registrar(0)
            self._registrar(1)
            self.fisica = self._direccion()
            self.logica = self._logica()
        except OSError:
            os.close(fd)
            raise

    def enviado(self, mensaje):
        """El vigilante lo cambia para anotar lo que se manda."""

    def _registrar(self, cuantos):
        datos = struct.pack("4sHBBII15s4s4s4s48sx", b"", 0, 5, cuantos, 0xFFFFFFFF, 0, b"Raspberry",
                            b"\4", b"\3", b"\x10", b"")
        fcntl.ioctl(self.fd, _REGISTRAR, bytearray(datos))

    def _direccion(self):
        datos = bytearray(2)
        fcntl.ioctl(self.fd, _DIRECCION, datos)
        return struct.unpack("H", datos)[0]

    def _logica(self):
        """La dirección que la Raspberry tomó en la línea CEC; None si todavía no tiene."""
        propia = bytearray(92)
        fcntl.ioctl(self.fd, _LEER_REGISTRO, propia)
        return None if propia[0] >= 15 else propia[0]

    def leer(self):
        """Lista de mensajes pendientes, en bytes. Actualiza la dirección física si cambió."""
        mensajes = []
        for orden, largo in ((_EVENTO, 80), (_RECIBIR, 56)):
            while True:
                datos = bytearray(largo)
                try:
                    fcntl.ioctl(self.fd, orden, datos)
                except OSError as error:
                    if error.errno in (errno.EAGAIN, errno.ETIMEDOUT, errno.ENONET):
                        break
                    raise
                if orden == _RECIBIR:
                    mensaje = bytes(datos[32:32 + struct.unpack_from("I", datos, 16)[0]])
                    if len(mensaje) > 1:
                        mensajes.append(mensaje)
                        self._contestar(mensaje)
        self.fisica, self.logica = self._direccion(), self._logica()
        return mensajes

    def _contestar(self, mensaje):
        """Solo lo que exige el estándar a un mensaje dirigido a la Raspberry."""
        de, para = mensaje[0] >> 4, mensaje[0] & 15
        if para == 15 or de == 15:
            return
        if mensaje[1] == 0x8F:
            respuesta = bytes((para << 4 | de, 0x90, 0))  # encendida
        elif mensaje[1] == 0x8D:
            respuesta = bytes((para << 4 | de, 0x8E, 0))  # acepta las teclas del control
        elif mensaje[1] == 0x1A:
            respuesta = bytes((para << 4 | de, 0x1B, 0x1A))  # reproductor detenido
        elif mensaje[1] in (0x00, 0x36, 0x90, 0x44, 0x45):
            return
        else:
            respuesta = bytes((para << 4 | de, 0x00, mensaje[1], 0))  # función no disponible
        self._enviar(respuesta)

    def confirmar(self):
        """Contesta «soy la fuente activa»; sin eso la tele no manda las teclas de su control.

        Solo se llama cuando la tele acaba de elegir la Raspberry, así que no cambia su entrada.
        """
        if self.fisica != SIN_DIRECCION:
            self._enviar(b"\x4f\x82" + self.fisica.to_bytes(2, "big"))

    def activar_control(self):
        """Le dice a la tele que hay un menú abierto que usa su control. Va solo para ella y no toca su entrada."""
        self._enviar(b"\x40\x8e\x00")

    def preguntar_energia(self):
        """Le pregunta a la tele si está encendida. No la enciende ni cambia su entrada."""
        self._enviar(b"\x40\x8f")

    def _enviar(self, respuesta):
        logica = self._logica()
        if logica is None:
            return
        respuesta = bytes((logica << 4 | respuesta[0] & 15,)) + respuesta[1:]
        self.enviado(respuesta)
        datos = struct.pack("QQIIII16s8x", 0, 0, len(respuesta), 0, 0, 0, respuesta)
        try:
            fcntl.ioctl(self.fd, _TRANSMITIR, bytearray(datos))
        except OSError:
            pass  # la tele ya no escucha

    def cerrar(self):
        try:
            self._registrar(0)
        except OSError:
            pass
        os.close(self.fd)


def interpretar(mensaje, propia):
    """True: la tele eligió la Raspberry. False: eligió otra entrada o se apaga. None: no dice nada."""
    codigo, datos = mensaje[1], mensaje[2:]
    if codigo == 0x36:
        return False
    lugar = {0x80: 2, 0x81: 0, 0x82: 0, 0x86: 0}.get(codigo)
    if lugar is None or len(datos) < lugar + 2 or propia == SIN_DIRECCION:
        return None
    elegida = int.from_bytes(datos[lugar:lugar + 2], "big") == propia
    # «Fuente activa» con nuestra dirección es la propia Raspberry; solo la tele o un amplificador saben qué se eligió
    if elegida and (codigo == 0x82 or mensaje[0] >> 4 not in (0, 5)):
        return None
    return elegida


def es_salida(mensaje, propia):
    """True si la tele se apaga o pasa de la Raspberry a otra entrada, sin duda."""
    return mensaje[1] == 0x36 or (mensaje[1] == 0x80 and int.from_bytes(mensaje[2:4], "big") == propia)


def describir(mensaje):
    codigo, datos = mensaje[1], mensaje[2:]
    texto = f"{mensaje[0] >> 4:x}->{mensaje[0] & 15:x} {NOMBRES.get(codigo, f'código {codigo:02x}')}"
    if codigo in (0x80, 0x81, 0x82, 0x86):
        return texto + " " + " a ".join(direccion(int.from_bytes(datos[i:i + 2], "big"))
                                        for i in range(0, len(datos) - 1, 2))
    return texto + (f" [{datos.hex(' ')}]" if datos else "")
