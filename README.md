# Tele

Menú de streaming para la televisión, hecho para una Raspberry Pi con escritorio Wayland. Se abre solo cuando la tele elige la entrada HDMI de la Raspberry, se cierra cuando la deja y se maneja con el control remoto de la tele (HDMI-CEC).

Todo está hecho con Python y una extensión local de Chromium. No abre puertos ni manda datos a ningún servidor propio.

## Qué hace

- Muestra tus servicios a pantalla completa; el orden se cambia desde el propio menú.
- Las flechas del control saltan entre los botones y miniaturas del menú y de los servicios, y OK abre lo elegido.
- Donde las flechas no alcancen, el rojo o el amarillo cambian a un puntero. Cada servicio recuerda el modo que usaste.
- Return va un paso atrás, Exit o el botón azul vuelven al menú y el verde abre el teclado en pantalla.
- Play, pausa, adelantar y retroceder controlan el video. Las flechas también adelantan o retroceden 10 segundos y abren los controles, el audio y los subtítulos.
- Se cierra sola tras 30 minutos sin video, música ni uso, y una tecla del control la vuelve a abrir si la tele sigue en esa entrada.
- Tus sesiones se guardan solo en tu equipo, en la carpeta `perfil`, que Git ignora. **No la compartas ni la subas.**

## Requisitos

Raspberry Pi OS con escritorio (labwc) y una tele con HDMI-CEC. En Samsung se llama Anynet+. Se probó en Raspberry Pi OS basado en Debian 13.

```bash
sudo apt install chromium python3-gi gir1.2-gtk-3.0 libgtk-layer-shell0 squeekboard fonts-nunito-sans
```

## Instalar

Descarga este repositorio en la carpeta que quieras y, dentro de ella, ejecuta:

```bash
bash instalar.sh
```

Crea un acceso en el menú de aplicaciones y un servicio de tu usuario que vigila la tele. Si mueves la carpeta o descargas una versión nueva, cierra Tele y vuelve a ejecutarlo.

## Configurar

| Archivo | Para qué sirve |
| --- | --- |
| `servicios.txt` | Los servicios del menú: `Nombre \| https://dirección` |
| `tamano.txt` | El tamaño de las páginas en la tele |
| `vigilante.conf` | La salida HDMI, las esperas para abrir y cerrar, el cierre por falta de uso (`sin_uso`) y el control remoto |

Si tienes otra pantalla conectada, escribe su nombre en `ignorar`, dentro de `vigilante.conf`. Para ver los nombres y lo que avisa la tele durante dos minutos, sin abrir ni cerrar nada:

```bash
python3 vigilante.py diagnostico 2
```

Si al encender la tele en la Raspberry las flechas no responden hasta cambiar de canal, pon `contestar_al_encender = si` en `vigilante.conf`. Después, enciende la tele en un canal y comprueba que se quede ahí; si se cambia sola a la Raspberry, regrésalo a `no`.

## Logos

El repositorio no incluye logos de los servicios, porque son marcas de sus dueños; el menú muestra la inicial de cada uno. Para usar un logo, guárdalo en `extension/logos/` con el nombre del servicio en minúsculas, sin espacios ni símbolos: `primevideo.svg` o `primevideo.png`. El color de fondo de cada uno se cambia en `extension/logos/fondos.txt`.

También puedes poner tu propia marca en la esquina del menú, con una imagen en `extension/marca.png` y un texto corto en `marca.txt`. Las dos son opcionales y Git las ignora.

Este proyecto no tiene relación con los servicios que se mencionan. Cada uno necesita tu propia cuenta.
