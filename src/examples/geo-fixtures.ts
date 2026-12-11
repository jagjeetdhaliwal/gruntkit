// Small map files for the geo examples, built in memory byte by byte (FIT, shapefile) or
// written out as text (GPX, KML, TCX, GeoJSON), so Node and browsers see the same inputs.
import { zipSync, strToU8 } from 'fflate';
import type { FileData } from '../registry.ts';
import { addFixture } from './fixtures.ts';

const text = (name: string, type: string, body: string): FileData => ({ name, type, bytes: new TextEncoder().encode(body) });

export const SAMPLE_GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="sample" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <metadata><name>Morning ride</name></metadata>
  <wpt lat="51.5007" lon="-0.1246"><ele>12</ele><name>Big Ben</name></wpt>
  <trk><name>Morning ride</name><type>cycling</type><trkseg>
    <trkpt lat="51.5" lon="-0.12"><ele>10</ele><time>2024-05-01T08:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>120</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>
    <trkpt lat="51.501" lon="-0.121"><ele>11</ele><time>2024-05-01T08:00:10Z</time></trkpt>
    <trkpt lat="51.502" lon="-0.122"><ele>12.5</ele><time>2024-05-01T08:00:20Z</time></trkpt>
  </trkseg></trk>
</gpx>
`;

const SECOND_GPX = `<?xml version="1.0"?>
<gpx version="1.1" creator="sample" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>Ride home</name><trkseg>
    <trkpt lat="51.504" lon="-0.124"><time>2024-05-01T08:00:40Z</time></trkpt>
    <trkpt lat="51.503" lon="-0.123"><time>2024-05-01T08:00:30Z</time></trkpt>
  </trkseg></trk>
</gpx>
`;

export const SAMPLE_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document><name>Places</name>
  <Folder><name>Parks</name>
    <Placemark><name>Hyde Park</name><description>Royal park</description>
      <ExtendedData><Data name="area_ha"><value>142</value></Data></ExtendedData>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>-0.18,51.5 -0.15,51.5 -0.15,51.51 -0.18,51.51 -0.18,51.5</coordinates></LinearRing></outerBoundaryIs></Polygon>
    </Placemark>
  </Folder>
  <Placemark><name>Tower Bridge</name><Point><coordinates>-0.0754,51.5055,0</coordinates></Point></Placemark>
  <Placemark><name>Walk</name><LineString><coordinates>-0.1,51.5 -0.11,51.501</coordinates></LineString></Placemark>
</Document>
</kml>
`;

const SAMPLE_TCX = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
  <Activities><Activity Sport="Running"><Id>2024-05-02T07:00:00Z</Id><Lap StartTime="2024-05-02T07:00:00Z"><Track>
    <Trackpoint><Time>2024-05-02T07:00:00Z</Time><Position><LatitudeDegrees>48.8584</LatitudeDegrees><LongitudeDegrees>2.2945</LongitudeDegrees></Position><AltitudeMeters>35</AltitudeMeters><HeartRateBpm><Value>140</Value></HeartRateBpm></Trackpoint>
    <Trackpoint><Time>2024-05-02T07:00:05Z</Time><HeartRateBpm><Value>141</Value></HeartRateBpm></Trackpoint>
    <Trackpoint><Time>2024-05-02T07:00:10Z</Time><Position><LatitudeDegrees>48.8590</LatitudeDegrees><LongitudeDegrees>2.2950</LongitudeDegrees></Position><AltitudeMeters>36</AltitudeMeters><HeartRateBpm><Value>142</Value></HeartRateBpm></Trackpoint>
  </Track></Lap></Activity></Activities>
