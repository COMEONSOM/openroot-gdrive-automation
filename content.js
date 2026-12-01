/**
 * @product     Auto File Renamer
 * @company     Openroot Systems
 * @copyright   © 2024 Openroot Systems. All rights reserved.
 * @license     Proprietary — Unauthorized copying, cloning, or redistribution
 *              of this software is strictly prohibited.
 */

(function () {
  "use strict";

  if (window.__openroot_renamer_loaded) return;
  window.__openroot_renamer_loaded = true;

  function getFolderIdFromUrl() {
    const match = window.location.pathname.match(/\/folders\/([^/]+)/);
    if (!match) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }

  function getFolderNameFromPage() {
    const title = String(document.title || "")
      .trim()
      .replace(/\s*(?:-|–|—|\|)\s*Google Drive(?:\s*(?:-|–|—|\|)\s*Google Chrome)?\s*$/i, "")
      .trim();

    if (title && !/^Google Drive$/i.test(title)) return title;

    const currentCrumb = document.querySelector('[aria-current="page"]');
    const crumbText = currentCrumb?.textContent?.trim();
    if (crumbText) return crumbText;

    return "Google Drive folder";
  }

  chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
    if (request?.action === "OPENROOT_GET_FOLDER_CONTEXT") {
      const folderId = getFolderIdFromUrl();
      sendResponse({
        ok: Boolean(folderId),
        source: "openroot-content-script",
        href: window.location.href,
        folderId,
        folderName: folderId ? getFolderNameFromPage() : null
      });
      return false;
    }

    if (request?.action === "OPENROOT_PING" || request?.action === "START_RENAME") {
      sendResponse({
        ok: true,
        source: "openroot-content-script",
        href: window.location.href
      });
    }
  });
})();
