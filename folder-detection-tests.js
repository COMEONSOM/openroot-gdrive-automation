const assert = require('node:assert/strict');

function cleanDriveDocumentTitle(title) {
  const cleaned = String(title || '')
    .trim()
    .replace(/\s*(?:-|–|—|\|)\s*Google Drive(?:\s*(?:-|–|—|\|)\s*Google Chrome)?\s*$/i, '')
    .trim();
  return cleaned && !/^Google Drive$/i.test(cleaned) ? cleaned : '';
}

function getFolderId(pathname) {
  const match = String(pathname || '').match(/\/folders\/([^/]+)/);
  if (!match) return null;
  try { return decodeURIComponent(match[1]); }
  catch { return match[1]; }
}

assert.equal(cleanDriveDocumentTitle('test - Google Drive'), 'test');
assert.equal(cleanDriveDocumentTitle('My holiday photos – Google Drive'), 'My holiday photos');
assert.equal(cleanDriveDocumentTitle('Google Drive'), '');
assert.equal(getFolderId('/drive/u/0/folders/1-8N7gQKcyQuxPX1cl_ok78iNEDJvPyIM'), '1-8N7gQKcyQuxPX1cl_ok78iNEDJvPyIM');
assert.equal(getFolderId('/drive/u/0/my-drive'), null);
console.log('PASS: Drive title cleanup and folder URL detection tests.');
