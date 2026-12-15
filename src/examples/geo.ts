import type { Examples } from './types.ts';
import './geo-fixtures.ts';

// UTM eastings and northings were checked against Snyder's series (Map Projections: A Working
// Manual, USGS 1987), worked separately in Python; they agree to a millimetre. The Vincenty
// distance is the worked example in Vincenty (1975), Flinders Peak to Buninyong.

const HAND = 'worked by hand';
const SNYDER = 'Snyder (1987) transverse Mercator series, in Python';

export const geoExamples: Examples = {
  'gpx-to-kml': [
    {
      title: 'a GPX ride to KML, times kept as a gx:Track',
      args: { input: { fixture: 'geo-gpx' } },
      expect: {
        contains: ['<name>Morning ride</name>', '<Placemark>\n    <name>Big Ben</name>\n    <Point><coordinates>-0.1246,51.5007,12</coordinates></Point>', '<gx:Track><when>2024-05-01T08:00:00Z</when>', '<gx:coord>-0.122 51.502 12.5</gx:coord></gx:Track>'],
        data: { from: 'gpx', to: 'kml', contents: '1 Point, 1 LineString' },
        files: { count: 1, type: 'application/vnd.google-earth.kml+xml' },
      },
      source: HAND,
    },
    {
      title: 'KML back to GPX',
      args: { input: { fixture: 'geo-kml' }, to: 'gpx' },
      expect: { contains: ['<wpt lat="51.5055" lon="-0.0754"><name>Tower Bridge</name></wpt>', '<name>Walk</name>', '<trkpt lat="51.501" lon="-0.11"/>'], files: { count: 1, contains: ['<gpx version="1.1"'] } },
      source: HAND,
    },
  ],
  'kml-to-geojson': [
    {
      title: 'folders, descriptions and extended data become properties',
      args: { input: { fixture: 'geo-kml' } },
      expect: {
        text: '{"type":"FeatureCollection","features":[\n{"type":"Feature","geometry":{"type":"Polygon","coordinates":[[[-0.18,51.5],[-0.15,51.5],[-0.15,51.51],[-0.18,51.51],[-0.18,51.5]]]},"properties":{"name":"Hyde Park","description":"Royal park","area_ha":"142","folder":"Parks"}},\n{"type":"Feature","geometry":{"type":"Point","coordinates":[-0.0754,51.5055]},"properties":{"name":"Tower Bridge"}},\n{"type":"Feature","geometry":{"type":"LineString","coordinates":[[-0.1,51.5],[-0.11,51.501]]},"properties":{"name":"Walk"}}\n]}\n',
        files: { count: 1, type: 'application/geo+json' },
      },
      source: HAND,
    },
    { title: 'a KMZ is unzipped first', args: { input: { fixture: 'geo-kmz' } }, expect: { data: { from: 'kmz', features: 3 } }, source: HAND },
    { title: 'GPX works too, with track times', args: { input: { fixture: 'geo-gpx' } }, expect: { contains: ['"times":["2024-05-01T08:00:00Z","2024-05-01T08:00:10Z","2024-05-01T08:00:20Z"]', '"coordinates":[-0.1246,51.5007,12]'] }, source: HAND },
    { title: 'GeoJSON to KMZ', args: { input: { fixture: 'geo-geojson' }, to: 'kmz' }, expect: { contains: ['GEOJSON to KMZ: 1 Point, 1 Polygon'], files: { count: 1, type: 'application/vnd.google-earth.kmz' } }, source: HAND },
  ],
  'csv-to-geojson': [
    {
      args: { input: 'name,lat,lng,visitors\nBig Ben,51.5007,-0.1246,1000\nNowhere,,,0\nEiffel Tower,48.8584,2.2945,7000000' },
      expect: {
        text: '{"type":"FeatureCollection","features":[\n{"type":"Feature","geometry":{"type":"Point","coordinates":[-0.1246,51.5007]},"properties":{"name":"Big Ben","visitors":1000}},\n{"type":"Feature","geometry":{"type":"Point","coordinates":[2.2945,48.8584]},"properties":{"name":"Eiffel Tower","visitors":7000000}}\n]}\n',
        data: { features: 2, skippedRows: [3], columns: { lat: 'lat', lon: 'lng' } },
      },
      source: HAND,
    },
    { title: 'GeoJSON points back to CSV', args: { input: '{"type":"FeatureCollection","features":[{"type":"Feature","geometry":{"type":"Point","coordinates":[-0.1246,51.5007]},"properties":{"name":"Big Ben"}}]}' }, expect: { text: 'latitude,longitude,name\n51.5007,-0.1246,Big Ben' }, source: HAND },
    { title: 'no coordinate columns', args: { input: 'name,city\nA,B' }, expect: { error: 'No latitude and longitude columns' } },
  ],
  'shapefile-to-geojson': [
    {
      title: 'a zipped point shapefile with its attribute table',
      args: { input: [{ fixture: 'geo-shapefile' }] },
      expect: { text: '{"type":"FeatureCollection","features":[\n{"type":"Feature","geometry":{"type":"Point","coordinates":[-0.1246,51.5007]},"properties":{"NAME":"Big Ben","HEIGHT":96}},\n{"type":"Feature","geometry":{"type":"Point","coordinates":[2.2945,48.8584]},"properties":{"NAME":"Eiffel Tower","HEIGHT":330}}\n]}\n' },
      source: 'shapefile built byte by byte from the Esri technical description (1998)',
    },
    { title: 'GeoJSON to a zipped shapefile, one per geometry type', args: { input: [{ fixture: 'geo-geojson' }] }, expect: { text: 'landmarks_points.shp: 1 point\nlandmarks_polygons.shp: 1 polygon', files: { count: 1, type: 'application/zip' } }, source: HAND },
  ],
  'fit-to-gpx': [
    {
      title: 'a FIT ride, with a point without GPS left out',
      args: { input: { fixture: 'geo-fit' } },
      expect: {
        contains: ['<name>Cycling</name>', '<trkpt lat="51.5" lon="-0.12"><ele>10</ele><time>2024-05-01T08:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>120</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>', '<trkpt lat="51.502" lon="-0.122"><ele>12.4</ele><time>2024-05-01T08:00:20Z</time>'],
        data: { from: 'FIT', trackPoints: 3, skippedWithoutPosition: 1, sport: 'cycling', crcOk: true, heartRate: true },
      },
      source: 'FIT file built from the FIT protocol description; the last point uses a compressed timestamp',
    },
    { title: 'a TCX run', args: { input: { fixture: 'geo-tcx' } }, expect: { contains: ['<type>running</type>', '<trkpt lat="48.859" lon="2.295"><ele>36</ele><time>2024-05-02T07:00:10Z</time>'], data: { from: 'TCX', trackPoints: 2, skippedWithoutPosition: 1 } }, source: HAND },
    { title: 'as GeoJSON', args: { input: { fixture: 'geo-fit' }, to: 'geojson' }, expect: { contains: ['"coordinates":[[-0.12,51.5,10],[-0.121,51.501,11],[-0.122,51.502,12.4]]'] }, source: HAND },
  ],
  'gpx-track-stats': [
    {
      title: 'a short ride with elevations and times',
      args: { input: { fixture: 'geo-gpx' } },
      expect: {
        text: 'Distance: 0.26 km over 3 points in 1 line\nClimb: 3 m up, 0 m down\nElevation: 10 m to 13 m\nTime: 20 s, 2024-05-01T08:00:00Z to 2024-05-01T08:00:20Z\nMoving time: 20 s\nBounds: 51.50000, -0.12460 to 51.50200, -0.12000 (south-west to north-east)\nWaypoints: 1',
        data: { points: 3, metres: 262.3, gainMetres: 2.5, lossMetres: 0, seconds: 20 },
      },
      source: 'two steps of 0.001° north and 0.001° west at 51.5°N, about 131.1 m each on WGS 84 (checked with the distance-between-coordinates tool); climb 10 to 11 to 12.5 m',
    },
    { title: 'a KML line, in miles', args: { input: { fixture: 'geo-kml' }, units: 'imperial' }, expect: { contains: ['Distance: 0.44 mi over 2 points in 1 line', 'Elevation: none in the file'], data: { metres: 703.3 } }, source: '0.01° of longitude at 51.5°N is about 694 m, plus 0.001° of latitude' },
    { title: 'only points', args: { input: { fixture: 'geo-geojson' } }, expect: { error: 'has no tracks or lines' } },
  ],
  'gpx-merge-split': [
    {
      title: 'two halves joined in time order',
      args: { input: [{ fixture: 'geo-gpx' }, { fixture: 'geo-gpx-b' }] },
      expect: { contains: ['<trkpt lat="51.502" lon="-0.122"><ele>12.5</ele><time>2024-05-01T08:00:20Z</time></trkpt>\n      <trkpt lat="51.503" lon="-0.123"><time>2024-05-01T08:00:30Z</time></trkpt>\n      <trkpt lat="51.504" lon="-0.124">'], data: { tracks: 1, trackPoints: 5, waypoints: 1, sortedByTime: true }, files: { count: 1 } },
      source: HAND,
    },
    { title: 'split into two parts that share the middle point', args: { input: [{ fixture: 'geo-gpx' }], mode: 'split', splitBy: 'parts', parts: 2 }, expect: { text: 'ride-part-1.gpx: 2 track points\nride-part-2.gpx: 2 track points', files: { count: 2 } }, source: HAND },
    { title: 'merging needs two files', args: { input: [{ fixture: 'geo-gpx' }] }, expect: { error: 'two or more GPX files' } },
  ],
  'coordinate-converter': [
    {
      title: 'London in every form',
      args: { input: '51.5074, -0.1278' },
      expect: { text: 'read: decimal degrees\ndecimal: 51.507400, -0.127800\ndms: 51°30′26.64″N 0°07′40.08″W\nddm: 51°30.4440′N 0°07.6680′W\nutm: 30U 699316 5710163\nutmPrecise: zone 30, northern hemisphere, easting 699316.234 m, northing 5710163.758 m\nmgrs: 30U XC 99316 10163\ngeohash: gcpvj0duq\nlat: 51.5074\nlon: -0.1278' },
      source: SNYDER,
    },
    { title: 'degrees, minutes and seconds', args: { input: '40°41\'21.4"N 74°02\'40.2"W' }, expect: { data: { decimal: '40.689278, -74.044500', utmPrecise: 'zone 18, northern hemisphere, easting 580735.777 m, northing 4504703.799 m', mgrs: '18T WL 80735 04703' } }, source: SNYDER },
    { title: 'the southern hemisphere', args: { input: '-33.8688 151.2093' }, expect: { data: { dms: '33°52′07.68″S 151°12′33.48″E', utmPrecise: 'zone 56, southern hemisphere, easting 334368.634 m, northing 6250948.345 m' } }, source: SNYDER },
    { title: 'from MGRS', args: { input: '18T WL 80735 04703' }, expect: { data: { decimal: '40.689275, -74.044503' } }, source: 'the centre of the 1 m square' },
    { title: 'latitude out of range', args: { input: '95, 10' }, expect: { error: 'outside -90 to 90' } },
  ],
  'distance-between-coordinates': [
    {
      title: 'Flinders Peak to Buninyong',
      args: { from: '37°57′03.72030″S, 144°25′29.52440″E', to: '37°39′10.15610″S, 143°55′35.38390″E' },
      expect: { data: { metres: 54972.271, initialBearing: '306.868159203° (NW)' } },
      source: 'Vincenty (1975): 54 972.271 m, azimuth 306°52′05.37″',
    },
    { title: 'London to New York', args: { from: '51.5074, -0.1278', to: '40.7128, -74.0060' }, expect: { contains: ['distance: 5585.23357893 km', 'greatCircle: 5570.22987366 km on a sphere of radius 6371.0088 km (haversine)'] }, source: 'GeographicLib Geodesic.WGS84.Inverse (s12 5585233.5789313 m); haversine worked in Python 3' },
  ],
  'polyline-codec': [
    { title: 'decode', args: { input: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' }, expect: { text: '38.5, -120.2\n40.7, -120.95\n43.252, -126.453' }, source: 'Google encoded polyline algorithm format, worked example' },
    { title: 'encode', args: { input: '38.5, -120.2\n40.7, -120.95\n43.252, -126.453' }, expect: { text: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' }, source: 'Google encoded polyline algorithm format, worked example' },
    { title: 'precision 6, as OSRM uses', args: { input: '[[38.5, -120.2]]', precision: 6 }, expect: { text: '_izlhA~rlgdF' }, source: HAND },
  ],
  'wkt-to-geojson': [
    { args: { input: 'POINT (30 10)' }, expect: { text: '{\n  "type": "Point",\n  "coordinates": [\n    30,\n    10\n  ]\n}' }, source: 'OGC Simple Features examples' },
    { title: 'EWKT with a hole', args: { input: 'SRID=4326;POLYGON ((35 10, 45 45, 15 40, 10 20, 35 10), (20 30, 35 35, 30 20, 20 30))' }, expect: { contains: ['"type": "Polygon"'], data: { geometries: 1 } }, source: 'OGC Simple Features examples' },
    { title: 'GeoJSON back to WKT', args: { input: '{"type":"MultiPoint","coordinates":[[10,40],[40,30]]}' }, expect: { text: 'MULTIPOINT ((10 40), (40 30))' }, source: HAND },
    { title: 'one geometry per line', args: { input: 'MULTIPOINT ((10 40), (40 30))\nLINESTRING Z (1 2 3, 4 5 6)' }, expect: { contains: ['"type": "FeatureCollection"'], data: { geometries: 2 } }, source: HAND },
    { title: 'an unknown type', args: { input: 'CIRCLE (1 2)' }, expect: { error: 'is not a WKT geometry type' } },
    { title: 'JSON with a mistake in it is an error that says where', args: { input: '{"a": 1,}' }, expect: { error: 'The GeoJSON is not valid JSON: expected a property name in double quotes at line 1, column 9, found "}"' } },
  ],
  'geohash-converter': [
    { title: 'encode', args: { input: '57.64911, 10.40744', precision: 11 }, expect: { data: { geohash: 'u4pruydqqvj' } }, source: 'Wikipedia "Geohash" worked example' },
    { title: 'decode, with neighbours', args: { input: 'u4pruydqqvj' }, expect: { data: { centre: '57.64911063015, 10.40743969381', neighbours: 'n u4pruydqqvm, ne u4pruydqqvq, e u4pruydqqvn, se u4pruydqquy, s u4pruydqquv, sw u4pruydqquu, w u4pruydqqvh, nw u4pruydqqvk' } }, source: HAND },
  ],
  'geojson-validator': [
    {
      title: 'an unclosed, clockwise ring is found and fixed',
      args: { input: '{"type":"Polygon","coordinates":[[[0,0],[0,1],[1,1],[1,0]]]}' },
      expect: { contains: ['invalid: 1 error', 'error: geometry ring 0: a linear ring must end where it starts', 'fixed: rewound rings by the right-hand rule', 'The repaired GeoJSON is in fixed.geojson.'], data: { valid: false, fixed: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]] } }, files: { count: 1, type: 'application/geo+json' } },
      source: 'RFC 7946 sections 3.1.6 and 3.1.9',
    },
    { title: 'latitude and longitude swapped', args: { input: '{"type":"Point","coordinates":[10,100]}' }, expect: { contains: ['latitude and longitude look swapped'], data: { valid: false } }, source: 'RFC 7946 section 3.1.1' },
    { title: 'valid', args: { input: '{"type":"Feature","geometry":{"type":"LineString","coordinates":[[0,0],[1,1]]},"properties":null}' }, expect: { text: 'valid GeoJSON', data: { valid: true } }, source: HAND },
    { title: 'text that is not JSON says where the mistake is', args: { input: '{"a": 1,}' }, expect: { text: 'invalid: not JSON (expected a property name in double quotes at line 1, column 9, found "}")', data: { valid: false } }, source: HAND },
  ],
};
