import { Scalar, type CustomScalar } from '@nestjs/graphql';
import { Kind, type ValueNode } from 'graphql';

export type GeoJsonGeometry =
  | { type: 'Point'; coordinates: [number, number] }
  | { type: 'Polygon'; coordinates: [number, number][][] }
  | { type: 'MultiPolygon'; coordinates: [number, number][][][] };

/** Sentinel token used in `@Field(() => GeoJsonToken)` to bind the custom `GeoJSON` scalar. */
export class GeoJsonToken {}

function assertPosition(pos: unknown): [number, number] {
  if (!Array.isArray(pos) || pos.length < 2) {
    throw new TypeError('GeoJSON position must be a [longitude, latitude] array.');
  }
  const lon = pos[0] as unknown;
  const lat = pos[1] as unknown;
  if (typeof lon !== 'number' || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new TypeError('GeoJSON longitude must be a finite number between -180 and 180.');
  }
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new TypeError('GeoJSON latitude must be a finite number between -90 and 90.');
  }
  return [lon, lat];
}

function assertLinearRing(ring: unknown): [number, number][] {
  if (!Array.isArray(ring) || ring.length < 4) {
    throw new TypeError('GeoJSON LinearRing must contain at least 4 positions.');
  }
  const coords = ring.map(assertPosition);
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) {
    throw new TypeError('GeoJSON LinearRing must be closed (first position equal to last).');
  }
  return coords;
}

function assertPolygonCoords(poly: unknown): [number, number][][] {
  if (!Array.isArray(poly) || poly.length === 0) {
    throw new TypeError('GeoJSON Polygon coordinates must contain at least one LinearRing.');
  }
  return poly.map(assertLinearRing);
}

/** Validates a WGS 84 GeoJSON geometry (`Point`, `Polygon`, or `MultiPolygon`). */
export function parseGeoJson(value: unknown): GeoJsonGeometry {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('GeoJSON must be a JSON object with `type` and `coordinates`.');
  }
  const rec = value as Record<string, unknown>;
  const type = rec['type'];
  const coords = rec['coordinates'];

  if (type === 'Point') {
    return { type: 'Point', coordinates: assertPosition(coords) };
  }
  if (type === 'Polygon') {
    return { type: 'Polygon', coordinates: assertPolygonCoords(coords) };
  }
  if (type === 'MultiPolygon') {
    if (!Array.isArray(coords) || coords.length === 0) {
      throw new TypeError('GeoJSON MultiPolygon coordinates must contain at least one Polygon.');
    }
    return { type: 'MultiPolygon', coordinates: coords.map(assertPolygonCoords) };
  }
  throw new TypeError('GeoJSON type must be Point, Polygon, or MultiPolygon.');
}

function literalToValue(node: ValueNode, depth = 0): unknown {
  if (depth > 8) {
    throw new TypeError('GeoJSON literal exceeds maximum nesting depth.');
  }
  switch (node.kind) {
    case Kind.STRING:
      return node.value;
    case Kind.INT:
      return Number.parseInt(node.value, 10);
    case Kind.FLOAT:
      return Number.parseFloat(node.value);
    case Kind.BOOLEAN:
      return node.value;
    case Kind.NULL:
      return null;
    case Kind.LIST:
      return node.values.map((v) => literalToValue(v, depth + 1));
    case Kind.OBJECT: {
      const obj: Record<string, unknown> = {};
      for (const f of node.fields) {
        obj[f.name.value] = literalToValue(f.value, depth + 1);
      }
      return obj;
    }
    default:
      throw new TypeError(`Unsupported GeoJSON literal kind: ${node.kind}`);
  }
}

/**
 * Validated WGS 84 (EPSG:4326) GeoJSON geometry scalar (docs/GRAPHQL_API.md §3, CORE-6).
 * Accepts and returns `Point`, `Polygon`, or `MultiPolygon` objects with bounded coordinates.
 */
@Scalar('GeoJSON', () => GeoJsonToken)
export class GeoJsonScalar implements CustomScalar<GeoJsonGeometry, GeoJsonGeometry> {
  description = 'Validated WGS 84 (EPSG:4326) GeoJSON geometry (Point, Polygon, or MultiPolygon).';

  parseValue(value: unknown): GeoJsonGeometry {
    return parseGeoJson(value);
  }

  serialize(value: unknown): GeoJsonGeometry {
    return parseGeoJson(value);
  }

  parseLiteral(ast: ValueNode): GeoJsonGeometry {
    return parseGeoJson(literalToValue(ast));
  }
}
