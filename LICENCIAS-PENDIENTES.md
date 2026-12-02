# Inventario de Licencias Pendientes (Solo Lectura)

Este documento es un inventario interno de auditoría de archivos del repositorio que requieren revisión o retiro manual por parte del propietario. **No forma parte del sitio web desplegado** (excluido en `.vercelignore`).

---

## 1. Archivos en `image/`, `image/JLPT/`, `image/pdf/` y `manga/demo/` que parecen portadas o material oficial

| Archivo | Tamaño | Referenciado en (HTML / JS / CSS) |
| :--- | ---: | :--- |
| `image/genki.png` | 922,369 bytes | *Sin referencias directas detectadas en HTML/JS/CSS* |
| `image/genki1.png` | 1,577,393 bytes | *Sin referencias directas detectadas en HTML/JS/CSS* |
| `image/genki2.png` | 389,083 bytes | `index.html:77` |
| `image/genki2ejercicios.png` | 340,550 bytes | *Sin referencias directas detectadas en HTML/JS/CSS* |
| `image/genkiejercicios.png` | 367,402 bytes | *Sin referencias directadas detectadas en HTML/JS/CSS* |
| `image/GIONGO.png` | 851,738 bytes | `index.html:105`, `index.html:126`, `index.html:128` |
| `image/Kanken10.png` | 1,005,399 bytes | `index.html:100` |
| `image/kanken8.png` | 1,259,516 bytes | *Sin referencias directas detectadas en HTML/JS/CSS* |
| `image/Kanken9.png` | 8,981,862 bytes | `index.html:110` |
| `image/kanjimaster3.png` | 1,012,611 bytes | *Sin referencias directas detectadas en HTML/JS/CSS* |
| `image/kanjimaster4.png` | 5,284,541 bytes | *Sin referencias directas detectadas en HTML/JS/CSS* |
| `image/kanjimaster5.png` | 305,742 bytes | *Sin referencias directas detectadas en HTML/JS/CSS* |
| `image/yotsubato.png` | 2,244,631 bytes | `index.html:136` |
| `image/Sousou no Frieren.png` | 2,904,059 bytes | `index.html:151` |
| `image/Flying Witch.png` | 2,783,769 bytes | `index.html:146` |
| `image/また、同じ夢を見ていた.png` | 1,615,769 bytes | `index.html:141` |
| `image/milersan-novela1.png` | 60,181 bytes | *Sin referencias directas detectadas en HTML/JS/CSS* |
| `image/JLPT/JLPTinicio.png` | 196,202 bytes | `jlpt-simulador.html:205` |
| `image/JLPT/N5/27-n5.jpg` | 211,753 bytes | `js/jlpt-data.js:469` |
| `image/JLPT/N5/28-n5.png` | 202,255 bytes | `js/jlpt-data.js:483` |
| `image/JLPT/N5/EjemploN5GM1.png` | 48,722 bytes | `js/jlpt-data.js:570` |
| `image/JLPT/N5/EjemploN5GM2.png` | 210,038 bytes | `js/jlpt-data.js:780` |
| `image/JLPT/N5/EjemploN5GM3.png` | 391,533 bytes | `js/jlpt-data.js:848` |
| `image/JLPT/N5/EjemploN5GM3p1.png` | 145,947 bytes | `js/jlpt-data.js:864` |
| `image/JLPT/N5/Mondai1re.png` | 113,548 bytes | `js/jlpt-data.js:12`, `js/jlpt-data.js:120` |
| `image/JLPT/N5/Mondai2re.png` | 119,645 bytes | `js/jlpt-data.js:254` |
| `image/JLPT/N5/Mondai3re.png` | 123,462 bytes | `js/jlpt-data.js:362` |
| `image/JLPT/N5/Mondai4re.png` | 249,676 bytes | `js/jlpt-data.js:497` |
| `image/pdf/certificadojlpt.pdf` | 3,423,525 bytes | Comentario en `css/certificados.css:2` (plantilla visual de `js/certificados-jlpt.js`) |
| `manga/demo/vol1/000a.jpg` | 288,438 bytes | `index.html:131`, `js/mokuro-reader.js:3632` |
| `manga/demo/vol1/000b.jpg` | 376,821 bytes | `js/mokuro-reader.js:3632` |
| `manga/demo/vol1/001a.jpg` | 425,097 bytes | `js/mokuro-reader.js:3632` |
| `manga/demo/vol1/001b.jpg` | 372,635 bytes | `js/mokuro-reader.js:3632` |
| `manga/demo/vol1/002a.jpg` | 406,953 bytes | `js/mokuro-reader.js:3632` |
| `manga/demo/vol1/002b.jpg` | 393,914 bytes | `js/mokuro-reader.js:3632` |
| `manga/demo/vol1/vol1.mokuro` | 18,106 bytes | `js/mokuro-reader.js:3616` |

