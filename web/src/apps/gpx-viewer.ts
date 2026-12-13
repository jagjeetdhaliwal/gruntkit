// GPX viewer: a GPX, KML, KMZ or GeoJSON track drawn on a map, with its distance, climb,
// elevation profile and bounds. The file is read in this page and never sent anywhere.
// The map is MapLibre GL JS (BSD-3-Clause) over a low-zoom world basemap from this site's own
// /vendor/ path (a Protomaps build of OpenStreetMap data, read in pieces with range requests);
// no third-party tile server is asked for anything. Without the basemap, or without WebGL,
// the track is still drawn, on a plain background.
import type { ChartTheme } from '../../../src/engines/data/chart.ts';
import { readGeoFile, type FeatureCollection, type Position } from '../../../src/engines/geo/formats.ts';
import { distanceText, durationText, heightText, profileSvg, trackLines, trackStats, type TrackStats } from '../../../src/engines/geo/track.ts';
import { gpxViewerMeta } from './meta.ts';
import { Scope, cssVar, filePicker, h, select, setStatus, statusLine } from './dom.ts';
import type { WebApp } from './types.ts';

/** The basemap build served at /vendor/protomaps/<version>/ (see scripts/upload-vendor.ts). */
export const BASEMAP_VERSION = '20261210';
export const BASEMAP_PATH = `/vendor/protomaps/${BASEMAP_VERSION}/world-z6.pmtiles`;
export const BASEMAP_CREDIT = '© OpenStreetMap contributors';
const TRACK_COLOUR = '#d6336c';

/** True when the basemap answers a range request with a PMTiles header. */
async function basemapReady(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { headers: { Range: 'bytes=0-6' } });
    if (!response.ok) return false;
    const head = new TextDecoder().decode((await response.arrayBuffer()).slice(0, 7));
    return head === 'PMTiles';
  } catch {
    return false;
  }
}

