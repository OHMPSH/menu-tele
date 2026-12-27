#!/usr/bin/env python3
"""Abre Tele cuando la televisión elige la Raspberry y la cierra cuando deja de verla.

  vigilante.py                      servicio (lo inicia systemd)
  kill -USR2 (al servicio)          anota 15 minutos las teclas del control en teclas.log
  vigilante.py diagnostico [min]    solo anota eventos con su hora; no abre ni cierra nada
"""
import json
import os
import select
import signal
import struct
import subprocess
import sys
import time

import apuntar
import mando
import senales

BASE = os.path.dirname(os.path.realpath(__file__))
PERFIL = BASE + "/perfil"
VALORES = {"salida": "auto", "ignorar": "", "senal": "ambas", "abrir": "2", "cerrar": "30",
           "al_encender": "5", "sin_uso": "30", "control": "si", "contestar_al_encender": "no", "puntero": "3"}


def leer_config(ruta=BASE + "/vigilante.conf"):
    valores = dict(VALORES)
    if os.path.exists(ruta):
        with open(ruta, encoding="utf-8") as archivo:
            for linea in archivo:
                clave, igual, valor = linea.partition("=")
                clave = clave.strip()
                if igual and not clave.startswith("#"):
                    if clave not in valores:
                        raise SystemExit(f"vigilante.conf: no existe la opción «{clave}».")
                    valores[clave] = valor.strip()
    for clave in ("abrir", "cerrar", "al_encender", "sin_uso", "puntero"):
        try:
            valores[clave] = float(valores[clave])
        except ValueError:
            raise SystemExit(f"vigilante.conf: «{clave}» debe ser un número.")
        if not 0 <= valores[clave] < 1e6:
            raise SystemExit(f"vigilante.conf: «{clave}» no puede ser negativo.")
    if valores["senal"] not in ("cec", "hdmi", "ambas"):
        raise SystemExit("vigilante.conf: «senal» debe ser cec, hdmi o ambas.")
    if valores["control"] not in ("si", "no", "anotar"):
        raise SystemExit("vigilante.conf: «control» debe ser si, no o anotar.")
    if valores["contestar_al_encender"] not in ("si", "no"):
        raise SystemExit("vigilante.conf: «contestar_al_encender» debe ser si o no.")
    valores["ignorar"] = [n.strip() for n in valores["ignorar"].split(",") if n.strip()]
    return valores


def anotar(texto):
    print(texto, flush=True)


def anotar_tecla(codigo):
    """Solo teclas del control remoto; el teclado normal nunca pasa por aquí."""
    with open(BASE + "/teclas.log", "a", encoding="utf-8") as archivo:
        archivo.write(f"{time.strftime('%H:%M:%S')}  {mando.TECLAS.get(codigo, 'sin nombre')} ({codigo:02x})\n")


def tomar_escritorio():
    """Al encender la Raspberry el vigilante arranca antes que el escritorio: sus datos se toman después."""
    for linea in os.popen("systemctl --user show-environment"):
        clave, _, valor = linea.strip().partition("=")
        if clave in ("WAYLAND_DISPLAY", "XDG_SESSION_TYPE"):
            os.environ.setdefault(clave, valor)


GUARDA = 5  # segundos: lo que llega en la ráfaga del apagado no abre Tele ni cancela su cierre
APAGAR = (0x40, 0x6B, 0x6C)  # teclas de encendido: no abren Tele


