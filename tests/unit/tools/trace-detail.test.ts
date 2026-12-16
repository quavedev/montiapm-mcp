import { describe, it, expect, vi, beforeEach } from 'vitest';
import { print } from 'graphql';
import { getTraceDetail } from '../../../src/tools/trace-detail.js';
import type { MontiGraphQLClient } from '../../../src/graphql/client.js';

describe('getTraceDetail', () => {
  const mockQuery = vi.fn();
  const mockClient = { query: mockQuery } as unknown as MontiGraphQLClient;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return trace details with events', async () => {
    const now = Date.now();
    const events = JSON.stringify([
      { type: 'start', at: now, endAt: now + 10 },
      { type: 'db', name: 'users.find', at: now + 10, endAt: now + 60 },
      { type: 'end', at: now + 100, endAt: now + 100 },
    ]);

    mockQuery.mockResolvedValueOnce({
      data: {
        meteorMethodTrace: {
          id: 'trace-123',
          method: 'users.find',
          host: 'server-1',
          time: now,
          type: 'method',
          totalValue: 100,
          errored: false,
          metrics: {
            total: 100,
            wait: 0,
            waitedOn: null,
            db: 50,
            compute: 40,
            http: 0,
            email: 0,
            async: 10,
            fs: 0,
          },
          events,
        },
      },
    });

    const result = await getTraceDetail(mockClient, { traceId: 'trace-123' });

    expect(result.id).toBe('trace-123');
    expect(result.method).toBe('users.find');
    expect(result.timeline).toBeDefined();
    expect(result.timeline).toHaveLength(3);
    expect(result.rawEvents).toHaveLength(3);
    expect(result.responseTime).toBe('100ms');
    expect(result.responseTimeMs).toBe(100);
  });

  it('should handle trace with no events', async () => {
    mockQuery.mockResolvedValueOnce({
      data: {
        meteorMethodTrace: {
          id: 'trace-123',
          method: 'users.find',
          host: 'server-1',
          time: Date.now(),
          type: 'method',
          totalValue: 100,
          errored: false,
          metrics: {
            total: 100,
            wait: 0,
            waitedOn: null,
            db: 50,
            compute: 50,
            http: 0,
            email: 0,
            async: 0,
            fs: 0,
          },
          events: null,
        },
      },
    });

    const result = await getTraceDetail(mockClient, { traceId: 'trace-123' });

    expect(result.id).toBe('trace-123');
    expect(result.timeline).toEqual([]);
    expect(result.rawEvents).toEqual([]);
  });

  it('should return error for non-existent trace', async () => {
    mockQuery.mockResolvedValueOnce({
      data: {
        meteorMethodTrace: null,
      },
    });

    const result = await getTraceDetail(mockClient, { traceId: 'non-existent' });

    expect(result.error).toBe('Trace with ID "non-existent" not found');
  });

  it('should handle invalid JSON in events', async () => {
    mockQuery.mockResolvedValueOnce({
      data: {
        meteorMethodTrace: {
          id: 'trace-123',
          method: 'users.find',
          host: 'server-1',
          time: Date.now(),
          type: 'method',
          totalValue: 100,
          errored: false,
          metrics: {
            total: 100,
            wait: 0,
            waitedOn: null,
            db: 50,
            compute: 50,
            http: 0,
            email: 0,
            async: 0,
            fs: 0,
          },
          events: 'invalid json',
        },
      },
    });

    const result = await getTraceDetail(mockClient, { traceId: 'trace-123' });

    expect(result.id).toBe('trace-123');
    expect(result.timeline).toEqual([]);
    expect(result.rawEvents).toEqual([]);
  });

  it('should format metrics breakdown', async () => {
    mockQuery.mockResolvedValueOnce({
      data: {
        meteorMethodTrace: {
          id: 'trace-123',
          method: 'users.find',
          host: 'server-1',
          time: Date.now(),
          type: 'method',
          totalValue: 1000,
          errored: false,
          metrics: {
            total: 1000,
            wait: 100,
            waitedOn: null,
            db: 600,
            compute: 200,
            http: 50,
            email: 0,
            async: 50,
            fs: 0,
          },
          events: '[]',
        },
      },
    });

    const result = await getTraceDetail(mockClient, { traceId: 'trace-123' });

    expect(result.breakdown).toContain('DB: 600ms');
    expect(result.breakdown).toContain('Compute: 200ms');
    expect(result.metrics!.db).toBe(600);
    expect(result.metrics!.compute).toBe(200);
  });

  const serverTrace = {
    id: 'trace-123',
    host: 'server-1',
    time: 1758598765000,
    type: 'pub',
    totalValue: 110,
    errored: false,
    metrics: { total: 110, wait: 90, waitedOn: 0, db: 19, compute: 1, http: 0, email: 0, async: 0, fs: 0 },
    // Monti sends events as [type, durationMs, data, details]
    events: JSON.stringify([
      ['start', 0, { userId: 'user-1' }],
      ['wait', 90, { waitOn: [{ msg: 'sub', id: 'sub-1', name: 'posts.list', waitTime: 90 }] }],
      ['db', 19, { coll: 'posts', func: 'observeChanges' }],
      ['compute', 1],
      ['complete', 0],
    ]),
  };

  it('should return publication traces', async () => {
    mockQuery.mockResolvedValueOnce({
      data: {
        meteorMethodTrace: null,
        meteorPubTrace: { ...serverTrace, publication: 'posts.list' },
        httpTrace: null,
      },
    });

    const result = await getTraceDetail(mockClient, { traceId: 'trace-123' });

    expect(result.error).toBeUndefined();
    expect(result.publication).toBe('posts.list');
    expect(result.method).toBeUndefined();
    expect(result.responseTimeMs).toBe(110);
  });

  it('should return HTTP traces', async () => {
    mockQuery.mockResolvedValueOnce({
      data: {
        meteorMethodTrace: null,
        meteorPubTrace: null,
        httpTrace: { ...serverTrace, type: 'http', route: '/api/posts' },
      },
    });

    const result = await getTraceDetail(mockClient, { traceId: 'trace-123' });

    expect(result.error).toBeUndefined();
    expect(result.route).toBe('/api/posts');
  });

  it('should read events in the [type, duration, data] format', async () => {
    mockQuery.mockResolvedValueOnce({
      data: { meteorMethodTrace: { ...serverTrace, type: 'method', method: 'posts.get' } },
    });

    const result = await getTraceDetail(mockClient, { traceId: 'trace-123' });

    expect(result.timeline).toEqual([
      { type: 'start', name: 'start', duration: '0ms', durationMs: 0 },
      { type: 'wait', name: 'wait', duration: '90ms', durationMs: 90 },
      { type: 'db', name: 'posts.observeChanges', duration: '19ms', durationMs: 19 },
      { type: 'compute', name: 'compute', duration: '1ms', durationMs: 1 },
      { type: 'complete', name: 'complete', duration: '0ms', durationMs: 0 },
    ]);
    expect(result.rawEvents?.[1]).toEqual([
      'wait',
      90,
      { waitOn: [{ msg: 'sub', id: 'sub-1', name: 'posts.list', waitTime: 90 }] },
    ]);
  });

  it('should look the ID up as a method, publication and HTTP trace', async () => {
    mockQuery.mockResolvedValueOnce({ data: {} });

    await getTraceDetail(mockClient, { traceId: 'trace-123' });

    const query = print(mockQuery.mock.calls[0][0].query);
    expect(query).toContain('meteorMethodTrace(');
    expect(query).toContain('meteorPubTrace(');
    expect(query).toContain('httpTrace(');
  });
});
