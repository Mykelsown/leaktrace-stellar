import { describe, expect, it } from 'vitest';
import { parseRoute } from '../src/lib/router';

describe('parseRoute', () => {
  it('maps every page', () => {
    expect(parseRoute('/')).toEqual({ page: 'home' });
    expect(parseRoute('/check')).toEqual({ page: 'check' });
    expect(parseRoute('/check/')).toEqual({ page: 'check' });
    expect(parseRoute('/owner')).toEqual({ page: 'owner' });
    expect(parseRoute('/owner/datasets/4')).toEqual({ page: 'dataset', datasetId: 4 });
    expect(parseRoute('/partner')).toEqual({ page: 'partner' });
    expect(parseRoute('/reports/12')).toEqual({ page: 'report', reportId: 12 });
    expect(parseRoute('/activity')).toEqual({ page: 'activity' });
  });

  it('rejects malformed ids and unknown paths', () => {
    for (const path of [
      '/reports/0',
      '/reports/abc',
      '/reports/1.5',
      '/reports/-1',
      '/owner/datasets/',
      '/nope',
      '/check/extra',
    ]) {
      expect(parseRoute(path)).toEqual({ page: 'not-found' });
    }
    expect(parseRoute('/reports/4294967296')).toEqual({ page: 'not-found' });
  });
});