*(Nota adicional: `index.html:82` referencia `image/RTK.jpg`, archivo que no existe en `image/`, y `js/jlpt-data.js:73,92` referencia `mondai2_ejemplo.png` y `mondai2_instruccion.png`, que tampoco existen en `image/JLPT/N5/`).*

---

## 2. Pistas en `audio/musicafondo/` y `audio/sonidos/`

### `audio/musicafondo/` (10 pistas MP3)

| Archivo | Tamaño (bytes) | Tamaño aproximado |
| :--- | ---: | ---: |
| `Ambient 1.mp3` | 9,123,123 | 8.70 MB |
| `Ambient 2.mp3` | 7,339,480 | 7.00 MB |
| `Ambient 5.mp3` | 5,362,535 | 5.11 MB |
| `Ambient 6.mp3` | 5,442,996 | 5.19 MB |
| `Ambient 10.mp3` | 5,319,696 | 5.07 MB |
| `Light Ambience 1.mp3` | 5,351,015 | 5.10 MB |
| `Light Ambience 2.mp3` | 6,722,966 | 6.41 MB |
| `Light Ambience 3.mp3` | 5,442,966 | 5.19 MB |
| `Light Ambience 4.mp3` | 5,762,705 | 5.50 MB |
| `Light Ambience 5.mp3` | 5,602,836 | 5.34 MB |

*(Nota: también existe `audio/musicafondo/desktop.ini` de 120 bytes y `audio/desktop.ini` de 120 bytes, ignorados por `build.mjs`.)*

### `audio/sonidos/` (1 pista MP3)

| Archivo | Tamaño (bytes) | Tamaño aproximado |
| :--- | ---: | ---: |
| `Campanajaponesa.mp3` | 107,551 | 105.03 KB |

---

## 3. Dudas de licencia detectadas adicionalmente

1. **Fuentes `IntroRust` (`fonts/IntroRust.otf`, `fonts/IntroRustH2.otf`, `fonts/IntroRustL.otf`)**:
   - `fonts/readme.txt` y `fonts/readme.html` son archivos genéricos del portal `daFont.Style` (`DafontStyle.io`), no la licencia oficial del autor original (Fontfabric).
   - `readme.html` advierte: *"Please read the individual font license (if included) before using in commercial projects"*, pero no se incluye ningún archivo de licencia/EULA individual de Fontfabric que autorice `@font-face` web o uso comercial para esas variantes.
2. **Iconos e imágenes adicionales en `image/`**:
   - `image/anki-icon.png` (164,799 bytes): logotipo de Anki (marca de terceros).
   - `image/Paisaje1.jpg` (481,519 bytes), `image/olafondo.png` (1,278,194 bytes), `image/olafondo2.png` (1,268,897 bytes), `image/Vervideo.png` (4,436,050 bytes): verificar si son de creación propia o bancos con licencia.
3. **`audio/sonidos/Campanajaponesa.mp3`**:
   - No hay registro de autor, fuente ni licencia de este efecto de sonido en el repositorio.
4. **`js/panzoom.min.js`**:
   - El bundle minificado no conserva el comentario de licencia MIT ni el copyright de `anvaka/panzoom`.
5. **Plantilla `image/pdf/certificadojlpt.pdf` y `js/jlpt-data.js`**:
   - Además de usar imágenes oficiales/escaneadas del JLPT N5, `certificadojlpt.pdf` (3.42 MB) reproduce un formato visual de certificado JLPT; conviene retirarlo o sustituirlo por un diseño 100 % propio de Nihongo no Torii.
