import { defineTool, type Tool } from '../registry.ts';
import { coordinateConverter, distanceBetween, geohash, polylineCodec } from '../engines/geo/coords.ts';
import { csvGeoJson, geoConverter, geojsonValidator, gpxMergeSplit, wktConvert } from '../engines/geo/formats.ts';
import { shapefileConvert } from '../engines/geo/shapefile.ts';
import { fitToGpx } from '../engines/geo/fit.ts';
import { gpxTrackStats } from '../engines/geo/track.ts';

// Maps and GPS: coordinates, distances and the common map file formats, all worked out
// locally. No map tiles are loaded and nothing is looked up online.
export const geoTools: Tool[] = [
  defineTool(geoConverter('geo-convert-kml', ['kml', 'gpx', 'kmz', 'geojson']), { id: 'gpx-to-kml', name: 'GPX to KML Converter', category: 'data',
    description: 'Turn a GPX track into KML or KMZ for Google Earth, or KML back into GPX, keeping waypoints, routes, names and track times.',
    keywords: ['gpx to kml', 'kml to gpx', 'google earth', 'gpx to kmz', 'convert gpx', 'gps track'] }),
  defineTool(geoConverter('geo-convert-geojson', ['geojson', 'kml', 'kmz', 'gpx']), { id: 'kml-to-geojson', name: 'KML to GeoJSON Converter', category: 'data',
    description: 'Convert KML or KMZ to GeoJSON for web maps, or GeoJSON to KML or KMZ, keeping folders, names, descriptions and extended data.',
    keywords: ['kml to geojson', 'kmz to geojson', 'geojson to kml', 'google my maps export', 'leaflet', 'mapbox'] }),
  defineTool(csvGeoJson, { id: 'csv-to-geojson', name: 'CSV to GeoJSON Converter', category: 'data',
    description: 'Turn a spreadsheet of places with latitude and longitude (or WKT) columns into GeoJSON points, or GeoJSON back into CSV.',
    keywords: ['csv to geojson', 'geojson to csv', 'latitude longitude spreadsheet', 'plot addresses', 'points from csv', 'excel to map'] }),
  defineTool(shapefileConvert, { id: 'shapefile-to-geojson', name: 'Shapefile to GeoJSON Converter', category: 'data',
    description: 'Read a zipped Esri shapefile (or its .shp and .dbf) as GeoJSON with its attributes, turning UTM and Web Mercator coordinates into longitude and latitude, or write GeoJSON as a zipped shapefile.',
    keywords: ['shp to geojson', 'geojson to shapefile', 'esri shapefile', 'dbf', 'gis converter', 'qgis'] }),
  defineTool(fitToGpx, { id: 'fit-to-gpx', name: 'FIT and TCX to GPX Converter', category: 'data',
    description: 'Turn a Garmin, Wahoo or Zwift .fit activity, or a .tcx file, into GPX with times, elevation, heart rate, cadence and power, to move a ride or run.',
    keywords: ['fit to gpx', 'tcx to gpx', 'garmin fit file', 'strava export', 'convert fit file', 'zwift'] }),
  defineTool(gpxTrackStats, { id: 'gpx-track-stats', name: 'GPX Track Distance and Elevation', category: 'data',
    description: 'Distance, climb and descent, elevation range, moving time and bounds of the tracks in a GPX, KML, GeoJSON, FIT or TCX file, with an elevation profile chart; a planned route in the same file is listed apart.',
    keywords: ['gpx distance', 'elevation gain', 'gpx elevation profile', 'track length', 'total ascent', 'gpx analyzer', 'route stats'] }),
  defineTool(gpxMergeSplit, { id: 'gpx-merge-split', name: 'GPX Merge and Split', category: 'data',
    description: 'Join several GPX files into one track (in time order), or split one into a file per track, per segment, per day or into equal parts.',
    keywords: ['merge gpx files', 'join gpx', 'combine gpx tracks', 'split gpx', 'gpx joiner', 'cut gpx'] }),
  defineTool(coordinateConverter, { id: 'coordinate-converter', name: 'Coordinate Converter', category: 'data',
    description: 'Convert a position between decimal degrees, degrees-minutes-seconds, UTM, MGRS and geohash on WGS 84, typed in any of those forms.',
    keywords: ['dms to decimal', 'decimal to dms', 'utm converter', 'mgrs', 'lat long converter', 'gps coordinates'] }),
  defineTool(distanceBetween, { id: 'distance-between-coordinates', name: 'Distance Between Coordinates', category: 'data',
    description: 'Distance between two latitude and longitude points on the WGS 84 ellipsoid (the geodesic, by Karney\'s method, which converges for any two points) and the great circle, with bearings and the midpoint.',
    keywords: ['haversine', 'great circle distance', 'distance between two points', 'lat long distance', 'vincenty', 'bearing'] }),
  defineTool(polylineCodec, { id: 'polyline-codec', name: 'Encoded Polyline Decoder', category: 'data',
    description: 'Decode a Google encoded polyline into latitude and longitude points, or encode points into one, at precision 5 or 6.',
    keywords: ['google polyline', 'polyline decoder', 'polyline encoder', 'directions api', 'osrm', 'encoded path'] }),
  defineTool(wktConvert, { id: 'wkt-to-geojson', name: 'WKT to GeoJSON Converter', category: 'data',
    description: 'Turn WKT or EWKT geometry from a database (POINT, LINESTRING, POLYGON, MULTI and collections) into GeoJSON, or GeoJSON into WKT.',
    keywords: ['wkt to geojson', 'geojson to wkt', 'well known text', 'postgis', 'ewkt', 'database geometry'] }),
  defineTool(geohash, { id: 'geohash-converter', name: 'Geohash Converter', category: 'data',
    description: 'Encode a latitude and longitude as a geohash of any length, or decode one to its centre, bounds, cell size and eight neighbours.',
    keywords: ['geohash encode', 'geohash decode', 'location index', 'geohash neighbours', 'spatial index', 'geohash precision'] }),
  defineTool(geojsonValidator, { id: 'geojson-validator', name: 'GeoJSON Validator and Fixer', category: 'data',
    description: 'Check GeoJSON against RFC 7946, from ring closure and winding order to swapped coordinates, and get a repaired copy with rings closed and rewound.',
    keywords: ['validate geojson', 'geojson lint', 'winding order', 'right hand rule', 'rfc 7946', 'fix geojson'] }),
];
