const fs = require('fs');
const path = require('path');
const vm = require('vm');
const sourceCandidates = [path.join(__dirname, 'popup.js'), path.join(__dirname, '..', 'popup.js')];
const sourcePath = sourceCandidates.find((candidate) => fs.existsSync(candidate));
if (!sourcePath) throw new Error('Could not find popup.js beside this test or in the parent project folder.');
let source = fs.readFileSync(sourcePath, 'utf8');
source = source.replace(/\n  el\.previewButton\.addEventListener\([\s\S]*?\n\}\)\(\);\s*$/, '\n  globalThis.__test = { extractDateFromFilename, parseExifDate, buildRenamePlan, parseExistingRenamedName, formatDate, renderPlan };\n})();');
function fakeElement() {
  return {
    textContent: '', className: '', disabled: false, hidden: false, dataset: {}, style: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {}, replaceChildren() {}, append() {}, appendChild() {},
    setAttribute() {}
  };
}
const elements = new Map();
const document = {
  getElementById(id) { if (!elements.has(id)) elements.set(id, fakeElement()); return elements.get(id); },
  createElement() { return fakeElement(); }
};
const chrome = {
  runtime: { lastError: null },
  identity: {
    getAuthToken(_opts, cb) { cb('test-token'); },
    removeCachedAuthToken(_opts, cb) { cb(); }
  },
  tabs: { query(_opts, cb) { cb([]); } },
  storage: { local: {
    get(_key, cb) { cb({}); },
    set(_value, cb) { cb(); },
    remove(_key, cb) { cb(); }
  }}
};
const context = { console, document, chrome, window: { confirm: () => true }, URL, URLSearchParams, Date, Math, Number, String, Map, Set, Blob, Headers, AbortController, fetch: async () => { throw new Error('not called'); }, setTimeout, clearTimeout, Promise, encodeURIComponent, decodeURIComponent };
vm.runInNewContext(source, context);
const { extractDateFromFilename, parseExifDate, buildRenamePlan, formatDate } = context.__test;
function assert(condition, message) { if (!condition) throw new Error(message); }
assert(formatDate(extractDateFromFilename('IMG_20220701_001.jpg')) === '01072022', 'YYYYMMDD parse failed');
assert(formatDate(extractDateFromFilename('photo_01-07-2022.jpg')) === '01072022', 'DD-MM-YYYY parse failed');
assert(formatDate(extractDateFromFilename('photo_01072022.jpg')) === '01072022', 'DDMMYYYY parse failed');
assert(formatDate(extractDateFromFilename('photo_29-02-2024.jpg')) === '29022024', 'leap date parse failed');
assert(extractDateFromFilename('photo_31-02-2024.jpg') === null, 'invalid date should be rejected');
assert(formatDate(parseExifDate('2022:07:01 14:05:09')) === '01072022', 'EXIF date parse failed');
const plan = buildRenamePlan([
  { id: 'a', name: 'IMG_01072022_001.jpg', mimeType: 'image/jpeg', parents: ['folder'], md5Checksum: 'same' },
  { id: 'b', name: 'new_photo_2022-07-01.jpg', mimeType: 'image/jpeg', createdTime: '2022-07-01T10:00:00Z', parents: ['folder'], md5Checksum: 'same' },
  { id: 'c', name: 'clip_2022-07-01.mp4', mimeType: 'video/mp4', createdTime: '2022-07-01T10:00:00Z', parents: ['folder'] }
]);
assert(plan.items.length === 2, 'two new media files should be planned');
assert(plan.items.find(x => x.id === 'b').newName === 'IMG_01072022_002.jpg', 'existing sequence should be reserved');
assert(plan.items.find(x => x.id === 'c').newName === 'VID_01072022_001.mp4', 'video sequence should be independent');
assert(plan.stats.duplicateGroups === 1 && plan.stats.duplicateFiles === 2, 'duplicate checksum warning should be detected');
const explainPlan = buildRenamePlan([
  { id: 'pdf', name: 'annual-report.pdf', mimeType: 'application/pdf', createdTime: '2025-01-01T00:00:00Z', parents: ['folder'] },
  { id: 'folder-child', name: 'Receipts', mimeType: 'application/vnd.google-apps.folder', parents: ['folder'] },
  { id: 'renamed', name: 'IMG_01072022_004.jpg', mimeType: 'image/jpeg', parents: ['folder'] },
  { id: 'no-date', name: 'unnamed-image.jpg', mimeType: 'image/jpeg', parents: ['folder'], capabilities: { canRename: true } },
  { id: 'no-permission', name: 'photo_2022-07-01.jpg', mimeType: 'image/jpeg', createdTime: '2022-07-01T00:00:00Z', parents: ['folder'], capabilities: { canRename: false } }
]);
assert(explainPlan.items.length === 0, 'all explanation test files should be excluded from rename candidates');
assert(explainPlan.skippedItems.length === 5, 'each non-renamed file should have a detailed explanation');
assert(explainPlan.skippedItems.find(x => x.id === 'pdf').reason.includes('PDF files are not supported'), 'PDF skip reason missing');
assert(explainPlan.skippedItems.find(x => x.id === 'folder-child').reason.includes('subfolder'), 'subfolder skip reason missing');
assert(explainPlan.skippedItems.find(x => x.id === 'renamed').category === 'Already named', 'already-renamed reason missing');
assert(explainPlan.skippedItems.find(x => x.id === 'no-date').category === 'Date unavailable', 'no-date reason missing');
assert(explainPlan.skippedItems.find(x => x.id === 'no-permission').category === 'No permission', 'permission reason missing');
console.log('PASS: date parsing, strict validation, EXIF parsing, sequence reservation, duplicate detection, and detailed skip explanations.');


