import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectAllCursorPages,
  paginateList,
} from './userListPagination';

test('paginateList handles empty lists safely', () => {
  const res = paginateList([], 3, 50);
  assert.deepEqual(res, {
    items: [],
    currentPage: 1,
    totalPages: 1,
    totalItems: 0,
    startItem: 0,
    endItem: 0,
    hasPrev: false,
    hasNext: false,
  });
});

test('paginateList slices lists exceeding 1000 records and clamps out-of-range pages', () => {
  const users = Array.from({ length: 1450 }, (_, idx) => ({
    studentCode: idx >= 1200 ? `DT07${String(idx).padStart(4, '0')}` : `CT08${String(idx).padStart(4, '0')}`,
    className: idx >= 1200 ? 'DT07' : 'CT8A',
  }));

  const firstPage = paginateList(users, 1, 50);
  assert.equal(firstPage.items.length, 50);
  assert.equal(firstPage.currentPage, 1);
  assert.equal(firstPage.totalPages, 29);
  assert.equal(firstPage.startItem, 1);
  assert.equal(firstPage.endItem, 50);
  assert.equal(firstPage.hasPrev, false);
  assert.equal(firstPage.hasNext, true);

  // Page containing DT07 students past the 1000 mark
  const lastPage = paginateList(users, 999, 50);
  assert.equal(lastPage.currentPage, 29);
  assert.equal(lastPage.startItem, 1401);
  assert.equal(lastPage.endItem, 1450);
  assert.equal(lastPage.items.length, 50);
  assert.equal(lastPage.items[0].className, 'DT07');
  assert.equal(lastPage.hasPrev, true);
  assert.equal(lastPage.hasNext, false);

  // Negative/zero page clamps to 1
  const clampedLow = paginateList(users, 0, 50);
  assert.equal(clampedLow.currentPage, 1);
});

test('collectAllCursorPages loads all pages beyond 1000 records including DT07 tail documents', async () => {
  const allDocs = [
    ...Array.from({ length: 700 }, (_, i) => ({
      id: `AT07${String(i).padStart(4, '0')}`,
      className: 'AT07',
    })),
    ...Array.from({ length: 500 }, (_, i) => ({
      id: `CT07${String(i).padStart(4, '0')}`,
      className: 'CT07',
    })),
    ...Array.from({ length: 250 }, (_, i) => ({
      id: `DT07${String(i).padStart(4, '0')}`,
      className: 'DT07',
    })),
  ];

  const fetchedCursors: Array<number | null> = [];

  const result = await collectAllCursorPages({
    pageSize: 1000,
    fetchPage: async (cursor: number | null, pageSize: number) => {
      fetchedCursors.push(cursor);
      const start = cursor === null ? 0 : cursor + 1;
      const slice = allDocs.slice(start, start + pageSize);
      return {
        items: slice,
        lastCursor: slice.length > 0 ? start + slice.length - 1 : null,
        rawCount: slice.length,
      };
    },
  });

  assert.equal(result.length, 1450);
  assert.deepEqual(fetchedCursors, [null, 999]);
  assert.equal(result.filter((d) => d.className === 'DT07').length, 250);
});

test('collectAllCursorPages stops cleanly when cancelled or hitting maxPages', async () => {
  let calls = 0;
  const cancelledRes = await collectAllCursorPages({
    pageSize: 2,
    maxPages: 10,
    isCancelled: () => calls >= 1,
    fetchPage: async (cursor: number | null, pageSize: number) => {
      calls++;
      const start = cursor === null ? 0 : cursor + 1;
      return {
        items: [start, start + 1],
        lastCursor: start + pageSize - 1,
        rawCount: pageSize,
      };
    },
  });

  // Mid-flight cancellation after fetchPage resolves discards stale page results
  assert.equal(calls, 1);
  assert.deepEqual(cancelledRes, []);

  let cappedCalls = 0;
  const cappedRes = await collectAllCursorPages({
    pageSize: 2,
    maxPages: 3,
    fetchPage: async (cursor: number | null, pageSize: number) => {
      cappedCalls++;
      const start = cursor === null ? 0 : cursor + 1;
      return {
        items: [start, start + 1],
        lastCursor: start + pageSize - 1,
        rawCount: pageSize,
      };
    },
  });

  assert.equal(cappedCalls, 3);
  assert.equal(cappedRes.length, 6);
});
