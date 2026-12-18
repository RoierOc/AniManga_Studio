# Diccionario de Estudio: comprobación de fuentes

Estado: diccionario español con respaldo inglés en feature/language-study.
La ayuda española de frases sigue
procediendo de su pista real de subtítulos, independiente del diccionario.

## Analizador

SudachiPy 0.6.11 y SudachiDict Core 20260428 se instalaron y probaron en el
Python 3.14 local. Core incluye su licencia y es compatible con el formato
de esta versión. Son dependencias opcionales, sin GPU:

```bash
.venv/bin/python -m pip install -r requirements-study.txt
```

Tras instalar el motor, abrir Estudio → Japonés → Preparar diccionario.
El botón descarga JMdict inglés desde el HTTPS oficial
https://www.edrdg.org/pub/Nihongo/JMdict_e.gz con verificación TLS y límites.
También prepara HISPADIC español desde la copia fijada descrita abajo.
No descarga nada por abrir un episodio. «Actualizar diccionario» repite la
preparación conservando el índice anterior si falla. Actualizar periódicamente
para cumplir los requisitos del proveedor; la interfaz muestra la fecha.

Índice en data/study-dictionary/jmdict-en.sqlite (bajo DATA_ROOT configurable),
excluido de Git; incluye versión/hash, fecha, fuente y copia del aviso de
licencia. En la preparación verificada: 218.856 entradas, 81.821.696 bytes
de SQLite, descarga de aproximadamente 10 MB. No se guarda historial de
consultas ni se envía texto a terceros.

Pulsar una palabra japonesa pausa y muestra lectura, lema y definiciones
españolas si coinciden palabra y lectura; en ausencia de esa entrada usa
JMdict inglés. Segundo clic o Escape cierra sin reanudar. «Consultar frase» usa la
pista española. Mantiene fuente/tamaños; la fuente japonesa ya autoalojada
sirve de respaldo cuando la fuente elegida no contiene un glifo.

Las definiciones son acepciones posibles, no una traducción contextual
garantizada. Para vocabulario desconocido no se inventa lectura ni significado.

## Atribución

JMdict pertenece a James William Breen y Electronic Dictionary Research and
Development Group (EDRDG). Los componentes japonés/inglés se usan conforme a
su [licencia CC BY-SA 4.0](https://www.edrdg.org/edrdg/licence.html).
El índice derivado conserva esa licencia de datos, separada del código.
Popup y ajustes muestran atribución y enlace. SudachiPy y SudachiDict
conservan sus avisos/licencias en las distribuciones instaladas.

## Español y sentidos

Se incorpora HISPADIC 2010-07-06, de Abel Camarena Bernabeu, con aviso
CC BY-SA 3.0 dentro del propio recurso. Copia verificable en
[Kotoba](https://github.com/mistval/kotoba/blob/a0f8f984bf5dd8014527c6608d36b479ab622b07/cloud_functions/hispadic/hispadic.js),
revisión fija y SHA-256
87c4d60c37ab1a50a373501ae29ff4aaa0bac7ad58e6e4aad771306b4928c311.
Se decodifica únicamente la cadena JSON del envoltorio; nunca se ejecuta
JavaScript descargado. Índice separado hispadic-es.sqlite, preparación atómica,
31.105 entradas y 9.777.152 bytes en la comprobación local. La licencia y
atribución se conservan en el índice y se muestran en ajustes y popup.
La fuente es antigua y su cobertura menor que JMdict; no garantiza todas las
palabras ni traducciones contextuales. Los recursos no se incluyen en Git.

La [licencia EDRDG](https://www.edrdg.org/edrdg/licence.html) cubre los
componentes japonés/inglés de JMdict; los otros idiomas tienen titulares
separados. [WWWJDIC](https://www.edrdg.org/wwwjdic/wwwjdicinf.html) identifica
el español como combinación de HISPADIC y RUI, incluido con permiso de
Francisco Barberán. La [web original RUI](https://nichiza.com/diccionario-rui/)
describe uso gratuito online, pero no se ha encontrado una licencia que
permita incorporarlo a esta aplicación. No equiparar gratuidad a permiso
de redistribución. No se incorporan esas glosas españolas de JMdict/RUI:
el español procede exclusivamente del recurso HISPADIC identificado arriba.

Además, [EDRDG](https://www.edrdg.org/wiki/JMdict-EDICT_Dictionary_Project.html)
explica que las acepciones de idiomas distintos no están alineadas. No usar
el número de sentido para inferir correspondencia español/inglés.

## Transporte

La comprobación inicial de https://ftp.edrdg.org/pub/Nihongo/JMdict.gz falló
por certificado incompatible con el hostname. Se resolvió usando el HTTPS
oficial www.edrdg.org para JMdict_e.gz, sin desactivar verificación TLS.

## Validación y alcance pendiente

Motor real, rutas locales y flujo Chromium verificados con frases públicas.
La prueba con un capítulo japonés en el reproductor nativo queda pendiente;
no se ha modificado Rust ni sustituido el ejecutable instalado. El frontend
está compilado y el backend reiniciado. No hacer merge/push sin aprobación.
Extensión española: 8 pruebas backend y 8 frontend focalizadas superadas;
build correcto (aviso preexistente de chunks grandes). Componentes actuales
y API real verificados en Chromium a 1280×800 y 800×600, sin errores JS.
Revisión propia del diff; no revisión independiente. Falta la comprobación
del usuario con un capítulo en el reproductor nativo.
