# US towns and ZIP codes (src/core/data/us-places.json)

- **What:** names and center points of US places (cities, towns, census-designated places) and ZIP Code
  Tabulation Areas, for the town search in Hub’s settings.
- **Source:** US Census Bureau, 2025 Gazetteer Files, `2025_Gaz_place_national.zip` and
  `2025_Gaz_zcta_national.zip`, from https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html
  (downloaded 2026-12-08).
- **License:** public domain (a work of the US federal government). Commercial use allowed; no attribution
  required, given anyway in the file's `source` field.
- **Built by:** `node tools/build-places.mjs <place.txt> <zcta.txt> 2025` (names trimmed, coordinates
  rounded to 4 decimals, each ZIP linked to its nearest place). About 2.4 MB.
- **Known limits:** a ZIP's town is the nearest place by distance to its edge, so a few read oddly
  (94110 in San Francisco shows "near Daly City, CA", because San Francisco's official center point is
  offshore). The sun and weather use the ZIP's own location, so only the label is affected.
