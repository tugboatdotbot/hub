# Read-only feeds · v1

The [feed service](../../src/core/feeds.ts) provides seven readings for a wall or paired phone.
The first four reuse data Hub already collects. Lights, indoor conditions and air quality
stay off until the host opts in. No feed accepts actions.

## How the preview connects

1. Create one `new Feeds(db, changed)` per brain. Call `start()` with the wall and `stop()` before closing the database.
2. On the normal refresh and on `changed()`, call `snapshot(input)` once. Share that result across screens.
   Reading a snapshot makes no network requests. The callback can run during startup if an option is invalid.
3. Send each applet only its declared feed IDs. Keep settings, provider errors and raw signals in the brain.
   A catalog can list [FEED_SPECS](../../src/core/feed-spec.ts) without reading any household values.

```ts
const snapshot = feeds.snapshot({
  now: t, signals: ctx.signals, weatherError, spaceError, sampleTown: settings.town.sample,
  calendarCount: activeCalendars.length, eventCount: today.events.length, calendarFailed,
});
```

Count only enabled calendars. Set `calendarFailed` if the count failed or any enabled calendar
is unread, has an error or is too old under [the calendar rules](../../src/core/calendar.ts).
An empty day has a count of zero. A failed calendar has a null count. No event text, people,
locations or calendar addresses enter the feed.

## What a screen receives

[Version 1](../../src/core/feed-spec.ts) uses the registry key as the stable ID. Each result has
`id`, `name`, `status`, `asOf` (Unix milliseconds or null), `summary` and `values`. Use the
named values for calculations. Missing fields are null. Output always includes all seven IDs.

| ID | Values | Refresh | Stale after | Hide after |
|---|---|---|---|---|
| `weather` | Current NWS forecast hour, `tempC`, `rainPct` (precipitation probability) | 30 min | 90 min | 3 h |
| `space` | NOAA geomagnetic index `kp` | 10 min | 1 h | 6 h |
| `daylight` | `sunrise`, `sunset` in Unix milliseconds, `isDay` | Recompute | 1 min | 2 min |
| `calendar` | Today's event `count` | Recompute | 1 min | 2 min |
| `lights` | Counts `on`, `off`, `unknown`, `total` | 30 s | 45 s | 1 min |
| `indoor` | `tempC`, `humidityPct` | 30 s | 2 min | 10 min |
| `air` | US `aqi` | 30 min | 90 min | 3 h |

- `fresh` means a current report. Check each value for null. With partial coverage, show the unknown count alongside confirmed lights.
- `stale` means a saved reading. A failed refresh can mark it stale immediately. Show the age.
- `missing` covers absent, expired and unavailable data. If every selected light is unavailable,
  `total` and `unknown` remain useful. Both `on` and `off` are null.
- `error` means no usable reading after failure. Details stay private.
- `sample` identifies the sample town's weather and daylight or an explicit source fixture.
  Sample values expire too. Keep the sample label visible.

For daylight and calendar, `asOf` is the time the brain computed the result.
For Home Assistant it records the poll time. It cannot establish that a device physically responded.
If a page loses its connection to the brain, use the last snapshot's clock plus elapsed time
to hide expired values. The painting and local features can continue without the lighting PC.

## Optional host configuration

Set variables only for the chosen brain process. Omit them to disable all additional reads.
Offline, test and sample launches ignore these opt-ins, including `--no-weather` and the standalone
trial's `--offline`. Restarting the reader picks up new options. Each read has a five-second
deadline, a 64 KiB response limit and no redirects. The brain keeps optional results in memory
and drops them on stop. The [tests](../../tests/feeds.test.ts) simulate both providers.

### Home Assistant

Use a process-private `MEADOW_FEEDS_HA_TOKEN` and set `MEADOW_FEEDS_HA` to JSON like this fictional example.
Omit unused fields. Choose at most 16 lights and one distinct sensor per measurement.

```json
{
  "version": 1,
  "enabled": true,
  "origin": "https://example.local:8123",
  "lights": ["light.example_a", "light.example_b"],
  "temperature": "sensor.example_temperature",
  "humidity": "sensor.example_humidity",
  "usAqi": "sensor.example_us_aqi"
}
```

The [reader](../../src/core/feed-sources.ts) uses only [GET for a single entity](https://contributors.home-assistant.io/core/internals/rest-api/#get-apistatesentity_id).
It never requests the full inventory, occupancy or history. The credential can have broader
rights than this reader. Keep it out of command arguments, Git, SQLite, browser storage and logs.
Use a dedicated least-privilege account. Motion rules stay in Home Assistant.

Prefer HTTPS. The origin accepts a private IPv4 address, an HTTPS `.local` name or loopback
(`localhost` or `127.0.0.1`). Plain HTTP to a private IPv4 address requires `"allowHttp": true`
and exposes the credential in transit. Paths, embedded credentials and public origins are rejected.
Temperature requires °C or °F, humidity requires percent, and `usAqi` must represent the US index.
An unavailable sensor cannot supply a zero.

### Optional public air quality

As an alternative to `usAqi`, set `MEADOW_FEEDS_AIR` to an explicitly chosen point.
This example uses Berlin. Configuring both air sources blocks both air reads.

```json
{"version": 1, "enabled": true, "latitude": 52.5, "longitude": 13.4}
```

Only the separately supplied coordinates, rounded to one decimal place, go to
[Open-Meteo](https://open-meteo.com/en/docs/air-quality-api). The request never takes the
household town or the Home Assistant token. It asks for the current modeled US AQI and uses
the model's own timestamp. Preserve the estimate label and credit **CAMS ENSEMBLE via Open-Meteo**
where shown. [Free API terms](https://open-meteo.com/en/terms) limit this option to noncommercial
use and require attribution under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Review the service terms before any commercial release.

## Check or extend

Run `node tests/all.mjs --only feeds --only lighting` from the repository root.
To add a feed, declare the fields, units, privacy and timing in the registry, add a fixed reader
and snapshot mapping, and test its failure, expiry and privacy cases offline. Keep IDs and units
stable within v1. Change the version for incompatible meanings or shapes.