class Control:
    """Decide cuándo abrir y cerrar. No toca el sistema: recibe las acciones y el reloj."""

    def __init__(self, config, tele, reloj=time.monotonic):
        self.config, self.tele, self.reloj = config, tele, reloj
        self.elegida = False
        self.pendiente = None  # (hora, "abrir" o "cerrar")
        self.encendida = None  # cuándo volvió la conexión HDMI
        self.anunciada = None    # cuándo dijo la tele que eligió la Raspberry
        self.apagada = None      # cuándo dijo que se apagaba
        self.corte = False       # la conexión se perdió con la Raspberry a la vista
        self.sabe = False        # si la tele ya dijo algo desde que arrancó el vigilante
        self.despertable = False  # una tecla del control la abre: se durmió por falta de uso o acaba de arrancar el equipo

    def encendio(self):
        self.encendida = self.reloj()

    def recien_encendida(self):
        return self.encendida is not None and self.reloj() - self.encendida < 30

    def apago(self):
        self.apagada = self.reloj()

    def puede_contestar(self, pregunta=False):
        """pregunta: la tele acaba de preguntar «¿quién está en pantalla?». Contestar estando en un canal podría cambiarle la entrada a la tele: recién encendida, o si hubo
        un aviso dudoso y no ha vuelto a elegir la Raspberry, no se contesta. Con contestar_al_encender = si,
        recién encendida sí se contesta su pregunta, si en ese encendido ya anunció la Raspberry."""
        if not self.elegida or self.anunciada is None:
            return False
        if self.recien_encendida():
            return pregunta and self.config.get("contestar_al_encender") == "si" and self.anunciada >= self.encendida
        return True

    def senal(self, elegida, motivo, firme=False):
        """firme: la tele dejó la Raspberry o se apagó sin duda; cierra también lo que se abrió a mano."""
        if elegida and self.apagada is not None and self.reloj() - self.apagada < GUARDA:
            anotar(f"{motivo}: llegó al apagarse la tele, no cuenta")
            return
        self.sabe = True
        # Recién encendida en HDMI, la tele manda «fuente activa 0.0.0.0» unos segundos después de anunciar la Raspberry,
        # aunque siga ahí. Si de verdad se va a un canal, además manda un cambio de ruta, que es firme.
        if not elegida and not firme and self.elegida and self.recien_encendida():
            self.anunciada = None
            # Sin «CEC 0->» en el texto: el monitoreo tomaría esta línea como que la tele está en otra entrada
            anotar(f"Aviso dudoso al encender, no cancela: {motivo.removeprefix('CEC 0->f ')}")
            return
        if elegida:
            if self.apagada is not None:  # se apagó y volvió sin que se cortara el HDMI
                if self.encendida is None or self.encendida < self.apagada:
                    self.encendio()
                self.apagada = None
            self.anunciada = self.reloj()
        else:
            self.corte = False
        if elegida == self.elegida and not (firme and self.pendiente is None and self.tele.abierta()):
            return  # avisos repetidos: no reabren lo que se cerró con «Salir»
        self.elegida = elegida
        self.despertable = False
        accion = "abrir" if elegida else "cerrar"
        abierta = self.tele.abierta()
        self.pendiente = None
        espera = self.config[accion]
        # Recién encendida, da tiempo a que la tele avise si en realidad va a un canal
        if elegida and self.recien_encendida():
            espera = max(espera, self.config["al_encender"])
        if abierta != elegida:
            self.pendiente = (self.reloj() + espera, accion)
        anotar(f"{motivo}: " + (f"{accion} en {espera:g} s" if self.pendiente else "nada que hacer"))

    def conexion(self, conectada):
        """Sin cable o con la tele desconectada nadie ve Tele; un corte breve no la cierra."""
        if not conectada:
            antes = self.elegida
            self.senal(False, "HDMI desconectado", firme=True)
            self.corte = antes
        elif self.corte:
            self.corte = False
            if self.tele.abierta():
                self.elegida, self.pendiente = True, None
                anotar("HDMI de vuelta: Tele sigue abierta")

    def tecla(self):
        """La tele solo manda teclas a la entrada que está mostrando."""
        if self.despertable and self.pendiente is None and not self.tele.abierta():
            self.despertable, self.elegida = False, True
            self.pendiente = (self.reloj(), "abrir")
            anotar("Tecla del control: abrir Tele")

    def estado(self):
        """Lo que se sabe de la tele, para el monitoreo. None = no se sabe."""
        prendida = self.apagada is None or self.encendida is not None and self.encendida > self.apagada
        return {"encendida": prendida if self.sabe or self.elegida else None,
                "en_la_raspberry": self.elegida if self.sabe or self.elegida else None,
                "cierre_pendiente": self.pendiente is not None and self.pendiente[1] == "cerrar"}

    def falta(self):
        return None if self.pendiente is None else max(0, self.pendiente[0] - self.reloj())

    def vencer(self):
        if self.pendiente is None or self.falta() > 0:
            return
        accion, self.pendiente = self.pendiente[1], None
        if self.tele.abierta() != (accion == "abrir"):
            anotar(f"{accion} Tele")
            getattr(self.tele, accion)()
            return accion == "abrir"


