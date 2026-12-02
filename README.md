# Filmin ES → MX

Web personal que reproduce el catálogo de **Filmin España** y, para cada título, te dice
**en qué plataforma de México está**: suscripción, gratis, con anuncios, renta o compra.

Sólo son archivos estáticos para GitHub Pages. No usa servidor ni base de datos, y la clave de la API
nunca llega al navegador.

## Cómo funciona

1. `scripts/build_catalog.py` consulta la API de [TMDB](https://www.themoviedb.org).
   TMDB sabe qué títulos tiene Filmin en España y dónde se puede ver cada uno en México,
   porque recibe esos datos de [JustWatch](https://www.justwatch.com/mx).
2. El script escribe `data/catalog.json` y `data/synopses.json`.
3. Una GitHub Action lo ejecuta cada lunes y sube los datos nuevos.
4. `index.html` lee esos JSON y muestra el catálogo con filtros.

## Puesta en marcha (unos 10 minutos)

1. **Clave de TMDB (gratis).** Crea una cuenta en themoviedb.org y ve a
   *Ajustes → API → Crear → Developer*. Copia la **API Key (v3)** o el **API Read Access Token**;
   el script acepta cualquiera de las dos.
2. **Repositorio.** Crea un repo (por ejemplo `filmin-mx`) y sube todo el contenido de esta carpeta,
   incluida la carpeta oculta `.github`.
3. **Secreto.** En el repo ve a *Settings → Secrets and variables → Actions → New repository secret*.
   Nómbralo `TMDB_API_KEY` y pega tu clave.
4. **Primera carga.** Ve a *Actions → Actualizar catálogo → Run workflow*. La primera vez tarda
   entre 5 y 15 minutos, según el tamaño del catálogo.
5. **Pages.** Ve a *Settings → Pages → Deploy from a branch → main / (root)*.
   Tu web queda en `https://<usuario>.github.io/filmin-mx/`.

Para probar en local:

```bash
TMDB_API_KEY=tu_clave python3 scripts/build_catalog.py --limit 40
python3 -m http.server 8000      # abre http://localhost:8000
```

## Qué incluye

- Búsqueda por título mexicano, español u original y por dirección.
- Filtros: película o serie, disponibilidad en México, plataforma, género, país, idioma y década.
- **Mis plataformas**: marcas las que tienes contratadas y filtras por ellas. Se guardan en el navegador.
- **Mi lista**: con ♥ guardas títulos para después, también en el navegador.
- **Novedades**: lo que entró a Filmin ES desde la actualización anterior. Empieza a funcionar a partir de la segunda ejecución.
- Ficha de cada título con sinopsis, títulos en España y original, enlaces a cada plataforma,
  la página de TMDB «Dónde verlo» con enlaces directos de JustWatch, Letterboxd e IMDb.
- Los filtros se guardan en la URL, así que puedes poner una búsqueda en favoritos.

## Limitaciones

- **El catálogo es el que conoce JustWatch, no la lista interna de Filmin.** Quedan fuera la mayoría
  de los cortos, los títulos de festivales con ventana corta y otros contenidos que JustWatch no indexa.
  Aun así cubre la gran mayoría del catálogo.
- La disponibilidad en México puede ir unos días por detrás de los cambios reales.
- Los botones de algunas plataformas abren su buscador (Netflix, Prime Video, Apple TV, MUBI…).
  El resto lleva a la página de TMDB, que enlaza directamente al título.

## Otros países

Puedes cambiar el origen o el destino con variables de entorno en el workflow, por ejemplo
`TARGET_REGION: AR` o `PROVIDER_MATCH: mubi` con `SOURCE_REGION: GB`.

---

Uso personal y no comercial. Este producto usa la API de TMDB, pero TMDB no lo respalda ni lo certifica.
Los datos de disponibilidad son de JustWatch. Sin relación con Filmin.
