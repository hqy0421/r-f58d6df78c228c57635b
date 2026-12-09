function localPath(name, origin) {
  try {
    const url = new URL(name, origin);
    return url.origin === origin ? url.pathname : null;
  } catch {
    return null;
  }
}

function finite(value) {
  return Number.isFinite(value) ? value : null;
}

export function resourceRow(entry, origin) {
  const path = localPath(entry.name, origin);
  if (!path) return null;
  const request = finite(entry.requestStart);
  const first = finite(entry.responseStart);
  const last = finite(entry.responseEnd);
  return {
    path,
    initiator: entry.initiatorType || 'unknown',
    start: entry.startTime,
    end: last,
    duration: entry.duration,
    waitMs: request > 0 && first >= request ? first - request : null,
    bodyMs: first > 0 && last >= first ? last - first : null,
    transferBytes: finite(entry.transferSize),
    encodedBytes: finite(entry.encodedBodySize),
    decodedBytes: finite(entry.decodedBodySize),
    protocol: entry.nextHopProtocol || null,
    responseStatus: finite(entry.responseStatus)
  };
}

export class ResourceLog {
  constructor(clock, origin) {
    this.clock = clock;
    this.origin = origin;
    this.clock.setResourceTimingBufferSize?.(2048);
  }

  since(start, end, paths = null) {
    const wanted = paths ? new Set(paths) : null;
    const entries = this.clock.getEntriesByType?.('resource') ?? [];
    const result = [];
    for (const entry of entries) {
      if (entry.startTime < start || entry.startTime > end) continue;
      const row = resourceRow(entry, this.origin);
      if (!row || (wanted && !wanted.has(row.path))) continue;
      result.push(row);
    }
    return result.sort((a, b) => a.start - b.start);
  }

  forTrace(trace, kernel) {
    const paths = [kernel.native?.url, kernel.compat?.url, kernel.calibration.url].filter(Boolean);
    return this.since(trace.start, trace.end, paths);
  }
}

export function summarizeResources(entries) {
  const seen = new Set();
  let transfers = 0;
  let decoded = 0;
  let missingSizes = 0;
  let lastEnd = null;
  for (const entry of entries) {
    seen.add(entry.path);
    if (entry.transferBytes === null) {
      missingSizes++;
    } else {
      transfers += entry.transferBytes;
    }
    decoded += entry.decodedBytes ?? 0;
    if (Number.isFinite(entry.end)) lastEnd = Math.max(lastEnd ?? 0, entry.end);
  }
  return {
    requests: entries.length,
    distinct: seen.size,
    transfers,
    decoded,
    missingSizes,
    lastEnd
  };
}

export function inventoryResources(entries, catalog) {
  const assets = new Map();
  for (const kernel of catalog.list()) {
    for (const [kind, artifact] of [
      ['wasm', kernel.native],
      ['compatible', kernel.compat],
      ['calibration', kernel.calibration]
    ]) {
      if (!artifact) continue;
      const previous = assets.get(artifact.url);
      if (previous) {
        previous.kernels.push(kernel.id);
        continue;
      }
      assets.set(artifact.url, {
        path: artifact.url,
        kind,
        declaredBytes: artifact.bytes,
        kernels: [kernel.id],
        requests: 0,
        observedBodyBytes: 0,
        transferBytes: 0,
        unknownTransfers: 0,
        earliest: null,
        latest: null
      });
    }
  }
  for (const entry of entries) {
    const row = assets.get(entry.path);
    if (!row) continue;
    row.requests++;
    if (entry.transferBytes === null) row.unknownTransfers++;
    else row.transferBytes += entry.transferBytes;
    row.observedBodyBytes += entry.decodedBytes ?? 0;
    if (Number.isFinite(entry.start)) row.earliest = Math.min(row.earliest ?? Infinity, entry.start);
    if (Number.isFinite(entry.end)) row.latest = Math.max(row.latest ?? 0, entry.end);
  }
  const rows = Array.from(assets.values());
  const observed = rows.filter(row => row.requests);
  return {
    rows,
    requestedAssets: observed.length,
    availableAssets: rows.length,
    repeatedRequests: observed.reduce((sum, row) => sum + row.requests - 1, 0),
    transferBytes: observed.reduce((sum, row) => sum + row.transferBytes, 0),
    unknownTransfers: observed.reduce((sum, row) => sum + row.unknownTransfers, 0)
  };
}
