#!/usr/bin/env python3
"""Lo inicia Chromium. Habla con la extensión por entrada y salida estándar, sin red.

- {"ordenar": [direcciones]}: guarda el orden, responde y termina.
- SIGUSR1: pide a la extensión salir de Tele.
- SIGWINCH: OK con el puntero escondido; pausa el video o muestra el puntero.
- SIGINT: cambia entre modo app y puntero.
- SIGHUP: muestra u oculta el teclado en pantalla.
- SIGUSR2: un paso atrás; con el teclado en pantalla abierto, solo lo oculta.
- {"ver": true/false}: muestra u oculta los botones «Cerrar» y «Teclado» encima de todo.
  En la tele no se muestran: ahí se usan Exit y el botón verde del control.
"""
import json
import os
import signal
import struct
import sys

PERFIL = os.path.join(os.path.dirname(os.path.realpath(__file__)), "perfil")
MARCA = PERFIL + "/en_servicio"
PUNTERO = PERFIL + "/puntero"  # su hora dice cuándo se mostró el puntero sin moverlo
ESPERA_MS = 4000  # sin uso, los botones se encogen y se atenúan
CSS = """
window { background: transparent; }
button { background: rgba(30, 32, 37, 0.94); color: #f5f5f7; border: 1px solid rgba(255, 255, 255, 0.16);
         border-radius: 24px; box-shadow: none; text-shadow: none; padding: 0 18px;
         font-family: "Nunito Sans"; font-size: 16px; font-weight: 600; }
button.chico { padding: 0; }
button:hover, button:active { background: #f5f5f7; color: #16171a; }
"""


def leer(canal=0):
    def completo(n):
        datos = b""
        while len(datos) < n:
            parte = os.read(canal, n - len(datos))
            if not parte:
                return None
            datos += parte
        return datos
    largo = completo(4)
    cuerpo = largo and completo(struct.unpack("=I", largo)[0])
    return json.loads(cuerpo) if cuerpo else None


def enviar(mensaje):
    datos = json.dumps(mensaje).encode()
    sys.stdout.buffer.write(struct.pack("=I", len(datos)) + datos)
    sys.stdout.buffer.flush()


