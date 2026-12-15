export { BigIntScalar } from './bigint.scalar.js';
export { DecimalScalar, parseDecimal } from './decimal.scalar.js';
export { GeoJsonScalar, GeoJsonToken, parseGeoJson, type GeoJsonGeometry } from './geojson.scalar.js';
// JSON uses graphql-scalars (GraphQLJSON); DateTime uses the Nest built-in ISO-8601 scalar (UTC).
export { GraphQLJSON } from 'graphql-scalars';