// Regression test: the summary must count every direct child, not only supported media.
const mixedFolderPlan = buildRenamePlan([
  { id: 'img1', name: 'photo_2026-12-01_a.jpg', mimeType: 'image/jpeg', createdTime: '2026-12-01T08:00:00Z', parents: ['folder'] },
  { id: 'img2', name: 'photo_2026-12-01_b.jpg', mimeType: 'image/jpeg', createdTime: '2026-12-01T08:01:00Z', parents: ['folder'] },
  { id: 'img3', name: 'photo_2026-12-01_c.png', mimeType: 'image/png', createdTime: '2026-12-01T08:02:00Z', parents: ['folder'] },
  { id: 'img4', name: 'photo_2026-12-01_d.webp', mimeType: 'image/webp', createdTime: '2026-12-01T08:03:00Z', parents: ['folder'] },
  { id: 'vid1', name: 'clip_2026-12-01_a.mp4', mimeType: 'video/mp4', createdTime: '2026-12-01T08:04:00Z', parents: ['folder'] },
  { id: 'vid2', name: 'clip_2026-12-01_b.mov', mimeType: 'video/quicktime', createdTime: '2026-12-01T08:05:00Z', parents: ['folder'] },
  { id: 'pdf1', name: 'annual-report.pdf', mimeType: 'application/pdf', createdTime: '2026-12-01T08:06:00Z', parents: ['folder'] }
]);
assert(mixedFolderPlan.stats.totalFiles === 7, 'total files must include supported and unsupported entries');
assert(mixedFolderPlan.stats.mediaFiles === 6, 'supported media count should remain six');
assert(mixedFolderPlan.items.length === 6, 'all six supported media files should be eligible for renaming');
assert(mixedFolderPlan.skippedItems.length === 1, 'the PDF should appear as one skipped item');
assert(mixedFolderPlan.skippedItems[0].name === 'annual-report.pdf', 'the PDF skip detail should identify the file');

const { renderPlan } = context.__test;
renderPlan(mixedFolderPlan);
assert(elements.get('metricTotal').textContent === '7', 'visible Total files metric must show seven');
assert(elements.get('metricRename').textContent === '6', 'visible To rename metric must show six');
assert(elements.get('metricSkipped').textContent === '1', 'visible Skipped metric must show one');
console.log('PASS: mixed folder summary shows 7 total files, 6 rename candidates, and 1 explained PDF skip.');
