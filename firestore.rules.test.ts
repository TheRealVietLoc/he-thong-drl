import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const firestoreRules = fs.readFileSync('./firestore.rules', 'utf8');
const storageRules = fs.readFileSync('./storage.rules', 'utf8');

test('Phase 0 Dirty Dozen security rules invariants verification', () => {
  // 1. Default deny catch-all exists
  assert.ok(
    firestoreRules.includes('match /{document=**}') &&
      firestoreRules.includes('allow read, write: if false;'),
    'Must enforce global default-deny catch-all'
  );

  // 2. Strict 3 conditions in both firestore.rules and storage.rules
  assert.ok(
    firestoreRules.includes('request.auth != null') &&
      firestoreRules.includes('request.auth.token.email_verified == true') &&
      firestoreRules.includes("request.auth.token.email.matches('.*@actvn\\\\.edu\\\\.vn$')"),
    'firestore.rules must enforce all 3 authentication conditions simultaneously'
  );

  assert.ok(
    storageRules.includes('request.auth != null') &&
      storageRules.includes('request.auth.token.email_verified == true') &&
      storageRules.includes("request.auth.token.email.matches('.*@actvn\\\\.edu\\\\.vn$')"),
    'storage.rules must enforce all 3 authentication conditions simultaneously'
  );

  // 3. Admin role lookup from users/{ownStudentCode}.role == admin
  assert.ok(
    firestoreRules.includes(
      "get(/databases/$(database)/documents/users/$(ownStudentCode())).data.role == 'admin'"
    ),
    'Must verify admin status from users/{ownStudentCode}'
  );

  // 4. Student create profile: role == 'student', uid == request.auth.uid, promotedBy == null
  assert.ok(
    firestoreRules.includes("request.resource.data.role == 'student'") &&
      firestoreRules.includes('request.resource.data.uid == request.auth.uid') &&
      firestoreRules.includes('request.resource.data.promotedBy == null'),
    'Must enforce role == student, uid == request.auth.uid, promotedBy == null on initial student profile creation'
  );

  // 5. Student first-time link to Excel-imported profile
  assert.ok(
    firestoreRules.includes('resource.data.uid == null') &&
      firestoreRules.includes('request.resource.data.uid == request.auth.uid') &&
      firestoreRules.includes('request.resource.data.role == resource.data.role'),
    'Must only allow linking when resource.data.uid == null and preserve existing role'
  );

  // 6. Prevent admin self-demotion
  assert.ok(
    firestoreRules.includes('studentCode != ownStudentCode()'),
    'Must block admin from revoking their own admin role'
  );

  // 7. Phase 2: Student participation create must be status == 'registered' and earnedPoints == 0
  assert.ok(
    firestoreRules.includes("incoming().status == 'registered'") &&
      firestoreRules.includes('incoming().earnedPoints == 0'),
    'Student create participation must strictly enforce status == registered and earnedPoints == 0'
  );

  // 8. Phase 2: Student participation update forbids self-approval, allows check-out when check-in is already approved, and supports int/float points
  assert.ok(
    firestoreRules.includes("incoming().status == 'pending_review'") &&
      firestoreRules.includes("incoming().status == existing().status") &&
      firestoreRules.includes("incoming().checkInStatus == 'pending_review'") &&
      firestoreRules.includes("incoming().checkInStatus == existing().checkInStatus") &&
      firestoreRules.includes("incoming().checkOutStatus == 'pending_review'") &&
      firestoreRules.includes("incoming().checkOutStatus == existing().checkOutStatus") &&
      firestoreRules.includes('data.earnedPoints is int || data.earnedPoints is float'),
    'Student update participation must forbid self-approval, preserve existing milestone approval on the other milestone, and earnedPoints must support int or float'
  );

  // 9. Phase 2: Storage rules must only allow checkin.jpg or checkout.jpg, < 500KB, and avoid /databases/(default)
  assert.ok(
    storageRules.includes("fileName == 'checkin.jpg' || fileName == 'checkout.jpg'") &&
      storageRules.includes('500 * 1024') &&
      !storageRules.includes('/databases/(default)'),
    'storage.rules must lock fileName to checkin.jpg/checkout.jpg, < 500KB, and avoid /databases/(default)'
  );
});