/** The track drawn as SVG in Web Mercator, on a plain background: for when WebGL is missing. */
function svgMap(fc: FeatureCollection, stats: TrackStats): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const merc = (p: Position): [number, number] => [p[0]!, -Math.log(Math.tan(Math.PI / 4 + (p[1]! * Math.PI) / 360)) * (180 / Math.PI)];
  const b = stats.bounds!;
  const [x0, y1] = merc([b.west, b.south]);
  const [x1, y0] = merc([b.east, b.north]);
  const span = Math.max(x1 - x0, y1 - y0, 1e-6);
  const pad = span * 0.08;
  svg.setAttribute('viewBox', `${x0 - pad} ${y0 - pad} ${x1 - x0 + 2 * pad} ${y1 - y0 + 2 * pad}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Track drawn without a basemap');
  const width = span / 250;
  for (const line of trackLines(fc).lines) {
    for (const part of line.parts) {
      const path = document.createElementNS(ns, 'polyline');
      path.setAttribute('points', part.map((p) => merc(p).join(',')).join(' '));
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', TRACK_COLOUR);
      path.setAttribute('stroke-width', String(width * 2));
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('stroke-linecap', 'round');
      svg.append(path);
    }
  }
  for (const f of fc.features) {
    if (f.geometry?.type !== 'Point') continue;
    const [cx, cy] = merc(f.geometry.coordinates);
    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('cx', String(cx));
    dot.setAttribute('cy', String(cy));
    dot.setAttribute('r', String(width * 4));
    dot.setAttribute('fill', '#1c7ed6');
    const name = typeof f.properties?.name === 'string' ? f.properties.name : '';
    if (name) dot.append(Object.assign(document.createElementNS(ns, 'title'), { textContent: name }));
    svg.append(dot);
  }
  return svg;
}

/** "1 Jun 2026, 09:00 to 09:45 UTC": the track's times without the ISO T and Z (the date is given once if it is the same). */
function timeSpan(start: string, end: string): string {
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const a = new Date(start), b = new Date(end);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return `${start} to ${end}`;
  const sameDay = day.format(a) === day.format(b);
  return `${day.format(a)}, ${hour.format(a)} to ${sameDay ? '' : `${day.format(b)}, `}${hour.format(b)} UTC`;
}

/** The named waypoints: their names and where they are. */
function waypoints(fc: FeatureCollection): { name: string; at: Position }[] {
  return fc.features.flatMap((f) => {
    if (f.geometry?.type !== 'Point') return [];
    const name = typeof f.properties?.name === 'string' ? f.properties.name.trim() : '';
    return [{ name: name || 'Waypoint', at: f.geometry.coordinates }];
  });
}

type MapLibre = typeof import('maplibre-gl');
let library: Promise<{ maplibre: MapLibre; Protocol: typeof import('pmtiles').Protocol; layers: typeof import('@protomaps/basemaps').layers; namedFlavor: typeof import('@protomaps/basemaps').namedFlavor }> | undefined;
/** MapLibre, the PMTiles reader and the basemap style, loaded the first time a track is opened. */
const loadLibrary = () => (library ??= Promise.all([
  import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'), import('maplibre-gl/dist/maplibre-gl.css'), import('pmtiles'), import('@protomaps/basemaps'),
]).then(([maplibre, worker, , pmtiles, basemaps]) => {
  maplibre.setWorkerUrl(worker.default);
  const protocol = new pmtiles.Protocol();
  maplibre.addProtocol('pmtiles', protocol.tile);
  return { maplibre, Protocol: pmtiles.Protocol, layers: basemaps.layers, namedFlavor: basemaps.namedFlavor };
}).catch((error: unknown) => { library = undefined; throw error; }));

export const gpxViewer: WebApp = {
  ...gpxViewerMeta,
  mount(root) {
    const scope = new Scope();
    const status = statusLine('Open a GPX, KML, KMZ or GeoJSON file. It is read in this page and not uploaded.');
    const mapBox = h('div', { className: 'gpx-map', attrs: { 'data-testid': 'gpx-map' } });
    mapBox.style.cssText = 'width:100%;height:60vh;min-height:320px;border-radius:8px;overflow:hidden;background:#eef1f4;position:relative';
    mapBox.hidden = true;
    const mapNote = h('p', { className: 'note' });
    const facts = h('div');
    const profile = h('div', { className: 'wa-chart' });
    const units = select([['metric', 'Kilometres and metres'], ['imperial', 'Miles and feet']], 'metric');
    units.setAttribute('aria-label', 'Units');
    const controls = h('div', { className: 'wa-row', hidden: true }, units);
    let current: { fc: FeatureCollection; stats: TrackStats; name: string } | undefined;
    let map: import('maplibre-gl').Map | undefined;
    scope.add(() => map?.remove());

    const theme = (): ChartTheme => ({ ink: cssVar('--text'), dim: cssVar('--dim'), line: cssVar('--line'), accent: TRACK_COLOUR, panel: cssVar('--panel') });
    const showFacts = () => {
      if (!current) return;
      const { stats } = current;
      const u = units.value as 'metric' | 'imperial';
      const rows: [string, string][] = [
        ['Distance', distanceText(stats.metres, u)],
        ['Points', `${stats.points.toLocaleString('en')} in ${stats.lines.length} line${stats.lines.length === 1 ? '' : 's'}`],
        ['Climb', stats.minEle === undefined ? 'no elevations in the file' : `${heightText(stats.gain, u)} up, ${heightText(stats.loss, u)} down`],
        ['Elevation', stats.minEle === undefined ? '-' : `${heightText(stats.minEle, u)} to ${heightText(stats.maxEle!, u)}`],
      ];
      if (stats.seconds !== undefined) rows.push(['Time', `${durationText(stats.seconds)} (${stats.start && stats.end ? timeSpan(stats.start, stats.end) : 'times unknown'})`]);
      if (stats.bounds) rows.push(['Bounds', `${stats.bounds.south.toFixed(5)}, ${stats.bounds.west.toFixed(5)} to ${stats.bounds.north.toFixed(5)}, ${stats.bounds.east.toFixed(5)}`]);
      if (stats.waypoints) {
        // Name each waypoint, as the map shows them only as dots.
        const list = waypoints(current.fc).slice(0, 50).map((w) => `${w.name} (${w.at[1]!.toFixed(5)}, ${w.at[0]!.toFixed(5)})`);
        rows.push(['Waypoints', `${stats.waypoints}: ${list.join('; ')}${stats.waypoints > 50 ? '; …' : ''}`]);
      }
      facts.replaceChildren(h('div', { className: 'wa-table-wrap' }, h('table', { className: 'wa-table', attrs: { 'data-testid': 'gpx-facts' } }, h('tbody', {},
        ...rows.map(([k, v]) => h('tr', {}, h('th', { scope: 'row', textContent: k }), h('td', { textContent: v })))))));
      // The profile in the page's colours (the tool's own copy uses fixed light ones).
      const svg = profileSvg(stats, u, 120, theme());
      if (svg) {
        const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
        profile.replaceChildren(document.importNode(parsed.documentElement, true));
      } else profile.replaceChildren();
    };

    const drawFallback = (reason: string) => {
      if (!current) return;
      map?.remove();
      map = undefined;
      mapBox.replaceChildren(svgMap(current.fc, current.stats));
      mapBox.dataset.renderer = 'svg';
      mapNote.textContent = `${reason} The track is drawn on a plain background.`;
    };

    const drawMap = async () => {
      if (!current) return;
      const { fc, stats } = current;
      const turn = current;
      const [ready, loaded] = await Promise.all([basemapReady(BASEMAP_PATH), loadLibrary().then((l) => l, () => undefined)]);
      if (scope.done || current !== turn) return;
      if (!loaded) { drawFallback('The map library could not be loaded.'); return; }
      const lib = loaded;
      const basemap = ready
        ? lib.layers('protomaps', lib.namedFlavor('light'), { lang: 'en' }).filter((layer) => layer.type !== 'symbol')
        : [{ id: 'background', type: 'background' as const, paint: { 'background-color': '#eef1f4' } }];
      const style: import('maplibre-gl').StyleSpecification = {
        version: 8,
        sources: {
          ...(ready ? { protomaps: { type: 'vector', url: `pmtiles://${new URL(BASEMAP_PATH, location.href).href}`, attribution: BASEMAP_CREDIT } } : {}),
          track: { type: 'geojson', data: fc as unknown as GeoJSON.FeatureCollection },
        },
        layers: [
          ...basemap,
          { id: 'track-casing', type: 'line', source: 'track', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 6 } },
          { id: 'track-line', type: 'line', source: 'track', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': TRACK_COLOUR, 'line-width': 3 } },
          { id: 'track-points', type: 'circle', source: 'track', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#1c7ed6', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } },
        ],
      } as import('maplibre-gl').StyleSpecification;
      map?.remove();
      mapBox.replaceChildren();
      const b = stats.bounds!;
      try {
        map = new lib.maplibre.Map({
          container: mapBox, style, attributionControl: { compact: false }, maxZoom: 18, dragRotate: false,
          bounds: [[b.west, b.south], [b.east, b.north]], fitBoundsOptions: { padding: 40, maxZoom: 16 },
        });
      } catch {
        drawFallback('This browser cannot draw WebGL maps.');
        return;
      }
      // Fit again once the map has its final size (its style sheet may arrive after it starts).
      const fit = map;
      fit.once('load', () => { fit.resize(); fit.fitBounds([[b.west, b.south], [b.east, b.north]], { padding: 40, maxZoom: 16, duration: 0 }); });
      map.addControl(new lib.maplibre.NavigationControl({ showCompass: false }));
      // A waypoint's name in a popup when its dot is clicked or tapped.
      const shown = map;
      shown.on('click', 'track-points', (event) => {
        const point = event.features?.[0];
        if (point?.geometry.type !== 'Point') return;
        const name = typeof point.properties?.name === 'string' && point.properties.name.trim() ? point.properties.name : 'Waypoint';
        new lib.maplibre.Popup({ closeButton: true }).setLngLat(point.geometry.coordinates as [number, number]).setText(name).addTo(shown);
      });
      shown.on('mouseenter', 'track-points', () => { shown.getCanvas().style.cursor = 'pointer'; });
      shown.on('mouseleave', 'track-points', () => { shown.getCanvas().style.cursor = ''; });
      map.addControl(new lib.maplibre.ScaleControl({ unit: units.value === 'imperial' ? 'imperial' : 'metric' }));
      mapBox.dataset.renderer = 'webgl';
      mapBox.dataset.basemap = ready ? 'yes' : 'no';
      mapNote.textContent = ready
        ? `Basemap: OpenStreetMap data (${BASEMAP_CREDIT}, ODbL) from a Protomaps build, served by this site; it shows detail down to about country and region level.`
        : 'The basemap could not be loaded, so the track is drawn on a plain background.';
      // Tiles that fail later (offline, say) leave the background and the track in place.
      map.on('error', () => { if (map && !map.loaded()) mapNote.textContent = 'Some map tiles could not be loaded; the track is still drawn.'; });
    };

    const open = async (file: File) => {
      try {
        const read = readGeoFile({ name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
        const stats = trackStats(read.fc);
        if (!stats.bounds) throw new Error('it has no points or lines to show');
        if (scope.done) return;
        current = { fc: read.fc, stats, name: file.name };
        mapBox.hidden = controls.hidden = false;
        setStatus(status, `${file.name} (${read.format.toUpperCase()}): ${stats.lines.length} line${stats.lines.length === 1 ? '' : 's'}, ${stats.points.toLocaleString('en')} points${stats.waypoints ? `, ${stats.waypoints} waypoint${stats.waypoints === 1 ? '' : 's'}` : ''}.`, 'ok');
        showFacts();
        await drawMap();
      } catch (error) {
        setStatus(status, `${file.name}: ${(error as Error).message}`, 'error');
      }
    };
    units.addEventListener('change', () => { showFacts(); if (map) void drawMap(); });

    root.append(
      filePicker('Track file', '.gpx,.kml,.kmz,.geojson,.json', (file) => void open(file), root, 'GPX, KML, KMZ or GeoJSON. Drag to pan, scroll or pinch to zoom.'),
      status, controls, mapBox, mapNote, facts, profile,
    );
    return scope.dispose;
  },
};

