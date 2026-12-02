// Run with: node --test tests/otel-redacting-exporter.test.mjs
//
// piiRedactingExporter must hand the downstream exporter spans that keep the
// full ReadableSpan interface (spanContext(), duration, ended, dropped*Count)
// while attributes and event attributes are redacted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { BasicTracerProvider, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';

const ROOT = path.resolve(import.meta.dirname, '..');

async function loadExporter() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'otel-exporter-'));
  const compile = (name) =>
    ts.transpileModule(fs.readFileSync(path.join(ROOT, 'observability', name), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
  fs.writeFileSync(path.join(dir, 'pii-redaction.mjs'), compile('pii-redaction.ts'));
  fs.writeFileSync(
    path.join(dir, 'otel-exporter.mjs'),
    compile('otel-exporter.ts').replace(/from ['"]\.\/pii-redaction['"]/, "from './pii-redaction.mjs'"),
  );
  return import(pathToFileURL(path.join(dir, 'otel-exporter.mjs')).href);
}

test('piiRedactingExporter keeps the ReadableSpan interface while redacting attributes and events', async () => {
  const { piiRedactingExporter } = await loadExporter();
  const seen = [];
  // Serializer in the style of the OTLP transformer: it needs spanContext()
  // and the computed getters, and throws if they are missing.
  const serializing = {
    export(spans, cb) {
      for (const span of spans) {
        const ctx = span.spanContext();
        seen.push({
          traceId: ctx.traceId,
          spanId: ctx.spanId,
          name: span.name,
          duration: span.duration,
          ended: span.ended,
          droppedAttributesCount: span.droppedAttributesCount,
          droppedEventsCount: span.droppedEventsCount,
          droppedLinksCount: span.droppedLinksCount,
          json: JSON.stringify({ attributes: span.attributes, events: span.events }),
        });
      }
      cb({ code: 0 });
    },
    shutdown: async () => {},
  };
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(piiRedactingExporter(serializing))],
  });
  const span = provider.getTracer('t').startSpan('op');
  span.setAttribute('user.email', 'jane.doe@example.com');
  span.addEvent('login', { contact: 'john@example.org' });
  span.end();

  assert.equal(seen.length, 1);
  const [s] = seen;
  assert.match(s.traceId, /^[0-9a-f]{32}$/);
  assert.match(s.spanId, /^[0-9a-f]{16}$/);
  assert.equal(s.name, 'op');
  assert.ok(Array.isArray(s.duration) && s.duration.length === 2);
  assert.equal(s.ended, true);
  assert.equal(s.droppedAttributesCount, 0);
  assert.doesNotMatch(s.json, /jane\.doe@example\.com/);
  assert.doesNotMatch(s.json, /john@example\.org/);
  assert.match(s.json, /REDACTED/i);
});
