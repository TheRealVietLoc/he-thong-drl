import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  collectAppealEvidencePublicIds,
  extractCloudinaryPublicIdFromUrl,
  isValidActvnPublicId,
  normalizeCloudinaryPublicId,
  resolveParticipationMilestonePublicId,
} from './cloudinaryLifecycle';
import {
  buildAppealImageClearWrite,
  buildEventMarkPurgedWrite,
  buildParticipationImageClearWrite,
  chunkItems,
  CLOUDINARY_BATCH_SIZE,
  collectPublicIdsFromDocs,
  FIRESTORE_BATCH_SIZE,
  FirestoreRestDocument,
  hasAppealImageData,
  hasParticipationImageData,
  isEventEligibleForImagePurge,
  verifyCronAuthorizationHeader,
} from '../../api/cron/purge-expired-images';
import { extractBearerToken, normalizeDeleteEventIds } from '../../api/admin/delete-event';
import { parseRequestedPublicIds } from '../../api/delete-photo';
import { purgeEventImagesOnCloudinary } from '../../api/_lib/cloudinaryPurge';

test('extractCloudinaryPublicIdFromUrl parses fixed-folder, legacy, Dynamic Folder, and transformed Cloudinary URLs safely', () => {
  assert.equal(
    extractCloudinaryPublicIdFromUrl(
      'https://res.cloudinary.com/demo-cloud/image/upload/v1733731200/actvn_events/ev_123/appeal_CT110159_1_1733731200_abc.jpg'
    ),
    'actvn_events/ev_123/appeal_CT110159_1_1733731200_abc'
  );

  assert.equal(
    extractCloudinaryPublicIdFromUrl(
      'https://res.cloudinary.com/demo-cloud/image/upload/w_240,c_limit,q_auto,f_auto/v1733731200/actvn_events/ev_99/CT110159_checkin_123.webp'
    ),
    'actvn_events/ev_99/CT110159_checkin_123'
  );

  // Legacy folder & Dynamic Folder Mode (root public_id without actvn_events/ prefix)
  assert.equal(
    extractCloudinaryPublicIdFromUrl(
      'https://res.cloudinary.com/demo-cloud/image/upload/v1733731200/legacy_folder/old_photo.png'
    ),
    'legacy_folder/old_photo'
  );
  assert.equal(
    extractCloudinaryPublicIdFromUrl(
      'https://res.cloudinary.com/demo-cloud/image/upload/v1733731200/abc123randomid.jpg'
    ),
    'abc123randomid'
  );

  // Reject non-Cloudinary URLs and path traversal
  assert.equal(
    extractCloudinaryPublicIdFromUrl('https://example.com/image/upload/actvn_events/ev1/file.jpg'),
    null
  );
  assert.equal(
    extractCloudinaryPublicIdFromUrl(
      'https://res.cloudinary.com/demo-cloud/image/upload/v1/actvn_events/../secret/file.jpg'
    ),
    null
  );
  assert.equal(isValidActvnPublicId('actvn_events/ev1/../bad'), false);
  assert.equal(normalizeCloudinaryPublicId('/v1733731200/actvn_events/ev1/photo.webp'), 'actvn_events/ev1/photo');
});

test('resolveParticipationMilestonePublicId prioritizes PublicId, falls back to Path and Cloudinary URL', () => {
  assert.equal(
    resolveParticipationMilestonePublicId(
      {
        checkInPhotoPublicId: 'actvn_events/ev1/CT110159_checkin_1',
        checkInPhotoUrl: 'https://res.cloudinary.com/demo/image/upload/v1/other_id.jpg',
      },
      'checkin'
    ),
    'actvn_events/ev1/CT110159_checkin_1'
  );

  assert.equal(
    resolveParticipationMilestonePublicId(
      {
        checkOutPhotoPublicId: null,
        checkOutPhotoPath: null,
        checkOutPhotoUrl:
          'https://res.cloudinary.com/demo/image/upload/v1700000/dynamic_root_photo_99.jpg',
      },
      'checkout'
    ),
    'dynamic_root_photo_99'
  );
});

