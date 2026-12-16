import { z } from 'zod';
import { gql } from '@apollo/client/core';
import type { MontiGraphQLClient } from '../graphql/client.js';
import { formatResponseTime, formatMetricsBreakdown } from '../utils/formatting.js';

export const getTraceDetailSchema = z.object({
  traceId: z.string().describe('The method, publication or HTTP trace ID to retrieve details for'),
});

export type GetTraceDetailInput = z.input<typeof getTraceDetailSchema>;

// A trace ID does not say which kind of trace it is, so look it up as every kind in one request.
const GET_TRACE_DETAIL = gql`
  query GetTraceDetail($traceId: String!) {
    meteorMethodTrace(traceId: $traceId) {
      method
      ...TraceDetailFields
    }
    meteorPubTrace(traceId: $traceId) {
      publication
      ...TraceDetailFields
    }
    httpTrace(traceId: $traceId) {
      route
      ...TraceDetailFields
    }
  }

  fragment TraceDetailFields on MeteorServerTrace {
    id
    host
    time
    type
    totalValue
    errored
    metrics {
      total
      wait
      waitedOn
      db
      compute
      http
      email
      async
      fs
    }
    events
    stacks
  }
`;

interface TraceDetail {
  id: string;
  method?: string;
  publication?: string;
  route?: string;
  host: string;
  time: number;
  type: string;
  totalValue: number;
  metrics: {
    total: number;
    wait: number;
    db: number;
    compute: number;
    http: number;
    email: number;
    async: number;
  };
  events: string;
}

interface GetTraceDetailResult {
  meteorMethodTrace?: TraceDetail | null;
  meteorPubTrace?: TraceDetail | null;
  httpTrace?: TraceDetail | null;
}

/** Monti's event format: [type, durationMs, data, details] */
type TraceEventTuple = [type: string, durationMs?: number, data?: Record<string, unknown> | null, ...rest: unknown[]];

interface TraceEventObject {
  type: string;
  name?: string;
  at: number;
  endAt?: number;
  value?: number;
  [key: string]: unknown;
}

type TraceEvent = TraceEventTuple | TraceEventObject;

function formatEvent(event: TraceEvent) {
  if (Array.isArray(event)) {
    const [type, durationMs, data] = event;
    const name = [data?.coll ?? data?.name, data?.func].filter(Boolean).join('.');

    return {
      type,
      name: name || type,
      duration: typeof durationMs === 'number' ? formatResponseTime(durationMs) : 'N/A',
      durationMs,
    };
  }

  const durationMs = event.endAt ? event.endAt - event.at : undefined;

  return {
    type: event.type,
    name: event.name || event.type,
    startTime: new Date(event.at).toISOString(),
    duration: durationMs === undefined ? 'N/A' : formatResponseTime(durationMs),
    durationMs,
  };
}

export async function getTraceDetail(
  client: MontiGraphQLClient,
  input: GetTraceDetailInput,
) {
  const { data } = await client.query<GetTraceDetailResult>({
    query: GET_TRACE_DETAIL,
    variables: {
      traceId: input.traceId,
    },
  });

  const trace = data.meteorMethodTrace ?? data.meteorPubTrace ?? data.httpTrace;

  if (!trace) {
    return {
      error: `Trace with ID "${input.traceId}" not found`,
    };
  }

  // Parse events JSON
  let parsedEvents: TraceEvent[] = [];
  try {
    parsedEvents = JSON.parse(trace.events || '[]') as TraceEvent[];
  } catch {
    // Events may not be valid JSON
  }

  return {
    id: trace.id,
    method: trace.method,
    publication: trace.publication,
    route: trace.route,
    host: trace.host,
    time: new Date(trace.time).toISOString(),
    responseTime: formatResponseTime(trace.totalValue),
    responseTimeMs: trace.totalValue,
    breakdown: formatMetricsBreakdown(trace.metrics),
    metrics: trace.metrics,
    timeline: parsedEvents.map(formatEvent),
    rawEvents: parsedEvents,
  };
}
