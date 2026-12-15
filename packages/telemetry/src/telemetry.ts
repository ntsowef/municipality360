import { context, metrics, SpanStatusCode, trace, type Attributes, type Span } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { PrometheusExporter, PrometheusSerializer } from '@opentelemetry/exporter-prometheus';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import { GraphQLInstrumentation } from '@opentelemetry/instrumentation-graphql';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { MeterProvider } from '@opentelemetry/sdk-metrics';
import { BatchSpanProcessor, TracerProvider, type SpanProcessor } from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';

export interface TelemetryOptions {
  serviceName: string;
  serviceVersion?: string;
  environment?: string;
  /** Optional OTLP/HTTP trace endpoint (e.g. `http://otel-collector:4318/v1/traces`). */
  otlpTracesEndpoint?: string;
  /** Register HTTP, PostgreSQL (`pg`), and GraphQL auto-instrumentations. Keep false in Jest tests. */
  enableAutoInstrumentation?: boolean;
}

export interface TelemetryHandle {
  renderPrometheusMetrics: () => Promise<string>;
  shutdown: () => Promise<void>;
}

let activeExporter: PrometheusExporter | null = null;
let activeSerializer: PrometheusSerializer | null = null;
let activeTracerProvider: TracerProvider | null = null;
let activeMeterProvider: MeterProvider | null = null;
let unregisterInstrumentations: (() => void) | null = null;

/**
 * Initialises OpenTelemetry tracing, Prometheus metrics collection, and AsyncLocalStorage context
 * propagation (OBS-1, E1-5). Safe to call once at startup and cleanly torn down via `shutdown()`.
 */
export function initTelemetry(options: TelemetryOptions): TelemetryHandle {
  if (activeMeterProvider && activeExporter && activeSerializer) {
    return {
      renderPrometheusMetrics,
      shutdown: shutdownTelemetry,
    };
  }

  const contextManager = new AsyncLocalStorageContextManager();
  contextManager.enable();
  context.setGlobalContextManager(contextManager);

  const resource = resourceFromAttributes({
    [ATTR_SERVICE_NAME]: options.serviceName,
    [ATTR_SERVICE_VERSION]: options.serviceVersion ?? '0.3.0',
    'deployment.environment.name': options.environment ?? 'local',
  });

  const spanProcessors: SpanProcessor[] = [];
  if (options.otlpTracesEndpoint) {
    const exporter = new OTLPTraceExporter({ url: options.otlpTracesEndpoint });
    spanProcessors.push(new BatchSpanProcessor({ exporter }));
  }

  activeTracerProvider = new TracerProvider({ resource, spanProcessors });
  trace.setGlobalTracerProvider(activeTracerProvider);

  activeExporter = new PrometheusExporter({ preventServerStart: true });
  activeSerializer = new PrometheusSerializer('', false, undefined, false, false);
  activeMeterProvider = new MeterProvider({
    resource,
    readers: [activeExporter],
  });
  metrics.setGlobalMeterProvider(activeMeterProvider);

  if (options.enableAutoInstrumentation) {
    unregisterInstrumentations = registerInstrumentations({
      instrumentations: [
        new HttpInstrumentation({
          ignoreIncomingRequestHook: (req) =>
            req.url === '/health/live' || req.url === '/health/ready' || req.url === '/metrics',
        }),
        new PgInstrumentation({ enhancedDatabaseReporting: false }),
        new GraphQLInstrumentation({ allowValues: false, depth: 2 }),
      ],
    });
  }

  return {
    renderPrometheusMetrics,
    shutdown: shutdownTelemetry,
  };
}

/** Serialises all registered OpenTelemetry metrics in Prometheus text exposition format (0.0.4). */
export async function renderPrometheusMetrics(): Promise<string> {
  if (!activeExporter || !activeSerializer) {
    return '# Municipal360 telemetry not initialised\n';
  }
  const { resourceMetrics } = await activeExporter.collect();
  return activeSerializer.serialize(resourceMetrics);
}

/** Cleanly flushes and tears down OpenTelemetry providers and instrumentations (prevents Jest handle leaks). */
export async function shutdownTelemetry(): Promise<void> {
  if (unregisterInstrumentations) {
    unregisterInstrumentations();
    unregisterInstrumentations = null;
  }
  const meter = activeMeterProvider;
  const tracer = activeTracerProvider;
  activeMeterProvider = null;
  activeTracerProvider = null;
  activeExporter = null;
  activeSerializer = null;

  await Promise.allSettled([meter?.shutdown(), tracer?.shutdown()]);
  metrics.disable();
  trace.disable();
  context.disable();
}

/**
 * Returns active `{ traceId, spanId }` for Pino log correlation (OBS-1, ARCHITECTURE §13).
 * Returns an empty object when no span is active so log lines stay compact.
 */
export function getActiveTraceLogContext(): Record<string, string> {
  const span = trace.getActiveSpan();
  if (!span) return {};
  const ctx = span.spanContext();
  if (!ctx.traceId || !ctx.spanId) return {};
  return { traceId: ctx.traceId, spanId: ctx.spanId };
}

/** Runs an async callback inside a named OpenTelemetry span with automatic error recording. */
export async function withSpan<T>(
  tracerName: string,
  spanName: string,
  attributes: Attributes,
  fn: (span: Span) => Promise<T>,
): Promise<T> {
  const tracer = trace.getTracer(tracerName);
  return tracer.startActiveSpan(spanName, { attributes }, async (span) => {
    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: err instanceof Error ? err.message : String(err),
      });
      if (err instanceof Error) {
        span.recordException(err);
      }
      throw err;
    } finally {
      span.end();
    }
  });
}