test('collectAppealEvidencePublicIds merges publicIds, paths, and URL fallbacks with deduplication', () => {
  const result = collectAppealEvidencePublicIds({
    evidencePhotoPublicIds: ['actvn_events/ev1/appeal_CT110159_1_a'],
    evidencePhotoPaths: ['actvn_events/ev1/appeal_CT110159_1_a'],
    evidencePhotoUrls: [
      'https://res.cloudinary.com/demo/image/upload/v1/actvn_events/ev1/appeal_CT110159_1_a.jpg',
      'https://res.cloudinary.com/demo/image/upload/v2/dynamic_appeal_b.png',
    ],
  });

  assert.deepEqual(result, [
    'actvn_events/ev1/appeal_CT110159_1_a',
    'dynamic_appeal_b',
  ]);
});

test('parseRequestedPublicIds supports single publicId, batch publicIds, URL normalization, and rejects traversal', () => {
  assert.deepEqual(parseRequestedPublicIds({ publicId: 'actvn_events/ev1/file_a.jpg' }), {
    ok: true,
    publicIds: ['actvn_events/ev1/file_a'],
  });

  assert.deepEqual(
    parseRequestedPublicIds({
      publicIds: [
        'actvn_events/ev1/appeal_1',
        'https://res.cloudinary.com/demo/image/upload/v123/dynamic_appeal_2.webp',
        'actvn_events/ev1/appeal_1',
      ],
    }),
    {
      ok: true,
      publicIds: ['actvn_events/ev1/appeal_1', 'dynamic_appeal_2'],
    }
  );

  assert.equal(parseRequestedPublicIds({}).ok, false);
  assert.equal(parseRequestedPublicIds({ publicIds: ['actvn_events/../evil'] }).ok, false);
});

