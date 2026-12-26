"""Lee y ordena servicios.txt. Es la única lista: el botón Ordenar cambia el orden de sus líneas."""
import json
import os
import re
import unicodedata
from pathlib import Path
from urllib.parse import urlsplit

BASE = Path(__file__).resolve().parent
LISTA = BASE / "servicios.txt"
DATOS = BASE / "extension" / "datos.json"
TAMANO = BASE / "tamano.txt"
LOGOS = BASE / "extension" / "logos"


def leer_linea(linea):
    """Devuelve (nombre, dirección), None si es comentario o vacía, o False si está mal escrita."""
    linea = linea.strip()
    if not linea or linea.startswith("#"):
        return None
    nombre, _, url = (parte.strip() for parte in linea.partition("|"))
    try:
        partes = urlsplit(url)
        valida = partes.scheme == "https" and bool(partes.hostname)
    except ValueError:
        valida = False
    return (nombre, url) if nombre and valida else False


def leer_texto():
    return LISTA.read_text(encoding="utf-8-sig") if LISTA.exists() else ""


def clave_logo(nombre):
    """«Prime Video» usa extension/logos/primevideo.svg o .png"""
    simple = unicodedata.normalize("NFKD", nombre.lower()).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", simple)


def buscar_logo(clave):
    """Sin archivo se muestra la inicial."""
    for tipo in ("svg", "png"):
        if clave and (LOGOS / f"{clave}.{tipo}").is_file():
            return f"logos/{clave}.{tipo}"
    return None


def leer_fondos():
    archivo = LOGOS / "fondos.txt"
    texto = archivo.read_text(encoding="utf-8-sig") if archivo.exists() else ""
    return dict(re.findall(r"(?m)^(\w+)[ \t]*=[ \t]*(#[0-9a-fA-F]{6})[ \t]*$", texto))


def leer_tamanos():
    """{"general": 1.5, "netflix": 1.25}; lo que no sea un porcentaje de 50 a 300 no cuenta."""
    texto = TAMANO.read_text(encoding="utf-8-sig") if TAMANO.exists() else ""
    pares = re.findall(r"(?m)^([^#=\n]+)=[ \t]*(\d{2,3})[ \t]*%?[ \t]*$", texto)
    return {clave_logo(nombre): int(valor) / 100 for nombre, valor in pares if 50 <= int(valor) <= 300}


def leer_puntero():
    """Segundos para esconder el puntero, de vigilante.conf; 0 = nunca."""
    archivo = BASE / "vigilante.conf"
    texto = archivo.read_text(encoding="utf-8-sig") if archivo.exists() else ""
    valor = re.search(r"(?m)^puntero[ \t]*=[ \t]*(\d+(?:\.\d+)?)[ \t]*$", texto)
    return float(valor[1]) if valor else 3


def leer_marca():
    """Marca opcional del menú: extension/marca.png y el texto de marca.txt, que va a su derecha."""
    archivo = BASE / "marca.txt"
    texto = archivo.read_text(encoding="utf-8-sig").strip() if archivo.exists() else ""
    return {"logo": (BASE / "extension/marca.png").exists(), "texto": texto[:20]}


def escribir(ruta, texto):
    """Escribe completo o nada, para no dejar el archivo a medias."""
    temporal = ruta.with_name(ruta.name + ".nuevo")
    temporal.write_text(texto, encoding="utf-8")
    os.replace(temporal, ruta)


def guardar_datos():
    servicios, avisos, fondos, tamanos = [], [], leer_fondos(), leer_tamanos()
    for numero, linea in enumerate(leer_texto().splitlines(), 1):
        dato = leer_linea(linea)
        if dato:
            clave = clave_logo(dato[0])
            servicios.append({"nombre": dato[0], "url": dato[1],
                              "logo": buscar_logo(clave), "fondo": fondos.get(clave),
                              "zoom": tamanos.get(clave, tamanos.get("general", 1))})
        elif dato is False:
            avisos.append(f"Línea {numero} de servicios.txt: usa «Nombre | https://dirección».")
    escribir(DATOS, json.dumps({"servicios": servicios, "avisos": avisos, "puntero": leer_puntero(), "marca": leer_marca()}, ensure_ascii=False))


def ordenar(urls):
    """Reacomoda solo las líneas de servicios; comentarios y líneas mal escritas no se mueven."""
    lineas = leer_texto().splitlines()
    lugares = [i for i, linea in enumerate(lineas) if leer_linea(linea)]
    puesto = {url: i for i, url in enumerate(urls)}
    nuevas = sorted((lineas[i] for i in lugares),
                    key=lambda linea: puesto.get(leer_linea(linea)[1], len(puesto)))
    for i, linea in zip(lugares, nuevas):
        lineas[i] = linea
    escribir(LISTA, "\n".join(lineas) + "\n")
    guardar_datos()