class Estado:
    """Deja en memoria, para el monitoreo, lo último que se sabe de la tele. Solo escribe cuando cambia."""

    def __init__(self, ruta):
        self.ruta, self.antes = ruta, None

    def anotar(self, estado):
        if estado == self.antes:
            return
        self.antes = estado
        try:
            with open(self.ruta + ".nuevo", "w", encoding="utf-8") as archivo:
                json.dump({"version": 1, "desde": int(time.time()), **estado}, archivo)
            os.replace(self.ruta + ".nuevo", self.ruta)
        except OSError:
            pass  # sin él, Tele sigue funcionando


class Registro:
    """Anota en encendidos.log los avisos entre la tele y la Raspberry durante 3 minutos después de cada encendido.

    De las teclas del control solo anota que llegó la primera, no cuál fue."""

    def __init__(self, ruta, reloj=time.monotonic, dura=180):
        self.ruta, self.reloj, self.dura = ruta, reloj, dura
        self.hasta, self.tecla = None, False

    def empezar(self):
        if self.hasta is None or self.reloj() > self.hasta:
            self.escribir("--- la tele se encendió " + time.strftime("%Y-%m-%d"))
        self.hasta, self.tecla = self.reloj() + self.dura, False

    def mensaje(self, mensaje):
        if self.hasta is None or self.reloj() > self.hasta or len(mensaje) < 2:
            return
        if mensaje[1] in (0x44, 0x45, 0x8A, 0x8B):
            if not self.tecla:
                self.tecla = True
                self.escribir("llegó la primera tecla del control")
            return
        self.escribir(senales.describir(mensaje))

    def escribir(self, texto):
        try:
            grande = os.path.exists(self.ruta) and os.path.getsize(self.ruta) > 200_000
            with open(self.ruta, "w" if grande else "a", encoding="utf-8") as archivo:
                archivo.write(f"{time.strftime('%H:%M:%S')}  {texto}\n")
        except OSError:
            pass  # sin espacio en disco, Tele sigue funcionando


class Reposo:
    """Cierra Tele cuando nadie la usa: ni teclas, ni ratón o pantalla táctil, ni video o música. Revisa cada minuto."""

    def __init__(self, minutos, tele, reloj=time.monotonic, cada=60):
        self.limite, self.tele, self.reloj, self.cada = minutos * 60, tele, reloj, cada
        self.uso = self.proxima = None

    def usar(self):
        """Hubo una tecla o se acaba de abrir."""
        self.uso = self.reloj()
        if self.limite and self.proxima is None:
            self.proxima = self.uso + self.cada

    def falta(self):
        return None if self.proxima is None else max(0, self.proxima - self.reloj())

    def vencer(self):
        """True si la cerró."""
        if self.proxima is None or self.falta() > 0:
            return False
        ahora = self.reloj()
        self.proxima = ahora + self.cada
        if not self.tele.abierta():
            self.proxima = None
        elif self.tele.en_uso():
            self.uso = ahora
        elif ahora - self.uso >= self.limite:
            self.proxima = None
            anotar(f"{self.limite / 60:g} min sin video, música ni uso: cerrar Tele")
            self.tele.cerrar()
            return True
        return False