</TrainingCenterDatabase>
`;

export const SAMPLE_GEOJSON = '{"type":"FeatureCollection","features":[{"type":"Feature","geometry":{"type":"Point","coordinates":[-0.1246,51.5007]},"properties":{"name":"Big Ben","height_m":96}},{"type":"Feature","geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,1],[0,0]]]},"properties":{"name":"Square"}}]}';

// ---------------------------------------------------------------- FIT

/** The FIT CRC-16, written out here independently of the reader. */
function crc16(bytes: number[]): number {
  const table = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];
  let crc = 0;
  for (const b of bytes) {
    for (const nibble of [b & 0xf, b >> 4]) {
      const t = table[crc & 0xf]!;
      crc = ((crc >> 4) & 0x0fff) ^ t ^ table[nibble]!;
    }
  }
  return crc;
}

const u16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];
const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const semi = (deg: number) => u32(Math.round((deg * 2 ** 31) / 180) >>> 0);

function fitFile(): Uint8Array {
  const start = Date.UTC(2024, 4, 1, 8, 0, 0) / 1000 - 631065600;
  const data: number[] = [];
  // file_id (global 0) on local 0: type (enum), time_created (uint32)
  data.push(0x40, 0, 0, ...u16(0), 2, 0, 1, 0x00, 4, 4, 0x86);
  data.push(0x00, 4, ...u32(start));
  // record (global 20) on local 1: timestamp, lat, long, enhanced_altitude, heart_rate
  data.push(0x41, 0, 0, ...u16(20), 5, 253, 4, 0x86, 0, 4, 0x85, 1, 4, 0x85, 78, 4, 0x86, 3, 1, 0x02);
  const alt = (m: number) => u32(Math.round((m + 500) * 5));
  data.push(0x01, ...u32(start), ...semi(51.5), ...semi(-0.12), ...alt(10), 120);
  data.push(0x01, ...u32(start + 5), 0xff, 0xff, 0xff, 0x7f, 0xff, 0xff, 0xff, 0x7f, ...alt(10), 121); // no position
  data.push(0x01, ...u32(start + 10), ...semi(51.501), ...semi(-0.121), ...alt(11), 125);
  // record without a timestamp on local 2, sent with a compressed timestamp header (offset 20 s)
  data.push(0x42, 0, 0, ...u16(20), 4, 0, 4, 0x85, 1, 4, 0x85, 78, 4, 0x86, 3, 1, 0x02);
  data.push(0x80 | (2 << 5) | ((start + 20) & 0x1f), ...semi(51.502), ...semi(-0.122), ...alt(12.4), 130);
  // session (global 18) on local 3: sport = 2 (cycling)
  data.push(0x43, 0, 0, ...u16(18), 1, 5, 1, 0x00);
  data.push(0x03, 2);
  const header = [14, 0x20, ...u16(2132), ...u32(data.length), 0x2e, 0x46, 0x49, 0x54];
  const full = [...header, ...u16(crc16(header)), ...data];
  return Uint8Array.from([...full, ...u16(crc16(full))]);
}

// ---------------------------------------------------------------- shapefile

function shapefileZip(): Uint8Array {
  const points: [number, number][] = [[-0.1246, 51.5007], [2.2945, 48.8584]];
  const shp = new DataView(new ArrayBuffer(100 + points.length * 28));
  const shx = new DataView(new ArrayBuffer(100 + points.length * 8));
  for (const [view, bytes] of [[shp, 100 + points.length * 28], [shx, 100 + points.length * 8]] as const) {
    view.setInt32(0, 9994); view.setInt32(24, bytes / 2); view.setInt32(28, 1000, true); view.setInt32(32, 1, true);
    [-0.1246, 48.8584, 2.2945, 51.5007].forEach((v, i) => view.setFloat64(36 + i * 8, v, true));
  }
  points.forEach(([x, y], i) => {
    const at = 100 + i * 28;
    shp.setInt32(at, i + 1); shp.setInt32(at + 4, 10);
    shp.setInt32(at + 8, 1, true); shp.setFloat64(at + 12, x, true); shp.setFloat64(at + 20, y, true);
    shx.setInt32(100 + i * 8, at / 2); shx.setInt32(104 + i * 8, 10);
  });
  // dBASE III table: NAME (C, 12) and HEIGHT (N, 5).
  const rows = [['Big Ben', '96'], ['Eiffel Tower', '330']];
  const headerLength = 32 + 2 * 32 + 1, recordLength = 1 + 12 + 5;
  const dbf = new Uint8Array(headerLength + rows.length * recordLength + 1);
  const dv = new DataView(dbf.buffer);
  dbf[0] = 3; dv.setUint32(4, rows.length, true); dv.setUint16(8, headerLength, true); dv.setUint16(10, recordLength, true);
  const field = (at: number, name: string, type: string, length: number) => { dbf.set(strToU8(name), at); dbf[at + 11] = type.charCodeAt(0); dbf[at + 16] = length; };
  field(32, 'NAME', 'C', 12); field(64, 'HEIGHT', 'N', 5);
  dbf[headerLength - 1] = 0x0d;
  rows.forEach(([name, height], r) => {
    const at = headerLength + r * recordLength;
    dbf[at] = 0x20;
    dbf.set(strToU8(name!.padEnd(12)), at + 1);
    dbf.set(strToU8(height!.padStart(5)), at + 13);
  });
  dbf[dbf.length - 1] = 0x1a;
  return zipSync({ 'landmarks.shp': new Uint8Array(shp.buffer), 'landmarks.shx': new Uint8Array(shx.buffer), 'landmarks.dbf': dbf, 'landmarks.prj': strToU8('GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]') }, { mtime: new Date(1980, 0, 1) });
}

addFixture('geo-gpx', async () => text('ride.gpx', 'application/gpx+xml', SAMPLE_GPX));
addFixture('geo-gpx-b', async () => text('ride-home.gpx', 'application/gpx+xml', SECOND_GPX));
addFixture('geo-kml', async () => text('places.kml', 'application/vnd.google-earth.kml+xml', SAMPLE_KML));
addFixture('geo-kmz', async () => ({ name: 'places.kmz', type: 'application/vnd.google-earth.kmz', bytes: zipSync({ 'doc.kml': strToU8(SAMPLE_KML) }, { mtime: new Date(1980, 0, 1) }) }));
addFixture('geo-geojson', async () => text('landmarks.geojson', 'application/geo+json', SAMPLE_GEOJSON));
addFixture('geo-fit', async () => ({ name: 'ride.fit', type: 'application/octet-stream', bytes: fitFile() }));
addFixture('geo-tcx', async () => text('run.tcx', 'application/vnd.garmin.tcx+xml', SAMPLE_TCX));
addFixture('geo-shapefile', async () => ({ name: 'landmarks.zip', type: 'application/zip', bytes: shapefileZip() }));
