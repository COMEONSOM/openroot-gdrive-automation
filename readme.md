<div align="center">

# Openroot GDrive Automation System

**A Manifest V3 Chrome extension that renames media in the Google Drive folder open in the active tab.**

Built by [Openroot Systems](https://openrootsystems.in/)

[![Chrome Extension](https://img.shields.io/badge/Chrome_Extension-Manifest_V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?logo=javascript&logoColor=black)](https://developer.mozilla.org/docs/Web/JavaScript)
[![Google Drive API](https://img.shields.io/badge/Google_Drive_API-v3-34A853?logo=googledrive&logoColor=white)](https://developers.google.com/drive/api/v3/reference/files)
[![Version](https://img.shields.io/badge/version-10.7.6-0f1f3d)](#project-structure)

</div>

## Overview

Openroot GDrive Automation System is a locally loadable Chrome extension for standardizing image and video filenames in one Google Drive folder at a time. Opening its toolbar popup authenticates the user, reads the folder ID from the active `drive.google.com` URL, lists the folder's direct children through Google Drive API v3, and renames eligible media files.

It is intended for folders whose media needs a predictable, date-based name. The popup is status-only: opening it starts processing immediately; there is no separate Run button or file-selection screen.

## Key features

- Processes direct, non-trashed children of the Google Drive folder visible in the active tab.
- Includes MIME types beginning with `image/` and `video/`; other files are not queued for renaming.
- Fetches all Drive list pages using `nextPageToken` with a page size of 1,000.
- Resolves each candidate's date in this order: a recognized date in its filename, `imageMediaMetadata.time`, then Drive `createdTime`.
- Sorts candidates by the resolved date before assigning names.
- Preserves the source filename extension when one is present.
- Skips filenames that already exactly match `IMG_########_###.<alphanumeric-extension>` or `VID_########_###.<alphanumeric-extension>`.
- PATCHes files one at a time and reports aggregate renamed, failed, and skipped counts in the popup.

## Naming convention

```text
IMG_01072022_001.jpg
VID_02072022_001.mp4
```

| Segment | Meaning |
| --- | --- |
| `IMG` / `VID` | `IMG` for an `image/` MIME type; `VID` for a `video/` MIME type. |
| `DDMMYYYY` | The resolved date, formatted by the browser in its local time zone. |
| `001` | A three-digit counter, incremented separately for each prefix-and-date combination during that popup run. |
| `.jpg` / `.mp4` | The original extension, including its original case. No extension is added when the source name has none. |

### Date recognition

The filename parser recognizes these numeric forms anywhere in the filename:

```text
20220701, 2022-07-01, 2022_07_01
01-07-2022, 01_07_2022
```

The first matching pattern is used. If no usable filename date is found, the extension attempts image metadata and then falls back to Drive's creation timestamp.

## System architecture

```mermaid
flowchart TD
    U[User opens extension popup] --> P[popup.html + popup.js]
    P --> I[chrome.identity.getAuthToken]
    I --> O[Google OAuth token]
    P --> T[Read active tab URL]
    T --> F{Contains folders/ ?}
    F -- No --> S[Show folder error]
    F -- Yes --> L[Drive API: files.list]
    O --> L
    L --> R[Filter media and already-named files]
    R --> D[Resolve dates, sort, build queue]
    D --> U2[Drive API: files.update PATCH per file]
    O --> U2
    U2 --> S2[Show final status and close popup]
    C[content.js] -. injected on drive.google.com .-> G[Replies to START_RENAME messages]
```

`content.js` is registered for Google Drive pages, but the current popup does not send `START_RENAME`; the content script therefore does not participate in the rename workflow. There is no service worker or background script declared.

## Project structure

```text
.
├── .env.example                         # Example variable only; not read by extension code
├── .gitignore                           # Ignores local configuration, logs, and common tooling files
├── content.js                            # Minimal Drive-page message listener
├── icon.png                              # Extension icon at all manifest-declared sizes
├── manifest.json                         # MV3 metadata, permissions, OAuth config, popup, content script
├── popup.html                            # Inline-styled popup shell and status elements
├── popup.js                              # Authentication, Drive requests, naming, and status logic
└── readme.md                             # This documentation (case-insensitive filesystems show README.md)
```

The working directory also contains an untracked ZIP archive at the time of this review; it is a packaging artifact rather than a runtime dependency.

## Technology stack

| Area | Implementation |
| --- | --- |
| Extension platform | Chrome Extensions Manifest V3 |
| Language | Vanilla JavaScript |
| UI | HTML with inline CSS; no framework or build system |
| Authentication | Chrome Identity API, `chrome.identity.getAuthToken()` |
| Google integration | Google Drive API v3 REST calls made with `fetch()` |
| Declared extension version | `10.7.6` |

## How it works

1. Navigate to a URL containing `drive.google.com/.../folders/<folder-id>` and open the extension popup.
2. The popup calls Chrome Identity with `interactive: true`, allowing Chrome to obtain or reuse an OAuth token.
3. It parses `<folder-id>` from the URL. If the active tab does not contain `folders/`, it displays **Open a Drive folder first**.
4. It requests Drive file pages using the query `'<folder-id>' in parents and trashed = false` and requests `id`, `name`, `mimeType`, `createdTime`, and `imageMediaMetadata`.
5. It excludes non-image/non-video items and names matching its already-renamed regular expression.
6. It resolves and sorts candidate dates, creates names, then sequentially PATCHes `{ "name": "..." }` to each file endpoint.
7. Individual update failures are counted and skipped; a final aggregate result is displayed. On success, the popup is scheduled to close after 2.5 seconds.

## Installation and development setup

### Prerequisites

- Google Chrome or another Chromium browser with Chrome Extensions support.
- Access to a Google account and Drive folder that the OAuth-authorized account may edit.
- A Google OAuth client configuration that accepts this extension's identity and grants the Drive scope declared in the manifest.

### Load locally

1. Download or clone this repository.
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Select **Load unpacked** and choose this repository's root directory.
5. Pin the extension if desired, open a Google Drive folder, and open the extension popup.

### OAuth configuration

The OAuth client ID and Drive scope are declared directly in `manifest.json`; `.env.example` is not consumed by the extension. The extension requests the full `https://www.googleapis.com/auth/drive` scope through Chrome Identity.

For a locally loaded copy to authenticate, the OAuth client configuration must be set up for the extension's Chrome extension ID and allowed users. The required extension ID can differ between unpacked and published builds. The repository does not include Google Cloud project setup instructions, consent-screen configuration, or a runtime settings screen. Do not put a client secret in this repository or extension.

## Permissions and API access

| Manifest entry | Why it is declared |
| --- | --- |
| `activeTab` | Enables access associated with the active tab; the popup uses `chrome.tabs.query()` to read its URL. |
| `identity` | Supports Chrome's OAuth token acquisition. |
| `https://www.googleapis.com/*` | Allows `fetch()` calls to the Google APIs domain. |
| `https://drive.google.com/*` | Allows the Drive content script to be injected on matching pages. |
| OAuth scope: `https://www.googleapis.com/auth/drive` | Requests broad Google Drive read/write access, which is used for listing and renaming. |

The code calls `GET /drive/v3/files` to list and `PATCH /drive/v3/files/{fileId}` to change names. It does not use a Google SDK, batch endpoint, or an app-specific backend.

## Security and privacy

- OAuth tokens are obtained from Chrome's Identity API and are sent as Bearer tokens only to `https://www.googleapis.com` by the code shown here.
- No application backend, analytics service, local persistence, or external data store is implemented in this repository.
- The extension reads file metadata necessary for processing and changes Drive filenames. It does not upload file contents.
- The Drive scope is broad (`auth/drive`), not folder-limited by the extension. Users should grant access only after reviewing that scope and should use an account authorized for the intended folder.
- The extension logs processing information, including the rename queue and successful names, to the extension popup's developer console. Treat console access as part of the local privacy boundary.

## Error handling and troubleshooting

| Symptom | Observed behavior / action |
| --- | --- |
| **Auth failed — ...** | Chrome Identity returned an error. Check the OAuth client, consent configuration, signed-in Chrome profile, and extension ID registration. |
| **Open a Drive folder first** | Open a Drive URL containing `folders/` in the active tab, then reopen the popup. |
| **No files found** | The Drive list response contained no non-trashed direct children. Check the folder and account access. |
| **All files already renamed** | No eligible candidate remained after the media/pattern filter. |
| **Error — check console** | An unexpected error was caught. Inspect the popup's developer console for the logged error. |
| Final status reports failures | A non-OK PATCH response increments the failed count; use Drive and console information to identify the affected files. |

The implementation does not retry failed requests, present per-file errors in the UI, or revoke/refresh tokens itself.

## Current limitations

- The extension only derives a folder ID from one URL shape; it does not browse for folders or accept a pasted ID.
- It processes direct children only. It does not traverse subfolders.
- Only image and video MIME types are candidates. The metadata fallback is `imageMediaMetadata.time`; no video-specific capture-time field is requested.
- It assigns counters from the current candidate set and does not inspect previously renamed files to continue an existing date's sequence. Drive permits duplicate names, so a later run can produce names already used in the folder.
- The already-renamed detector requires an extension consisting of letters and/or digits. Files with no extension or other extension characters may not be recognized as processed on a later run.
- `renameHistory` is populated in memory but no undo command, UI, or reversal API call is implemented. Closing the popup loses that history.
- Renaming begins as soon as the popup opens and cannot be previewed, confirmed, or cancelled through the provided UI.
- There are no automated tests, lint configuration, build scripts, or release configuration in the repository.

## Possible future improvements

- Add a preview/confirmation view, progress details, and cancellation.
- Implement durable, explicit undo with conflict handling.
- Continue sequences by scanning existing normalized filenames and detect collisions before PATCHing.
- Add better date validation, explicit time-zone handling, and video metadata support.
- Support folder picking, URL variants, recursive operation, and scoped configuration.
- Add tests for date parsing, queue generation, pagination, and Drive error responses.

## License and attribution

Source headers identify the software as proprietary and copyrighted by Openroot Systems. No standalone `LICENSE` file is present in the repository, so no additional license terms are asserted here.

© 2024 Openroot Systems. [openrootsystems.in](https://openrootsystems.in/)