class Latido:
    """Segunda protección: con Tele abierta, pregunta cada pocos minutos si la tele sigue encendida."""

    def __init__(self, tele, apagada, reloj=time.monotonic, cada=180):
        self.tele, self.apagada, self.reloj, self.cada = tele, apagada, reloj, cada
        self.proxima = None
        self.empezar(None)

    def empezar(self, en=0):
        self.proxima = None if en is None else self.reloj() + (en or self.cada)
        self.preguntas = self.esperas = 0  # sin contestar, y contestadas «en espera»
        self.contesta = False              # si esta tele sabe contestar: el silencio solo cuenta entonces

    def pronto(self):
        self.proxima = self.reloj() + 3

    def falta(self):
        return None if self.proxima is None else max(0, self.proxima - self.reloj())

    def vencer(self, preguntar):
        if self.proxima is None or self.falta() > 0:
            return
        if not self.tele.abierta():
            self.proxima = None
            return
        if self.contesta and self.preguntas >= 3:
            self.preguntas = 0
            self.apagada("La tele dejó de contestar")
        self.preguntas += 1
        self.proxima = self.reloj() + self.cada
        preguntar()

    def respuesta(self, estado):
        self.contesta, self.preguntas = True, 0
        self.esperas = self.esperas + 1 if estado == 1 else 0
        if self.esperas == 1:
            self.pronto()  # se confirma antes de cerrar
        elif self.esperas > 1:
            self.apagada("La tele está en espera")


class Quietud(apuntar.Wayland):
    """Pregunta al escritorio si hace un minuto que nadie toca nada. No recibe qué se toca ni qué se escribe."""

    AVISADOR = "ext_idle_notifier_v1"
    ESPERA = 55000

    def __init__(self):
        super().__init__()
        registro = self.nuevo()
        self.pedir(1, 1, struct.pack("I", registro))
        objetos = {}
        for objeto, _, datos in self.sincronizar():
            interfaz = apuntar.texto(datos[4:]) if objeto == registro else ""
            if interfaz in ("wl_seat", self.AVISADOR) and interfaz not in objetos:
                nuevo, letras = self.nuevo(), interfaz.encode() + b"\0"
                self.pedir(registro, 0, datos[:4] + struct.pack("I", len(letras)) + letras + b"\0" * (-len(letras) % 4)
                           + struct.pack("II", 2 if interfaz == self.AVISADOR else 1, nuevo))
                objetos[interfaz] = nuevo
        self.aviso, self.quieto = self.nuevo(), False
        # La variante que no cuenta los videos: los de portada se repiten solos sin que nadie los vea
        self.pedir(objetos[self.AVISADOR], 2, struct.pack("III", self.aviso, self.ESPERA, objetos["wl_seat"]))
        self.sincronizar()

    def revisar(self):
        for objeto, evento, _ in self.sincronizar():
            if objeto == self.aviso:
                self.quieto = evento == 0
        return self.quieto


