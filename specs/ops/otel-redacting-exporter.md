# OpenTelemetry PII-redacting exporter

**Spec ID**: ops/otel-redacting-exporter
**Status**: draft
**Last updated**: 2026-11-10

## Context

`piiRedactingExporter` in `observability/otel-exporter.ts` wraps a downstream
`SpanExporter`. Real exporters such as the OTLP exporter call
`span.spanContext()` and read the `duration`, `ended` and `dropped*Count`
getters. Those live on the span's prototype, so a plain object copy of the span
lost them and the downstream exporter threw, which dropped every batch.

## Requirements

### REQ-1 (Event-driven): Keep the span interface

WHEN the exporter is given spans, THE EXPORTER SHALL pass the downstream
exporter spans that still provide `spanContext()`, `duration`, `ended` and the
`dropped*Count` getters, with attributes and event attributes redacted.

Test: `tests/otel-redacting-exporter.test.mjs`, "piiRedactingExporter keeps the ReadableSpan interface while redacting attributes and events".
