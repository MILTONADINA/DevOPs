// observability/otel-exporter.ts
//
// OTel SpanExporter wrapper that PII-redacts span + event attributes before
// they reach the observability backend. The redaction logic itself lives in
// ./pii-redaction (pure, dependency-free, single source of truth per spec §3
// P0-F); this file is the thin OTel integration layer that carries the
// @opentelemetry type dependency.
//
// Split out of pii-redaction.ts in the §2a-redo PB-23 cleanup so that consumers
// needing only the pure redactor (e.g. Stratum's capture-session.ts) can import
// redactValue/redactString WITHOUT transitively pulling the @opentelemetry type
// packages into their typecheck.

import type { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace-base';
import type { ExportResult } from '@opentelemetry/core';
import { redactValue } from './pii-redaction';

function redactAttributes(attrs: Record<string, unknown> | undefined): Record<string, unknown> {
  return Object.fromEntries(Object.entries(attrs ?? {}).map(([k, v]) => [k, redactValue(v)]));
}

/**
 * View of a span whose attributes and events are redacted. A Proxy over the
 * original keeps the whole ReadableSpan interface: object spread copies only
 * own properties and would drop the prototype method spanContext() and the
 * getters duration, ended and dropped*Count that real exporters read. Other
 * members are read from, and functions bound to, the original span so classes
 * with private fields still work.
 */
function redactSpan(span: ReadableSpan): ReadableSpan {
  const attributes = redactAttributes(span.attributes) as ReadableSpan['attributes'];
  const events = span.events?.map(e => ({
    ...e,
    attributes: redactAttributes(e.attributes) as typeof e.attributes,
  })) as ReadableSpan['events'];
  return new Proxy(span, {
    get(target, prop) {
      if (prop === 'attributes') return attributes;
      if (prop === 'events') return events;
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/**
 * Wrap a base OTel SpanExporter so every span attribute + event attribute is
 * PII-redacted before export. PII never reaches the observability backend.
 *
 * @param base - The downstream SpanExporter to forward redacted spans to.
 * @returns A SpanExporter that redacts attributes, then delegates to `base`.
 */
export function piiRedactingExporter(base: SpanExporter): SpanExporter {
  return {
    export(spans: ReadableSpan[], cb: (r: ExportResult) => void) {
      return base.export(spans.map(redactSpan), cb);
    },
    shutdown() { return base.shutdown(); },
  };
}