def botones(primero):
    import ctypes
    os.environ["GDK_BACKEND"] = "wayland"
    capa = ctypes.CDLL("libgtk-layer-shell.so.0")
    import gi
    gi.require_version("Gtk", "3.0")
    gi.require_version("Gdk", "3.0")
    from gi.repository import Gdk, Gio, GLib, Gtk

    estilo = Gtk.CssProvider()
    pantalla = Gdk.Display.get_default().get_monitor(0).get_geometry()
    en_tele = pantalla.width >= 1280
    estilo.load_from_data(CSS.encode())
    Gtk.StyleContext.add_provider_for_screen(Gdk.Screen.get_default(), estilo, 600)

    ventana = Gtk.Window()
    ventana.set_app_paintable(True)
    ventana.set_visual(ventana.get_screen().get_rgba_visual())
    puntero = ctypes.c_void_p(hash(ventana))
    capa.gtk_layer_init_for_window(puntero)
    capa.gtk_layer_set_layer(puntero, 3)  # por encima de la pantalla completa
    for borde in (0, 2):  # izquierda y arriba
        capa.gtk_layer_set_anchor(puntero, borde, 1)
    # 5 % libre a los lados, y abajo del encabezado de las páginas
    capa.gtk_layer_set_margin(puntero, 0, pantalla.width // 20)
    capa.gtk_layer_set_margin(puntero, 2, 64)

    fila = Gtk.Box(spacing=8)
    cerrar, teclado = Gtk.Button(), Gtk.Button(label="Teclado")
    for boton in (cerrar, teclado):
        boton.set_size_request(48, 48)
        fila.add(boton)
    ventana.add(fila)
    fila.show_all()
    reloj = [0]
    con_teclado = [False]
    modo = ["puntero"]

    def poner_puntero(tipo):
        if ventana.get_window():
            ventana.get_window().set_cursor(Gdk.Cursor.new_for_display(ventana.get_display(), tipo))

    def encoger():
        reloj[0] = 0
        cerrar.set_label("✕")
        cerrar.get_style_context().add_class("chico")
        teclado.hide()
        ventana.set_opacity(0.55)
        poner_puntero(Gdk.CursorType.BLANK_CURSOR)
        ventana.resize(1, 1)
        return False

    def resaltar(*_):
        cerrar.set_label("✕  Cerrar")
        cerrar.get_style_context().remove_class("chico")
        teclado.show()
        ventana.set_opacity(1)
        poner_puntero(Gdk.CursorType.LEFT_PTR)
        if reloj[0]:
            GLib.source_remove(reloj[0])
        reloj[0] = GLib.timeout_add(ESPERA_MS, encoger)
        return False

    def marcar():
        """El control lee aquí qué hacen sus flechas. El teclado en pantalla se usa con el puntero."""
        with open(MARCA + ".nuevo", "w") as archivo:
            archivo.write("puntero" if con_teclado[0] else modo[0])
        os.replace(MARCA + ".nuevo", MARCA)

    def poner_teclado(visible):
        if visible == con_teclado[0]:
            return
        con_teclado[0] = visible
        try:
            Gio.bus_get_sync(Gio.BusType.SESSION).call_sync(
                "sm.puri.OSK0", "/sm/puri/OSK0", "sm.puri.OSK0", "SetVisible",
                GLib.Variant("(b)", (visible,)), None, 0, 1000)
        except GLib.Error as error:
            print(error.message, file=sys.stderr)
        enviar({"teclado": visible})
        if os.path.exists(MARCA):
            marcar()

    def alternar_teclado(*_):
        if not en_tele:
            resaltar()
        if os.path.exists(MARCA):  # solo dentro de un servicio
            poner_teclado(not con_teclado[0])
        return True

    def aplicar(mensaje):
        if "puntero" in mensaje:
            with open(PUNTERO, "w"):
                return
        if "teclado" in mensaje:  # se entró a un campo de texto
            poner_teclado(True)
            return
        # Le dice al control remoto si está a la vista un servicio o el menú
        if mensaje.get("ver"):
            modo[0] = mensaje.get("modo") or "puntero"
            marcar()
            if not en_tele:
                ventana.show()
                resaltar()
        else:
            if os.path.exists(MARCA):
                os.remove(MARCA)
            ventana.hide()
            poner_teclado(False)

    def recibir(*_):
        mensaje = leer()
        if mensaje is None:  # Chromium se cerró
            Gtk.main_quit()
            return False
        aplicar(mensaje)
        return True

    cerrar.connect("clicked", lambda *_: enviar({"cerrar": True}))
    teclado.connect("clicked", alternar_teclado)
    ventana.add_events(Gdk.EventMask.POINTER_MOTION_MASK)
    ventana.connect("enter-notify-event", resaltar)
    ventana.connect("motion-notify-event", resaltar)
    # vigilante.py pide así salir de Tele; el archivo le dice a quién avisar
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGUSR1, lambda: enviar({"salir": True}) or True)

    def volver():
        if con_teclado[0]:
            poner_teclado(False)
        else:
            enviar({"volver": True})
        return True

    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGUSR2, volver)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGINT, lambda: enviar({"modo": True}) or True)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGHUP, alternar_teclado)
    GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, signal.SIGWINCH, lambda: enviar({"pausar": True}) or True)
    with open(PERFIL + "/cerrar.pid", "w") as archivo:
        archivo.write(str(os.getpid()))
    GLib.io_add_watch(0, GLib.IO_IN | GLib.IO_HUP, recibir)
    if os.path.exists(MARCA):
        os.remove(MARCA)
    aplicar(primero)
    Gtk.main()


def main():
    mensaje = leer()
    if mensaje is None:
        return
    if "ordenar" in mensaje:
        from lista import ordenar
        try:
            ordenar(mensaje["ordenar"])
            enviar({"guardado": True})
        except OSError as error:
            enviar({"guardado": False, "error": str(error)})
        return
    botones(mensaje)


if __name__ == "__main__":
    main()