class Tele:
    """La aplicación: a lo más una copia, reconocida por el candado de su perfil."""

    def __init__(self, config):
        self.config = config
        self.salida = None
        self.quietud = None
        self.lectura, self.leido = None, 0

    def pid(self):
        try:
            pid = int(os.readlink(PERFIL + "/SingletonLock").rpartition("-")[2])
            with open(f"/proc/{pid}/cmdline", "rb") as archivo:
                orden = archivo.read().replace(b"\0", b" ")  # Chromium la reescribe con espacios
        except (OSError, ValueError):
            return None
        return pid if f"--user-data-dir={PERFIL} ".encode() in orden else None

    def preparar(self):
        tomar_escritorio()

    def abierta(self):
        return self.pid() is not None

    def abrir(self):
        tomar_escritorio()
        ejecutar([sys.executable, "-I", BASE + "/apuntar.py", self.salida or ""])
        # Unidad propia: sigue viva si el vigilante se reinicia, y systemd no admite otra igual
        ejecutar(["systemd-run", "--user", "--quiet", "--collect", "--unit=tele", "--property=KillMode=mixed",
                  sys.executable, BASE + "/tele.py"])

    def calentar(self):
        """Lee Chromium del disco antes de necesitarlo: tras reiniciar, la primera apertura es más rápida.

        Queda en la caché del sistema, que se libera sola si otro programa pide memoria."""
        if self.lectura and (self.lectura.poll() is None or time.monotonic() - self.leido < 3600):
            return
        archivos = [a for a in ("/usr/lib/chromium/" + n for n in ("chromium", "resources.pak", "icudtl.dat", "v8_context_snapshot.bin")) if os.path.isfile(a)]
        if archivos:
            self.leido = time.monotonic()
            self.lectura = subprocess.Popen(["nice", "-n", "10", "cat", *archivos], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def cerrar(self):
        self.dejar_quietud()
        pid = self.pid()
        if not pid:
            return
        proceso = os.pidfd_open(pid)
        try:
            # Primero igual que con «Salir», que guarda las sesiones; si no responde, SIGTERM
            for avisar in (lambda: self.avisar(signal.SIGUSR1), lambda: signal.pidfd_send_signal(proceso, signal.SIGTERM)):
                avisar()
                espera = select.poll()
                espera.register(proceso, select.POLLIN)
                if espera.poll(10000):
                    return
            anotar("Tele no se cerró")
        except ProcessLookupError:
            pass  # ya se había cerrado
        finally:
            os.close(proceso)

    def volver(self):
        self.avisar(signal.SIGUSR2)

    def pausar(self):
        self.avisar(signal.SIGWINCH)

    def modo(self):
        self.avisar(signal.SIGINT)

    def teclado(self):
        self.avisar(signal.SIGHUP)

    def avisar(self, cual):
        """Le habla a cerrar.py: SIGUSR1 sale de Tele, SIGUSR2 va un paso atrás, SIGWINCH pausa, SIGHUP teclado, SIGINT modo."""
        try:
            with open(PERFIL + "/cerrar.pid") as archivo:
                pid = int(archivo.read())
            with open(f"/proc/{pid}/cmdline", "rb") as archivo:
                if (BASE + "/cerrar.py").encode() in archivo.read():
                    os.kill(pid, cual)
        except (OSError, ValueError):
            anotar("Tele no recibió el aviso")

    def en_uso(self):
        """Si suena o se reproduce algo, o alguien tocó el ratón, el teclado o la pantalla táctil."""
        estado = subprocess.run(["busctl", "--user", "--timeout=2", "get-property",
                                 f"org.mpris.MediaPlayer2.chromium.instance{self.pid()}", "/org/mpris/MediaPlayer2",
                                 "org.mpris.MediaPlayer2.Player", "PlaybackStatus"], capture_output=True, text=True).stdout
        if "Playing" in estado:
            return True
        try:
            if self.quietud is None:
                tomar_escritorio()
                self.quietud = Quietud()
                return True  # empieza a contar
            return not self.quietud.revisar()
        except (OSError, KeyError, struct.error):
            self.dejar_quietud()
            return False

    def dejar_quietud(self):
        if self.quietud:
            self.quietud.enchufe.close()
            self.quietud = None


def ejecutar(orden):
    try:
        estado = os.waitstatus_to_exitcode(os.waitpid(os.posix_spawnp(orden[0], orden, os.environ), 0)[1])
    except OSError as error:
        estado = error
    if estado:
        anotar(f"Falló {os.path.basename(orden[-1]) or orden[0]}: {estado}")


def buscar_tele(config, salidas):
    if config["salida"] != "auto":
        return config["salida"] if salidas.get(config["salida"], (False,))[0] else None
    for nombre, (conectada, pantalla) in salidas.items():
        if conectada and pantalla not in config["ignorar"]:
            return nombre
    return None


class Escucha:
    """Espera avisos del kernel sin consultar en ciclo."""

    def __init__(self):
        self.sondeo = select.poll()
        self.hdmi = senales.abrir_avisos_hdmi()
        self.sondeo.register(self.hdmi, select.POLLIN)
        self.cec = {}
        self.signos = set()
        lectura, escritura = os.pipe2(os.O_NONBLOCK | os.O_CLOEXEC)
        self.tubo = lectura
        self.sondeo.register(lectura, select.POLLIN)
        signal.set_wakeup_fd(escritura)
        for numero in (signal.SIGTERM, signal.SIGINT, signal.SIGUSR2):
            signal.signal(numero, lambda n, _: self.signos.add(n))

    def escuchar_cec(self, salida):
        if salida in (c.salida for c in self.cec.values()):
            return
        try:
            cec = senales.Cec(salida)
        except OSError as error:
            anotar(f"CEC no disponible en {salida}: {error.strerror}")
            return
        self.cec[cec.fd] = cec
        self.sondeo.register(cec.fd, select.POLLIN | select.POLLPRI)

    def soltar_cec(self, fd):
        self.sondeo.unregister(fd)
        self.cec.pop(fd).cerrar()

    def esperar(self, segundos):
        """Devuelve (hubo aviso HDMI, [(cec, mensaje)])."""
        hdmi, mensajes = False, []
        for fd, _ in self.sondeo.poll(None if segundos is None else int(segundos * 1000) + 1):
            if fd == self.tubo:
                os.read(fd, 64)
            elif fd == self.hdmi.fileno():
                hdmi = senales.es_aviso_hdmi(self.hdmi)
            elif fd in self.cec:
                cec = self.cec[fd]
                try:
                    mensajes += [(cec, m) for m in cec.leer()]
                except OSError as error:
                    anotar(f"CEC se detuvo en {cec.salida}: {error.strerror}")
                    self.soltar_cec(fd)
        return hdmi, mensajes

    def terminar(self):
        for fd in list(self.cec):
            self.soltar_cec(fd)


def vigilar():
    config = leer_config()
    tele = Tele(config)
    control = Control(config, tele)
    escucha = Escucha()
    usa_hdmi, usa_cec = config["senal"] != "cec", config["senal"] != "hdmi"

    reposo = Reposo(config["sin_uso"], tele)
    latido = Latido(tele, lambda motivo: control.senal(False, motivo, firme=True))
    registro = Registro(BASE + "/encendidos.log")
    usa_control = config["control"] != "no"
    conectada = [False]
    remoto = mando.Mando(tele, PERFIL + "/en_servicio", PERFIL + "/puntero", config["puntero"])
    anota_hasta = 0

    def atender(cec, mensaje):
        codigo = mensaje[1]
        if mensaje[0] >> 4 == cec.logica:
            return  # lo mandó la propia Raspberry
        antes = control.encendida
        registro.mensaje(mensaje)
        if codigo == 0x90 and mensaje[0] >> 4 == 0 and len(mensaje) > 2:
            latido.respuesta(mensaje[2])
            return
        if codigo in (0x44, 0x8A) and len(mensaje) > 2:
            if time.monotonic() < anota_hasta:
                anotar_tecla(mensaje[2])
            if mensaje[2] not in APAGAR:
                control.tecla()
            if tele.abierta():
                reposo.usar()
            if config["control"] == "si":
                remoto.oprimir(mensaje[2])
                if codigo == 0x8A:  # Return de la Samsung: no avisa cuándo se suelta
                    remoto.soltar()
            return
        if codigo in (0x45, 0x8B):
            remoto.soltar()
            return
        elegida = senales.interpretar(mensaje, cec.fisica)
        if codigo == 0x36:
            control.apago()
        if elegida is not None:
            control.senal(elegida, "CEC " + senales.describir(mensaje),
                          firme=not elegida and senales.es_salida(mensaje, cec.fisica))
        if control.encendida != antes:  # se apagó y volvió sin cortar el HDMI
            registro.empezar()
            registro.mensaje(mensaje)
        if elegida is False and control.elegida and usa_control:  # aviso dudoso al encender
            cec.activar_control()
        if elegida and control.elegida:
            if tele.abierta():
                latido.pronto()
            else:
                tele.calentar()
        if usa_control and (codigo == 0x85 or elegida) and control.puede_contestar(codigo == 0x85):
            cec.confirmar()

    def revisar(inicio=False):
        salida = buscar_tele(config, senales.salidas())
        if salida and not conectada[0] and not inicio:
            control.encendio()
            registro.empezar()
            tele.calentar()
        if not usa_hdmi and not inicio and conectada[0] != (salida is not None):
            control.conexion(salida is not None)
        conectada[0] = salida is not None
        if salida and salida != tele.salida:
            tele.salida = salida
            for fd in list(escucha.cec):
                escucha.soltar_cec(fd)
        if salida and usa_cec:
            escucha.escuchar_cec(salida)
            for cec in escucha.cec.values():
                cec.enviado = registro.mensaje
        # Al arrancar con la tele ya conectada, solo cuenta si HDMI es la única señal:
        # si no, la tele podría estar en otra entrada.
        if usa_hdmi and not (inicio and usa_cec):
            control.senal(salida is not None, "HDMI conectado" if salida else "HDMI desconectado")

    anotar("Vigilante en marcha")
    revisar(inicio=True)
    control.elegida = tele.abierta()  # si se reinició con Tele a la vista, la tele ya la había elegido
    if control.elegida:
        control.anunciada = control.reloj()
        reposo.usar()
        latido.empezar()
    # Recién encendida la Raspberry no se sabe qué entrada muestra la tele: no se abre hasta que avise o llegue una tecla
    control.despertable = not control.elegida and time.monotonic() < 600
    estado = Estado(os.environ.get("XDG_RUNTIME_DIR", f"/run/user/{os.getuid()}") + "/tele-estado.json")
    try:
        while not escucha.signos & {signal.SIGTERM, signal.SIGINT}:
            estado.anotar(control.estado())
            hdmi, mensajes = escucha.esperar(min((f for f in (control.falta(), remoto.falta(), reposo.falta(), latido.falta()) if f is not None), default=None))
            if hdmi:
                revisar()
            for cec, mensaje in mensajes:
                atender(cec, mensaje)
            remoto.avanzar()
            if signal.SIGUSR2 in escucha.signos:
                escucha.signos.discard(signal.SIGUSR2)
                anota_hasta = time.monotonic() + 900
                anotar("Anota las teclas del control durante 15 minutos")
            if control.vencer():
                reposo.usar()
                latido.empezar()
                if usa_control:
                    for cec in escucha.cec.values():
                        cec.activar_control()
                remoto.apagar()  # al abrir se movió el puntero: la primera tecla lo vuelve a apartar
            latido.vencer(lambda: [c.preguntar_energia() for c in escucha.cec.values()])
            if reposo.vencer():
                remoto.apagar()
                control.despertable = control.elegida
    finally:
        tele.dejar_quietud()
        remoto.apagar()
        escucha.terminar()


def diagnosticar(minutos):
    escucha = Escucha()
    archivo = open(BASE + "/diagnostico.log", "a", encoding="utf-8")

    def registrar(texto):
        ahora = time.time()
        linea = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(ahora)) + f".{int(ahora % 1 * 10)}  {texto}"
        print(linea, flush=True)
        archivo.write(linea + "\n")
        archivo.flush()

    def estado():
        partes = []
        for nombre, (conectada, pantalla) in senales.salidas().items():
            partes.append(f"{nombre}: {'conectada ' + pantalla if conectada else 'desconectada'}")
        return "HDMI  " + " | ".join(partes)

    registrar(f"Empieza el diagnóstico, {minutos:g} minutos. Ctrl+C para terminar antes.")
    anterior = estado()
    registrar(anterior)
    for nombre in senales.salidas():
        escucha.escuchar_cec(nombre)
    for cec in escucha.cec.values():
        registrar(f"CEC   {cec.salida}: dirección {senales.direccion(cec.fisica)}")
    fisicas = {c.salida: c.fisica for c in escucha.cec.values()}
    fin = time.monotonic() + minutos * 60
    try:
        while not escucha.signos & {signal.SIGTERM, signal.SIGINT} and (falta := fin - time.monotonic()) > 0:
            hdmi, mensajes = escucha.esperar(falta)
            for cec in escucha.cec.values():
                if fisicas[cec.salida] != cec.fisica:
                    fisicas[cec.salida] = cec.fisica
                    registrar(f"CEC   {cec.salida}: dirección {senales.direccion(cec.fisica)}")
            for cec, mensaje in mensajes:
                efecto = {True: "  => eligió la Raspberry", False: "  => dejó la Raspberry", None: ""}
                registrar(f"CEC   {cec.salida}: {senales.describir(mensaje)}"
                          + efecto[senales.interpretar(mensaje, cec.fisica)])
            if hdmi:
                actual = estado()
                registrar(actual if actual != anterior else "HDMI  aviso sin cambio de estado")
                anterior = actual
    finally:
        escucha.terminar()
        registrar("Fin del diagnóstico")
        archivo.close()


if __name__ == "__main__":
    if sys.argv[1:2] == ["diagnostico"]:
        diagnosticar(float(sys.argv[2]) if len(sys.argv) > 2 else 5)
    elif len(sys.argv) == 1:
        vigilar()
    else:
        sys.exit(__doc__)
