<div align="center">

# Openroot GDrive Automation System

**A Manifest V3 Chrome extension for previewing and renaming image and video files in Google Drive.**

Built by [Openroot Systems](https://openrootsystems.in/)

[![Chrome Extension](https://img.shields.io/badge/Chrome_Extension-Manifest_V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?logo=javascript&logoColor=black)](https://developer.mozilla.org/docs/Web/JavaScript)
[![Google Drive API](https://img.shields.io/badge/Google_Drive_API-v3-34A853?logo=googledrive&logoColor=white)](https://developers.google.com/drive/api/v3/reference/files)
[![Version](https://img.shields.io/badge/version-10.7.6-0f1f3d)](#project-structure)

</div>

## Overview

Openroot GDrive Automation System is a Chrome Extension that standardizes image and video filenames in the Google Drive folder open in the active browser tab. It reads the folder's direct children through Google Drive API v3, prepares a rename preview, and changes names only after the user confirms.

The extension supports image and video MIME types. Unsupported items are left unchanged and shown in the **Files not renamed** section with an explanation.

## Key features

- Detects the active Google Drive folder when the popup opens, using the folder URL and page context/title.
- Shows the folder name without requesting OAuth or changing files during popup initialization.
- Builds a preview before any file is renamed; the user must confirm the rename operation.
- Lists all direct child items in the summary, including unsupported file types.
- Renames supported `image/*` and `video/*` files only.
- Explains why files were skipped, including unsupported types, already-renamed files, unavailable dates, and missing rename permission.
- Reads all Drive list pages using `nextPageToken` and a page size of 1,000.
- Resolves dates from the filename, image EXIF metadata, then Drive `createdTime`.
- Sorts candidates chronologically and preserves the original filename extension.
- Reserves sequence numbers already used by files in the folder and avoids name collisions.
- Warns about possible exact duplicates using Drive MD5 checksums; duplicates are not deleted or automatically skipped.
- Rechecks file name, parent folder, trash status, and rename capability before changing each file.
- Retries selected transient network and Google Drive API errors with backoff.
- Saves the last rename run in `chrome.storage.local` and provides an Undo action with safety checks.
- Displays progress and per-file outcomes during rename and undo operations.

## Naming convention

```text
IMG_01072022_001.jpg
VID_02072022_001.mp4
```

| Segment | Meaning |
| --- | --- |
| `IMG` / `VID` | `IMG` for image MIME types and `VID` for video MIME types. |
| `DDMMYYYY` | Resolved date formatted in the browser's local time zone. |
| `001` | Sequence number for the same media prefix and date. Existing matching names are scanned so their sequence numbers are reserved. |
| `.jpg` / `.mp4` | Original filename extension is preserved, including its case. |

### Date resolution

The extension uses this priority order:

1. **Filename:** recognizes numeric date patterns such as `20220701`, `2022-07-01`, `2022_07_01`, `01-07-2022`, and `01072022`.
2. **Photo EXIF:** reads the available `imageMediaMetadata.time` value.
3. **Google Drive creation time:** uses `createdTime` when a filename or EXIF date is unavailable.

Invalid calendar dates are rejected. If no reliable date is available, the file is skipped and an explanation is shown.

## How it works

1. The popup checks the active browser tab and identifies a Google Drive folder from its URL.
2. The content script can return the folder name from the Drive page; the popup can also use the browser tab title as a fallback.
3. The user selects **Preview rename**. The extension obtains an OAuth token and verifies the folder through Drive API.
4. It lists the folder's direct, non-trashed children and builds a rename plan.
5. The preview shows total files, rename candidates, skipped files, issues, proposed names, and any duplicate warning.
6. The user selects **Rename files** and confirms the operation.
7. Before each update, the extension checks that the file still exists in the same folder, has not changed name, and can still be renamed.
8. Successful changes are saved to the local Undo history. Failed or skipped items are reported with reasons.
9. **Undo last run** attempts to restore original names, in reverse order, without overwriting files that have changed or moved since the rename.

## Project structure

```text
.
├── manifest.json
├── content.js
├── icon.png
├── popup.html
├── popup.js
├── tests/
│   ├── folder-detection-tests.js
│   └── test-harness.js
├── README.md
└── .gitignore
```

`tests/` contains Node.js developer tests. These files are part of the source repository but are not required at runtime and must not be included in the Chrome Web Store ZIP.

## Technology stack

| Area | Implementation |
| --- | --- |
| Extension platform | Chrome Extensions Manifest V3 |
| Language | Vanilla JavaScript |
| UI | HTML and inline CSS |
| Authentication | Chrome Identity API (`chrome.identity.getAuthToken`) |
| Google integration | Google Drive API v3 using `fetch()` |
| Local state | `chrome.storage.local` for the last rename run / Undo history |
| Automated tests | Node.js built-in modules; no test framework dependency |

## Installation and development setup

### Prerequisites

- Google Chrome or a Chromium browser that supports Manifest V3 extensions.
- Node.js for running the developer test scripts.
- A Google account with permission to rename files in the target Drive folder.
- A Google OAuth Chrome Extension client configured for the extension ID being tested.

### Load the extension locally

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Select **Load unpacked** and choose the project folder containing `manifest.json`.
4. Open a Google Drive folder in the active tab.
5. Open the extension popup. The folder name should be detected before Preview is run.

### OAuth configuration

The OAuth client ID and Drive scope are declared in `manifest.json`. The extension uses Chrome Identity API and requests the `https://www.googleapis.com/auth/drive` scope.

The OAuth Chrome Extension client must be configured for the Extension ID being used. A locally loaded unpacked extension can have a different ID from the published Chrome Web Store item. Do not publish or share OAuth client secrets; this extension uses the client ID in its manifest and does not require a client secret in the source repository.

## Development tests

The repository includes two lightweight Node.js test scripts. Run them from the repository root. The recommended location for both scripts is the `tests/` directory.

### 1. Folder detection tests

File: `tests/folder-detection-tests.js`

Checks the folder-detection helper rules, including:

- Extracting a folder ID from a Google Drive `/folders/<folder-id>` path.
- Returning no folder ID for a non-folder Drive path.
- Cleaning common Google Drive suffixes from the tab title.
- Handling a generic `Google Drive` title without treating it as a folder name.

Run:

```bash
node tests/folder-detection-tests.js
```

Expected result:

```text
PASS: Drive title cleanup and folder URL detection tests.
```

This is a small Node.js logic test. It does not open Chrome or verify live content-script injection. If the script is kept in the repository root instead of `tests/`, run `node folder-detection-tests.js`.

### 2. Rename-engine test harness

File: `tests/test-harness.js`

Loads the relevant helper logic from `popup.js` in a simulated DOM/Chrome environment. It checks:

- Filename date parsing and invalid date rejection.
- EXIF date parsing.
- Existing sequence reservation and separate image/video counters.
- Duplicate checksum detection.
- Skip explanations for PDFs, subfolders, already-named files, unavailable dates, and missing rename permission.
- The mixed-folder case: **7 total files, 6 image/video rename candidates, and 1 unsupported PDF skipped**.
- The summary metrics displayed by the popup for that 7 / 6 / 1 case.

Run:

```bash
node tests/test-harness.js
```

Expected output includes these PASS messages:

```text
PASS: date parsing, strict validation, EXIF parsing, sequence reservation, duplicate detection, and detailed skip explanations.
PASS: mixed folder summary shows 7 total files, 6 rename candidates, and 1 explained PDF skip.
```

The harness uses simulated browser APIs. It does not authenticate with Google, call the live Drive API, or rename real files. If the script is kept in the repository root instead of `tests/`, run `node test-harness.js`.

### Run both tests

```bash
node tests/folder-detection-tests.js
node tests/test-harness.js
```

Keep both test scripts in GitHub so they can be rerun after future code changes. Do not include them in the Chrome Web Store ZIP; package only the runtime files referenced by the manifest and application code.

## Permissions and API access

| Manifest entry | Purpose |
| --- | --- |
| `activeTab` | Supports access to the active tab used to identify the current Drive folder. |
| `identity` | Obtains Google OAuth access tokens through Chrome Identity API. |
| `storage` | Stores the most recent rename history for the Undo feature. |
| `https://www.googleapis.com/*` | Allows requests to Google Drive API. |
| `https://drive.google.com/*` | Allows the content script to run on Google Drive pages. |
| OAuth scope `https://www.googleapis.com/auth/drive` | Allows listing and renaming files in the authorized Drive account. |

The extension uses Drive API `files.get`, `files.list`, and `files.update` operations. It processes direct children of the selected folder; it does not recursively traverse subfolders.

## Security and privacy

- OAuth tokens are obtained through Chrome Identity API and sent as Bearer tokens to Google APIs.
- The extension does not upload file contents or use an application backend.
- The last rename run is stored locally using `chrome.storage.local` to support Undo.
- The declared Drive scope is broad (`auth/drive`), not limited by the extension to one folder. Users should review the requested access before authorizing it.
- Duplicate detection is advisory only. The extension does not delete duplicate files.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Folder name is not detected | Open a specific Drive folder (a URL containing `/folders/`) in the active tab, refresh the Drive page, then reopen the popup. |
| `bad client id` / OAuth failure | Confirm the Google Cloud Chrome Extension OAuth client's Item ID matches the ID of the extension currently being tested. The personal release notes document the local-test/production switch. |
| Preview cannot load files | Check Google sign-in, OAuth scope approval, Drive folder access, and the popup developer console. |
| A file is skipped | Read its entry under **Files not renamed**; the popup provides the detected file type and reason. |
| A rename fails | Check whether the file was moved, renamed, deleted, or lost rename permission after Preview; inspect the per-file reason and popup console. |
| Undo skips a file | The file may have moved, been deleted, had its name changed, or no longer be renameable since the original run. |

## Current limitations

- Only image and video MIME types are renamed. PDFs, audio, archives, Google Workspace documents, and other unsupported types are listed as skipped.
- Only direct children of the selected folder are processed. Subfolders are reported but not traversed.
- EXIF capture-time lookup is based on the image metadata exposed by Google Drive; video-specific capture metadata is not currently requested.
- Undo stores the most recent rename run locally in the browser profile; it is not a multi-run cloud history or cross-device feature.
- The automated test scripts cover selected logic paths only. OAuth, live Drive permissions, browser integration, and real rename/undo operations still require manual testing in Chrome with a test folder.

## License and attribution

The source identifies this software as proprietary to Openroot Systems. No standalone `LICENSE` file is included in the repository.

© 2024 Openroot Systems. [openrootsystems.in](https://openrootsystems.in/)