test('purgeEventImagesOnCloudinary executes Layer 1 (public_ids) and Layer 2 (prefix partial loop + asset_folder + delete_folder)', async () => {
  const originalFetch = globalThis.fetch;
  const prevCloud = process.env.VITE_CLOUDINARY_CLOUD_NAME;
  const prevKey = process.env.CLOUDINARY_API_KEY;
  const prevSecret = process.env.CLOUDINARY_API_SECRET;

  process.env.VITE_CLOUDINARY_CLOUD_NAME = 'test-cloud';
  process.env.CLOUDINARY_API_KEY = 'test-key';
  process.env.CLOUDINARY_API_SECRET = 'test-secret';

  const calls: Array<{ url: string; method: string; body?: string }> = [];
  let prefixCallCount = 0;

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method || 'GET';
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ url, method, body });

    // Layer 1: DELETE /resources/image/upload (body has public_ids[])
    if (url.endsWith('/resources/image/upload') && method === 'DELETE') {
      return new Response(
        JSON.stringify({
          deleted: {
            'legacy_root_1': 'deleted',
            'actvn_events/ev_demo/photo_2': 'not_found',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Layer 2a: prefix loop (partial: true on 1st call, false on 2nd call)
    if (url.includes('/resources/image/upload?prefix=')) {
      prefixCallCount++;
      if (prefixCallCount === 1) {
        return new Response(
          JSON.stringify({
            deleted: { 'actvn_events/ev_demo/orphan_1': 'deleted' },
            partial: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          deleted: { 'actvn_events/ev_demo/orphan_2': 'deleted' },
          partial: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    // Layer 2b: by_asset_folder (simulate Fixed Folder Mode returning 404 -> ignored safely)
    if (url.includes('/resources/by_asset_folder?asset_folder=')) {
      return new Response(JSON.stringify({ error: { message: 'Not found' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Layer 2c: delete empty folder
    if (url.includes('/folders/actvn_events/ev_demo')) {
      return new Response(JSON.stringify({ deleted: ['actvn_events/ev_demo'] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({}), { status: 404 });
  }) as typeof fetch;

  try {
    const summary = await purgeEventImagesOnCloudinary('ev_demo', [
      'legacy_root_1',
      'actvn_events/ev_demo/photo_2',
    ]);

    assert.equal(summary.eventId, 'ev_demo');
    assert.equal(summary.deletedByPublicIds, 1);
    assert.equal(summary.deletedByPrefix, 2);
    assert.equal(summary.deletedByAssetFolder, 0);
    assert.equal(summary.totalDeleted, 3);
    assert.equal(summary.folderDeleted, true);
    assert.equal(prefixCallCount, 2);
    assert.equal(calls.length, 5);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevCloud === undefined) delete process.env.VITE_CLOUDINARY_CLOUD_NAME;
    else process.env.VITE_CLOUDINARY_CLOUD_NAME = prevCloud;
    if (prevKey === undefined) delete process.env.CLOUDINARY_API_KEY;
    else process.env.CLOUDINARY_API_KEY = prevKey;
    if (prevSecret === undefined) delete process.env.CLOUDINARY_API_SECRET;
    else process.env.CLOUDINARY_API_SECRET = prevSecret;
  }
});

test('verifyCronAuthorizationHeader enforces exact Bearer CRON_SECRET and fails closed when unset', () => {
  assert.equal(verifyCronAuthorizationHeader('Bearer super-secret-cron-token', 'super-secret-cron-token'), true);
  assert.equal(verifyCronAuthorizationHeader('Bearer wrong-token', 'super-secret-cron-token'), false);
  assert.equal(verifyCronAuthorizationHeader('Basic super-secret-cron-token', 'super-secret-cron-token'), false);
  assert.equal(verifyCronAuthorizationHeader(undefined, 'super-secret-cron-token'), false);
  assert.equal(verifyCronAuthorizationHeader('Bearer ', ''), false);
  assert.equal(verifyCronAuthorizationHeader('Bearer anything', undefined), false);
});

test('isEventEligibleForImagePurge only selects events where imagesPurgedAt is null or missing', () => {
  assert.equal(
    isEventEligibleForImagePurge({
      name: 'projects/p/databases/d/documents/events/ev1',
      fields: { imagesPurgedAt: { nullValue: null } },
    }),
    true
  );
  assert.equal(
    isEventEligibleForImagePurge({
      name: 'projects/p/databases/d/documents/events/ev2',
      fields: {},
    }),
    true
  );
  assert.equal(
    isEventEligibleForImagePurge({
      name: 'projects/p/databases/d/documents/events/ev3',
      fields: { imagesPurgedAt: { timestampValue: '2026-12-09T17:00:00Z' } },
    }),
    false
  );
});

test('cron purge write builders clear only image fields and preserve attendance/points/status', () => {
  const partWrite = buildParticipationImageClearWrite(
    'projects/p/databases/d/documents/participations/ev1_CT110159'
  ) as {
    update: { fields: Record<string, unknown> };
    updateMask: { fieldPaths: string[] };
  };
  assert.deepEqual(partWrite.updateMask.fieldPaths, [
    'checkInPhotoUrl',
    'checkInPhotoPublicId',
    'checkInPhotoPath',
    'checkOutPhotoUrl',
    'checkOutPhotoPublicId',
    'checkOutPhotoPath',
  ]);
  assert.equal(partWrite.updateMask.fieldPaths.includes('earnedPoints'), false);
  assert.equal(partWrite.updateMask.fieldPaths.includes('status'), false);

  const appealWrite = buildAppealImageClearWrite(
    'projects/p/databases/d/documents/appeals/ev1_CT110159_1'
  ) as {
    updateMask: { fieldPaths: string[] };
  };
  assert.deepEqual(appealWrite.updateMask.fieldPaths, [
    'evidencePhotoUrls',
    'evidencePhotoPublicIds',
    'evidencePhotoPaths',
  ]);
  assert.equal(appealWrite.updateMask.fieldPaths.includes('status'), false);

  const markWrite = buildEventMarkPurgedWrite(
    'projects/p/databases/d/documents/events/ev1'
  ) as {
    transform: { fieldTransforms: Array<{ fieldPath: string; setToServerValue: string }> };
  };
  assert.equal(markWrite.transform.fieldTransforms[0].fieldPath, 'imagesPurgedAt');
  assert.equal(markWrite.transform.fieldTransforms[0].setToServerValue, 'REQUEST_TIME');
});

test('collectPublicIdsFromDocs, image presence checks, and chunk sizes (100 / 400)', () => {
  const partDocs: FirestoreRestDocument[] = [
    {
      name: 'projects/p/databases/d/documents/participations/ev1_CT110159',
      fields: {
        checkInPhotoPublicId: { stringValue: 'actvn_events/ev1/CT110159_checkin_1' },
        checkOutPhotoUrl: {
          stringValue:
            'https://res.cloudinary.com/demo/image/upload/v9/dynamic_checkout_legacy.jpg',
        },
      },
    },
    {
      name: 'projects/p/databases/d/documents/participations/ev1_CT110160',
      fields: {
        checkInPhotoUrl: { nullValue: null },
      },
    },
  ];
  const appealDocs: FirestoreRestDocument[] = [
    {
      name: 'projects/p/databases/d/documents/appeals/ev1_CT110159_1',
      fields: {
        evidencePhotoPublicIds: {
          arrayValue: {
            values: [{ stringValue: 'actvn_events/ev1/appeal_CT110159_1_abc' }],
          },
        },
      },
    },
  ];

  assert.equal(hasParticipationImageData(partDocs[0].fields), true);
  assert.equal(hasParticipationImageData(partDocs[1].fields), false);
  assert.equal(hasAppealImageData(appealDocs[0].fields), true);
  assert.equal(hasAppealImageData({ evidencePhotoUrls: { arrayValue: { values: [] } } }), false);

  const collected = collectPublicIdsFromDocs(partDocs, appealDocs);
  assert.deepEqual(collected, [
    'actvn_events/ev1/CT110159_checkin_1',
    'dynamic_checkout_legacy',
    'actvn_events/ev1/appeal_CT110159_1_abc',
  ]);

  assert.equal(CLOUDINARY_BATCH_SIZE, 100);
  assert.equal(FIRESTORE_BATCH_SIZE, 400);
  const sample250 = Array.from({ length: 250 }, (_, i) => i);
  assert.deepEqual(
    chunkItems(sample250, CLOUDINARY_BATCH_SIZE).map((c) => c.length),
    [100, 100, 50]
  );
  const sample850 = Array.from({ length: 850 }, (_, i) => i);
  assert.deepEqual(
    chunkItems(sample850, FIRESTORE_BATCH_SIZE).map((c) => c.length),
    [400, 400, 50]
  );
});

test('normalizeDeleteEventIds validates and deduplicates IDs while blocking path traversal', () => {
  assert.deepEqual(normalizeDeleteEventIds({ eventIds: ['ev_1', 'ev_2', 'ev_1'] }), {
    ok: true,
    eventIds: ['ev_1', 'ev_2'],
  });
  assert.deepEqual(normalizeDeleteEventIds({ eventId: 'ev_single' }), {
    ok: true,
    eventIds: ['ev_single'],
  });
  assert.equal(normalizeDeleteEventIds({ eventIds: [] }).ok, false);
  assert.equal(normalizeDeleteEventIds({ eventIds: ['../users/CT110159'] }).ok, false);
  assert.equal(extractBearerToken('Bearer abcdef1234567890'), 'abcdef1234567890');
  assert.equal(extractBearerToken('Bearer short'), null);
});

test('vercel.json schedules /api/cron/purge-expired-images at 0 17 * * *', () => {
  const raw = fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8');
  const parsed = JSON.parse(raw) as { crons?: Array<{ path: string; schedule: string }> };
  assert.ok(Array.isArray(parsed.crons));
  assert.deepEqual(parsed.crons, [
    {
      path: '/api/cron/purge-expired-images',
      schedule: '0 17 * * *',
    },
  ]);
});
