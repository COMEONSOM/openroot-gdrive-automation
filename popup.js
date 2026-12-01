console.log("Openroot GDrive Automation System ready");

(() => {
  "use strict";

  const API_ROOT = "https://www.googleapis.com/drive/v3";
  const HISTORY_KEY = "openrootRenameLastRun";
  const PAGE_SIZE = 1000;
  const MAX_API_RETRIES = 4;
  const REQUEST_TIMEOUT_MS = 45000;
  const HISTORY_MAX_BYTES = 7 * 1024 * 1024;

  const el = {
    folderName: document.getElementById("folderName"),
    folderHint: document.getElementById("folderHint"),
    previewButton: document.getElementById("previewButton"),
    renameButton: document.getElementById("renameButton"),
    undoButton: document.getElementById("undoButton"),
    spinner: document.getElementById("spinner"),
    status: document.getElementById("status"),
    progressWrap: document.getElementById("progressWrap"),
    progressFill: document.getElementById("progressFill"),
    progressLabel: document.getElementById("progressLabel"),
    summary: document.getElementById("summary"),
    metricTotal: document.getElementById("metricTotal"),
    metricRename: document.getElementById("metricRename"),
    metricSkipped: document.getElementById("metricSkipped"),
    metricIssues: document.getElementById("metricIssues"),
    planCount: document.getElementById("planCount"),
    duplicateNotice: document.getElementById("duplicateNotice"),
    planList: document.getElementById("planList"),
    skipDetailsSection: document.getElementById("skipDetailsSection"),
    skipDetailsCount: document.getElementById("skipDetailsCount"),
    skipDetails: document.getElementById("skipDetails")
  };

  const state = {
    busy: false,
    token: null,
    preview: null,
    activeFolder: null
  };

  function setStatus(message, type = "") {
    el.status.textContent = message;
    el.status.className = type;
  }

  function setBusy(busy, message = "") {
    state.busy = busy;
    el.spinner.classList.toggle("active", busy);
    el.previewButton.disabled = busy;
    el.renameButton.disabled = busy || !state.preview || state.preview.items.length === 0;
    el.undoButton.disabled = busy || el.undoButton.dataset.available !== "true";
    if (message) setStatus(message);
  }

  function setProgress(current, total, label = "") {
    el.progressWrap.classList.add("visible");
    const percentage = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
    el.progressFill.style.width = `${percentage}%`;
    el.progressLabel.textContent = label || `${current} of ${total}`;
  }

  function clearProgress() {
    el.progressWrap.classList.remove("visible");
    el.progressFill.style.width = "0%";
    el.progressLabel.textContent = "";
  }

  function chromeCallbackCall(target, method, ...args) {
    return new Promise((resolve, reject) => {
      try {
        target[method](...args, (result) => {
          const error = chrome.runtime.lastError;
          if (error) reject(new Error(error.message));
          else resolve(result);
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  function getAuthToken(interactive) {
    return new Promise((resolve, reject) => {
      chrome.identity.getAuthToken({ interactive }, (token) => {
        const error = chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }
        if (!token) {
          reject(new Error("Google did not return an access token. Please try Preview again."));
          return;
        }
        resolve(token);
      });
    });
  }

  async function removeCachedToken(token) {
    if (!token) return;
    try {
      await chromeCallbackCall(chrome.identity, "removeCachedAuthToken", { token });
    } catch (error) {
      console.warn("Could not remove the cached Google token:", error.message);
    }
  }

  async function getStorageValue(key) {
    const result = await chromeCallbackCall(chrome.storage.local, "get", key);
    return result ? result[key] : undefined;
  }

  async function setStorageValue(key, value) {
    await chromeCallbackCall(chrome.storage.local, "set", { [key]: value });
  }

  async function removeStorageValue(key) {
    await chromeCallbackCall(chrome.storage.local, "remove", key);
  }

  function parseApiError(text, status) {
    try {
      const parsed = JSON.parse(text);
      return parsed?.error?.message || parsed?.message || `Google Drive API error (${status}).`;
    } catch {
      return text || `Google Drive API error (${status}).`;
    }
  }

  function getRetryDelay(response, attempt) {
    const retryAfter = response.headers.get("Retry-After");
    if (retryAfter) {
      const seconds = Number(retryAfter);
      if (Number.isFinite(seconds)) return Math.min(30000, Math.max(500, seconds * 1000));
      const dateDelay = Date.parse(retryAfter) - Date.now();
      if (Number.isFinite(dateDelay) && dateDelay > 0) return Math.min(30000, dateDelay);
    }
    return Math.min(12000, 700 * (2 ** attempt)) + Math.floor(Math.random() * 250);
  }

  async function driveRequest(url, options = {}) {
    let attempt = 0;
    let refreshedAuth = false;

    while (true) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      let response;

      try {
        response = await fetch(url, {
          ...options,
          signal: controller.signal,
          headers: {
            ...(options.headers || {}),
            Authorization: `Bearer ${state.token}`
          }
        });
      } catch (error) {
        clearTimeout(timeout);
        if (error.name === "AbortError") {
          throw new Error("Google Drive request timed out. Check your connection and try again.");
        }
        if (attempt < MAX_API_RETRIES) {
          await new Promise((resolve) => setTimeout(resolve, getRetryDelay({ headers: new Headers() }, attempt)));
          attempt += 1;
          continue;
        }
        throw new Error(`Network error: ${error.message}`);
      }
      clearTimeout(timeout);

      if (response.status === 401 && !refreshedAuth) {
        await removeCachedToken(state.token);
        refreshedAuth = true;
        try {
          state.token = await getAuthToken(false);
          continue;
        } catch {
          throw new Error("Google authentication expired. Close and reopen the extension, then try again.");
        }
      }

      if ([429, 500, 502, 503, 504].includes(response.status) && attempt < MAX_API_RETRIES) {
        const delay = getRetryDelay(response, attempt);
        attempt += 1;
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }

      if (!response.ok) {
        const text = await response.text();
        throw new Error(`Drive API ${response.status}: ${parseApiError(text, response.status)}`);
      }

      if (response.status === 204) return null;
      const text = await response.text();
      return text ? JSON.parse(text) : null;
    }
  }

  async function sendTabMessage(tabId, message) {
    return new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve(response);
      });
    });
  }

  function cleanDriveDocumentTitle(title) {
    const cleaned = String(title || "")
      .trim()
      .replace(/\s*(?:-|–|—|\|)\s*Google Drive(?:\s*(?:-|–|—|\|)\s*Google Chrome)?\s*$/i, "")
      .trim();
    return cleaned && !/^Google Drive$/i.test(cleaned) ? cleaned : "";
  }

  async function getCurrentFolderContext() {
    const tabs = await chromeCallbackCall(chrome.tabs, "query", { active: true, currentWindow: true });
    const tab = tabs?.[0];
    if (!tab?.url) return { kind: "unavailable", message: "Could not identify the active browser tab." };

    let url;
    try {
      url = new URL(tab.url);
    } catch {
      return { kind: "unavailable", message: "The active tab does not have a valid URL." };
    }

    if (url.hostname !== "drive.google.com") {
      return { kind: "not-drive", tabId: tab.id, title: tab.title || "" };
    }

    const match = url.pathname.match(/\/folders\/([^/]+)/);
    if (!match) {
      return { kind: "drive-home", tabId: tab.id, url: tab.url, title: tab.title || "" };
    }

    let folderId;
    try {
      folderId = decodeURIComponent(match[1]);
    } catch {
      folderId = match[1];
    }

    // The content script can provide the current Drive page title. This is a
    // best-effort lookup only: folder detection still works from the tab URL
    // when the content script has not injected yet or the Drive page is stale.
    let pageContext = null;
    try {
      pageContext = await sendTabMessage(tab.id, { action: "OPENROOT_GET_FOLDER_CONTEXT" });
    } catch (error) {
      console.debug("Drive page context is unavailable; using the browser tab title.", error.message);
    }

    const contentFolderName = String(pageContext?.folderName || "").trim();
    const tabFolderName = cleanDriveDocumentTitle(tab.title);
    const folderName = String(
      (contentFolderName && contentFolderName !== "Google Drive folder" ? contentFolderName : "") ||
      tabFolderName ||
      contentFolderName ||
      "Google Drive folder"
    ).trim();
    return {
      kind: "folder",
      tabId: tab.id,
      folderId,
      folderName,
      url: tab.url
    };
  }

  async function getActiveTab() {
    const context = await getCurrentFolderContext();
    if (context.kind === "unavailable") throw new Error(context.message);
    if (context.kind === "not-drive") throw new Error("Open a Google Drive folder first.");
    if (context.kind === "drive-home") throw new Error("Google Drive is open, but no specific folder is selected. Open a folder first.");
    if (context.kind !== "folder" || !context.folderId) throw new Error("Could not detect the current Google Drive folder.");
    return context;
  }

  async function refreshFolderContext() {
    if (state.busy) return;

    el.folderName.textContent = "Detecting current folder…";
    el.folderHint.textContent = "Checking the active browser tab. No files will be changed.";

    try {
      const context = await getCurrentFolderContext();
      state.activeFolder = context.kind === "folder" ? context : null;

      if (context.kind === "folder") {
        el.folderName.textContent = context.folderName;
        el.folderHint.textContent = "Google Drive folder detected. Preview to inspect the files before renaming.";
        setStatus("Drive folder detected. Preview first; no files have been changed.", "success");
        return;
      }

      if (context.kind === "drive-home") {
        el.folderName.textContent = "Google Drive is open";
        el.folderHint.textContent = "Open a specific folder to use the renaming tools.";
        setStatus("Open a Google Drive folder to begin.", "warning");
        return;
      }

      if (context.kind === "not-drive") {
        el.folderName.textContent = "No folder selected";
        el.folderHint.textContent = "Open a Google Drive folder in the active tab, then return to this extension.";
        setStatus("Ready. Open a Google Drive folder to begin.");
        return;
      }

      el.folderName.textContent = "Unable to detect active tab";
      el.folderHint.textContent = context.message || "Open a Google Drive folder and try again.";
      setStatus(context.message || "Could not detect the active browser tab.", "warning");
    } catch (error) {
      state.activeFolder = null;
      el.folderName.textContent = "Unable to detect folder";
      el.folderHint.textContent = "Open a Google Drive folder in the active tab and reopen the extension.";
      setStatus(error.message, "warning");
    }
  }

  async function getFolderInfo(folderId) {
    const url = new URL(`${API_ROOT}/files/${encodeURIComponent(folderId)}`);
    url.searchParams.set("fields", "id,name,mimeType,trashed,capabilities(canListChildren)");
    url.searchParams.set("supportsAllDrives", "true");
    const folder = await driveRequest(url.toString());
    if (folder.trashed) throw new Error("This Google Drive folder is in the trash.");
    if (folder.mimeType !== "application/vnd.google-apps.folder") {
      throw new Error("The active Drive URL does not point to a folder.");
    }
    if (folder.capabilities?.canListChildren === false) {
      throw new Error("You do not have permission to list files in this folder.");
    }
    return folder;
  }

  async function listAllFiles(folderId) {
    const files = [];
    let pageToken = null;
    const escapedFolderId = folderId.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

    do {
      const url = new URL(`${API_ROOT}/files`);
      url.searchParams.set("q", `'${escapedFolderId}' in parents and trashed = false`);
      url.searchParams.set("fields", "nextPageToken,files(id,name,mimeType,createdTime,imageMediaMetadata(time),capabilities(canRename),parents,md5Checksum)");
      url.searchParams.set("pageSize", String(PAGE_SIZE));
      url.searchParams.set("supportsAllDrives", "true");
      url.searchParams.set("includeItemsFromAllDrives", "true");
      if (pageToken) url.searchParams.set("pageToken", pageToken);

      const page = await driveRequest(url.toString());
      files.push(...(page.files || []));
      pageToken = page.nextPageToken || null;
    } while (pageToken);

    return files;
  }

  function isValidDateParts(year, month, day) {
    if (!Number.isInteger(year) || year < 1900 || year > 2099) return false;
    if (!Number.isInteger(month) || month < 1 || month > 12) return false;
    if (!Number.isInteger(day) || day < 1 || day > 31) return false;
    const lastDay = new Date(year, month, 0).getDate();
    return day <= lastDay;
  }

  function makeLocalDate(year, month, day, hour = 0, minute = 0, second = 0) {
    if (!isValidDateParts(year, month, day)) return null;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
    return new Date(year, month - 1, day, hour, minute, second);
  }

  function extractDateFromFilename(filename) {
    const patterns = [
      { regex: /(?:^|[^0-9])(\d{4})[-_. ](\d{1,2})[-_. ](\d{1,2})(?=$|[^0-9])/g, order: "ymd" },
      { regex: /(?:^|[^0-9])(\d{4})(\d{2})(\d{2})(?=$|[^0-9])/g, order: "ymd" },
      { regex: /(?:^|[^0-9])(\d{1,2})[-_. ](\d{1,2})[-_. ](\d{4})(?=$|[^0-9])/g, order: "dmy" },
      { regex: /(?:^|[^0-9])(\d{2})(\d{2})(\d{4})(?=$|[^0-9])/g, order: "dmy" }
    ];

    for (const pattern of patterns) {
      pattern.regex.lastIndex = 0;
      let match;
      while ((match = pattern.regex.exec(filename)) !== null) {
        const values = match.slice(1).map((value) => Number.parseInt(value, 10));
        const [year, month, day] = pattern.order === "ymd"
          ? values
          : [values[2], values[1], values[0]];
        const date = makeLocalDate(year, month, day);
        if (date) return date;
      }
    }
    return null;
  }

  function parseExifDate(value) {
    if (!value || typeof value !== "string") return null;

    // Google Drive imageMediaMetadata.time commonly uses EXIF format:
    // YYYY:MM:DD HH:mm:ss.
    const exifMatch = value.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
    if (exifMatch) {
      const [, year, month, day, hour, minute, second] = exifMatch.map((part, index) => index === 0 ? part : Number(part));
      return makeLocalDate(year, month, day, hour, minute, second);
    }

    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function resolveBestDate(file) {
    const filenameDate = extractDateFromFilename(file.name || "");
    if (filenameDate) return { date: filenameDate, source: "Filename" };

    const exifDate = parseExifDate(file.imageMediaMetadata?.time);
    if (exifDate) return { date: exifDate, source: "Photo EXIF" };

    const createdDate = file.createdTime ? new Date(file.createdTime) : null;
    if (createdDate && !Number.isNaN(createdDate.getTime())) {
      return { date: createdDate, source: "Drive creation date" };
    }

    return { date: null, source: "Unavailable" };
  }

  function formatDate(date) {
    return `${String(date.getDate()).padStart(2, "0")}${String(date.getMonth() + 1).padStart(2, "0")}${date.getFullYear()}`;
  }

  function getExtension(filename) {
    const dot = filename.lastIndexOf(".");
    return dot > 0 ? filename.slice(dot) : "";
  }

  function classifyMedia(file) {
    const mimeType = String(file.mimeType || "").toLowerCase();
    if (mimeType.startsWith("image/")) return "IMG";
    if (mimeType.startsWith("video/")) return "VID";
    return null;
  }

  function getFileTypeLabel(file) {
    const mimeType = String(file.mimeType || "").toLowerCase();
    const name = String(file.name || "");
    const extension = getExtension(name).toLowerCase();

    if (mimeType === "application/vnd.google-apps.folder") return "Google Drive folder";
    if (mimeType === "application/pdf" || extension === ".pdf") return "PDF document";
    if (mimeType === "application/zip" || [".zip", ".rar", ".7z"].includes(extension)) return "Archive file";
    if (mimeType.startsWith("audio/") || [".mp3", ".wav", ".aac", ".m4a", ".flac", ".ogg"].includes(extension)) return "Audio file";
    if (mimeType === "application/vnd.google-apps.document") return "Google Docs document";
    if (mimeType === "application/vnd.google-apps.spreadsheet") return "Google Sheets spreadsheet";
    if (mimeType === "application/vnd.google-apps.presentation") return "Google Slides presentation";
    if (mimeType.startsWith("image/")) return "Image file";
    if (mimeType.startsWith("video/")) return "Video file";
    if (extension) return `${extension.slice(1).toUpperCase()} file`;
    return mimeType || "Unknown file type";
  }

  function getUnsupportedReason(file) {
    const mimeType = String(file.mimeType || "").toLowerCase();
    if (mimeType === "application/vnd.google-apps.folder") {
      return "This is a subfolder. The current version processes files directly inside the opened folder; open this subfolder separately to process its contents.";
    }
    if (mimeType === "application/pdf" || getExtension(file.name || "").toLowerCase() === ".pdf") {
      return "PDF files are not supported. This renamer currently processes image and video files only; this file was left unchanged.";
    }
    if (mimeType.startsWith("audio/")) {
      return "Audio files are not supported. This renamer currently processes image and video files only; this file was left unchanged.";
    }
    if (mimeType.startsWith("application/vnd.google-apps.")) {
      return "Google Workspace native files are not supported by the current image/video renaming workflow; this file was left unchanged.";
    }
    return "Unsupported file type. This renamer currently processes image and video files only; this file was left unchanged.";
  }

  function createSkippedItem(file, reason, category = "Skipped") {
    return {
      id: file.id,
      name: String(file.name || "Untitled file"),
      fileType: getFileTypeLabel(file),
      mimeType: String(file.mimeType || "Unknown MIME type"),
      reason,
      category
    };
  }

  function parseExistingRenamedName(filename) {
    const match = String(filename || "").match(/^(IMG|VID)_(\d{8})_(\d{3,})(?:\.[a-z0-9]+)?$/i);
    if (!match) return null;
    const sequence = Number.parseInt(match[3], 10);
    if (!Number.isSafeInteger(sequence)) return null;
    const dateString = match[2];
    const day = Number.parseInt(dateString.slice(0, 2), 10);
    const month = Number.parseInt(dateString.slice(2, 4), 10);
    const year = Number.parseInt(dateString.slice(4, 8), 10);
    if (!isValidDateParts(year, month, day)) return null;
    return {
      prefix: match[1].toUpperCase(),
      date: dateString,
      sequence
    };
  }

  function buildRenamePlan(files) {
    const existingNames = new Set(files.map((file) => String(file.name || "").toLowerCase()));
    const maxSequence = new Map();
    const candidates = [];
    const skippedItems = [];
    const stats = {
      totalFiles: files.length,
      mediaFiles: 0,
      alreadyRenamed: 0,
      unsupported: 0,
      noDate: 0,
      noPermission: 0,
      collisionsAvoided: 0,
      duplicateGroups: 0,
      duplicateFiles: 0
    };

    // Reserve sequence numbers already present in the folder. Only image/video
    // files following the product's naming convention count as processed media.
    for (const file of files) {
      if (!classifyMedia(file)) continue;
      const parsed = parseExistingRenamedName(file.name);
      if (!parsed) continue;
      const key = `${parsed.prefix}_${parsed.date}`;
      maxSequence.set(key, Math.max(maxSequence.get(key) || 0, parsed.sequence));
      stats.alreadyRenamed += 1;
      skippedItems.push(createSkippedItem(
        file,
        "This file already follows the Openroot IMG/VID naming convention, so it was left unchanged to prevent a second rename.",
        "Already named"
      ));
    }

    // Drive exposes MD5 checksums for many uploaded binary files. Use them
    // only to warn about possible exact duplicates; never delete or skip them.
    const checksumCounts = new Map();
    for (const file of files) {
      if (!file.md5Checksum) continue;
      const checksum = String(file.md5Checksum).toLowerCase();
      checksumCounts.set(checksum, (checksumCounts.get(checksum) || 0) + 1);
    }
    for (const count of checksumCounts.values()) {
      if (count > 1) {
        stats.duplicateGroups += 1;
        stats.duplicateFiles += count;
      }
    }

    for (const file of files) {
      const prefix = classifyMedia(file);
      if (!prefix) {
        stats.unsupported += 1;
        skippedItems.push(createSkippedItem(file, getUnsupportedReason(file), "Unsupported type"));
        continue;
      }
      stats.mediaFiles += 1;

      if (parseExistingRenamedName(file.name)) continue;
      if (file.capabilities?.canRename === false) {
        stats.noPermission += 1;
        skippedItems.push(createSkippedItem(
          file,
          "Google Drive reports that your account cannot rename this file. Check the file or shared-drive permissions.",
          "No permission"
        ));
        continue;
      }

      const resolved = resolveBestDate(file);
      if (!resolved.date) {
        stats.noDate += 1;
        skippedItems.push(createSkippedItem(
          file,
          "No reliable date was found in the filename, available photo EXIF metadata, or Google Drive creation date. The file was left unchanged rather than assigning an uncertain date.",
          "Date unavailable"
        ));
        continue;
      }

      candidates.push({
        id: file.id,
        oldName: file.name,
        prefix,
        date: resolved.date,
        dateSource: resolved.source,
        extension: getExtension(file.name),
        parents: file.parents || []
      });
    }

    candidates.sort((a, b) => {
      const difference = a.date.getTime() - b.date.getTime();
      if (difference !== 0) return difference;
      return a.oldName.localeCompare(b.oldName, undefined, { numeric: true, sensitivity: "base" });
    });

    const items = [];
    for (const candidate of candidates) {
      const dateString = formatDate(candidate.date);
      const counterKey = `${candidate.prefix}_${dateString}`;
      let sequence = (maxSequence.get(counterKey) || 0) + 1;
      let newName;

      do {
        const sequenceText = String(sequence).padStart(3, "0");
        newName = `${candidate.prefix}_${dateString}_${sequenceText}${candidate.extension}`;
        if (existingNames.has(newName.toLowerCase())) {
          stats.collisionsAvoided += 1;
          sequence += 1;
        } else {
          break;
        }
      } while (sequence < Number.MAX_SAFE_INTEGER);

      maxSequence.set(counterKey, sequence);
      existingNames.add(newName.toLowerCase());
      items.push({
        id: candidate.id,
        oldName: candidate.oldName,
        newName,
        folderParentIds: candidate.parents,
        dateSource: candidate.dateSource,
        date: dateString
      });
    }

    return { items, skippedItems, stats };
  }

  function renderFileOutcomes(outcomes) {
    if (!el.skipDetailsSection || !el.skipDetailsCount || !el.skipDetails) return;

    el.skipDetails.replaceChildren();
    el.skipDetailsSection.hidden = outcomes.length === 0;
    el.skipDetailsCount.textContent = outcomes.length
      ? `${outcomes.length} file${outcomes.length === 1 ? "" : "s"}`
      : "";

    for (const outcome of outcomes) {
      const row = document.createElement("article");
      row.className = "skip-item";

      const heading = document.createElement("div");
      heading.className = "skip-item-heading";

      const filename = document.createElement("div");
      filename.className = "skip-file-name";
      filename.textContent = outcome.name || "Untitled file";

      const badge = document.createElement("span");
      badge.className = `skip-badge ${outcome.category === "Failed" ? "is-failed" : "is-skipped"}`;
      badge.textContent = outcome.category || "Skipped";

      const type = document.createElement("div");
      type.className = "skip-file-type";
      type.textContent = outcome.fileType || "File";

      const reason = document.createElement("p");
      reason.className = "skip-file-reason";
      reason.textContent = outcome.reason || "The file was not renamed. No further reason was returned.";

      heading.append(filename, badge);
      row.append(heading, type, reason);
      el.skipDetails.appendChild(row);
    }
  }

  function renderPlan(plan) {
    el.summary.hidden = false;
    el.metricTotal.textContent = String(plan.stats.totalFiles);
    el.metricRename.textContent = String(plan.items.length);
    el.metricSkipped.textContent = String(plan.skippedItems.length);
    el.metricIssues.textContent = String(plan.stats.noDate + plan.stats.noPermission);
    renderFileOutcomes(plan.skippedItems);
    if (plan.stats.duplicateGroups > 0) {
      el.duplicateNotice.hidden = false;
      el.duplicateNotice.textContent = `Possible exact duplicates detected: ${plan.stats.duplicateFiles} files in ${plan.stats.duplicateGroups} checksum group(s). They will not be deleted; review them in Google Drive.`;
    } else {
      el.duplicateNotice.hidden = true;
      el.duplicateNotice.textContent = "";
    }
    el.planCount.textContent = `${plan.items.length} proposed change${plan.items.length === 1 ? "" : "s"}`;
    el.planList.replaceChildren();

    if (plan.items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-plan";
      empty.textContent = "No files need renaming. Check the summary for skipped files.";
      el.planList.appendChild(empty);
      return;
    }

    const displayItems = plan.items.slice(0, 60);
    for (const item of displayItems) {
      const row = document.createElement("div");
      row.className = "plan-item";

      const oldName = document.createElement("div");
      oldName.className = "plan-old";
      oldName.textContent = item.oldName;

      const newName = document.createElement("div");
      newName.className = "plan-new";
      newName.textContent = `→ ${item.newName}`;

      const meta = document.createElement("div");
      meta.className = "plan-meta";
      meta.textContent = `Date source: ${item.dateSource}`;

      row.append(oldName, newName, meta);
      el.planList.appendChild(row);
    }

    if (plan.items.length > displayItems.length) {
      const more = document.createElement("div");
      more.className = "empty-plan";
      more.textContent = `And ${plan.items.length - displayItems.length} more files. All are included in the rename plan.`;
      el.planList.appendChild(more);
    }
  }

  async function refreshUndoButton() {
    try {
      const history = await getStorageValue(HISTORY_KEY);
      const count = history?.changes?.length || 0;
      el.undoButton.dataset.available = count > 0 ? "true" : "false";
      el.undoButton.textContent = count > 0 ? `Undo last run (${count} file${count === 1 ? "" : "s"})` : "Undo last run";
      el.undoButton.disabled = state.busy || count === 0;
    } catch (error) {
      console.warn("Could not read undo history:", error.message);
      el.undoButton.dataset.available = "false";
      el.undoButton.disabled = true;
    }
  }

  async function saveUndoHistory(history) {
    const serialized = JSON.stringify(history);
    const sizeBytes = new Blob([serialized]).size;
    if (sizeBytes > HISTORY_MAX_BYTES) {
      throw new Error("Undo history is too large to save safely. The rename was completed, but persistent Undo could not be stored.");
    }
    await setStorageValue(HISTORY_KEY, history);
    await refreshUndoButton();
  }

  async function runPreview() {
    if (state.busy) return;
    setBusy(true, "Connecting to Google Drive...");
    clearProgress();
    state.preview = null;
    el.renameButton.disabled = true;
    el.summary.hidden = true;
    el.duplicateNotice.hidden = true;
    el.duplicateNotice.textContent = "";
    renderFileOutcomes([]);
    el.folderHint.textContent = "Checking the active folder and preparing a preview. No files will be changed.";
    el.planCount.textContent = "Loading preview...";
    el.planList.innerHTML = '<div class="empty-plan">Reading folder contents...</div>';

    try {
      const active = await getActiveTab();
      state.activeFolder = active;
      el.folderName.textContent = active.folderName || "Google Drive folder";
      state.token = await getAuthToken(true);
      const folder = await getFolderInfo(active.folderId);
      el.folderName.textContent = folder.name || "Google Drive folder";
      el.folderHint.textContent = "Reading direct files in this folder. Nothing has been changed.";
      setStatus("Reading folder files...");

      const files = await listAllFiles(active.folderId);
      const plan = buildRenamePlan(files);
      state.preview = {
        folderId: active.folderId,
        folderName: folder.name || "Google Drive folder",
        tabId: active.tabId,
        items: plan.items,
        skippedItems: plan.skippedItems,
        stats: plan.stats,
        createdAt: Date.now()
      };
      renderPlan(state.preview);
      el.renameButton.disabled = state.preview.items.length === 0;

      const notes = [];
      if (plan.skippedItems.length) notes.push(`${plan.skippedItems.length} file(s) were not selected for renaming; see “Files not renamed” for individual reasons`);
      if (plan.stats.collisionsAvoided) notes.push(`${plan.stats.collisionsAvoided} existing name collision(s) were avoided`);
      if (plan.stats.duplicateGroups) notes.push(`${plan.stats.duplicateFiles} possible duplicate file(s) found`);
      const message = plan.items.length
        ? `Preview ready: ${plan.items.length} file(s) can be renamed. Review the names before continuing.`
        : "Preview complete: no files need renaming.";
      setStatus(notes.length ? `${message} ${notes.join("; ")}.` : message, notes.length ? "warning" : "success");
    } catch (error) {
      setStatus(error.message, "error");
      el.planCount.textContent = "Preview unavailable";
      el.planList.innerHTML = '<div class="empty-plan">Could not build the rename preview.</div>';
      el.folderHint.textContent = "Check that a Google Drive folder is open and the extension has access.";
    } finally {
      setBusy(false);
      await refreshUndoButton();
    }
  }

  async function getFileForSafetyCheck(fileId) {
    const url = new URL(`${API_ROOT}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("fields", "id,name,parents,trashed,capabilities(canRename)");
    url.searchParams.set("supportsAllDrives", "true");
    return driveRequest(url.toString());
  }

  async function patchFileName(fileId, newName) {
    const url = new URL(`${API_ROOT}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("fields", "id,name");
    url.searchParams.set("supportsAllDrives", "true");
    return driveRequest(url.toString(), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName })
    });
  }

  async function runRename() {
    if (state.busy || !state.preview?.items?.length) return;

    const active = await getActiveTab().catch((error) => {
      setStatus(error.message, "error");
      return null;
    });
    if (!active) return;
    if (active.folderId !== state.preview.folderId) {
      setStatus("The active Drive folder changed. Preview this folder again before renaming.", "warning");
      state.preview = null;
      el.renameButton.disabled = true;
      return;
    }

    const total = state.preview.items.length;
    const confirmed = window.confirm(`Rename ${total} file(s) in “${state.preview.folderName}”?\n\nOnly the names shown in the preview will be changed. Keep this popup open until the operation finishes.`);
    if (!confirmed) return;

    setBusy(true, "Renaming files safely...");
    setProgress(0, total, `0 of ${total} files processed`);

    const run = {
      folderId: state.preview.folderId,
      folderName: state.preview.folderName,
      createdAt: new Date().toISOString(),
      changes: []
    };
    let renamed = 0;
    let failed = 0;
    let skipped = 0;
    let historyWarning = "";
    const runOutcomes = [...(state.preview.skippedItems || [])];

    try {
      if (!state.token) state.token = await getAuthToken(true);

      // Sequential writes are intentional: they reduce Drive API bursts and
      // allow each successful rename to be saved to Undo history immediately.
      for (let index = 0; index < state.preview.items.length; index += 1) {
        const item = state.preview.items[index];
        try {
          const current = await getFileForSafetyCheck(item.id);
          const skipReasons = [];
          if (current.trashed) skipReasons.push("The file was moved to Google Drive Trash after preview.");
          if (current.name !== item.oldName) skipReasons.push("The file name changed after preview. Run Preview again to review the latest name.");
          if (!(current.parents || []).includes(run.folderId)) skipReasons.push("The file was moved to a different folder after preview.");
          if (current.capabilities?.canRename === false) skipReasons.push("Your Google Drive account no longer has permission to rename this file.");

          if (skipReasons.length) {
            skipped += 1;
            runOutcomes.push({
              name: item.oldName,
              fileType: item.newName.startsWith("IMG_") ? "Image file" : "Video file",
              reason: skipReasons.join(" "),
              category: "Skipped"
            });
            console.warn(`Skipped ${item.oldName}: ${skipReasons.join(" ")}`);
          } else {
            const result = await patchFileName(item.id, item.newName);
            if (!result || result.name !== item.newName) {
              throw new Error("Google Drive did not confirm the new file name.");
            }

            const change = { id: item.id, oldName: item.oldName, newName: item.newName };
            run.changes.push(change);
            renamed += 1;

            try {
              await saveUndoHistory(run);
              historyWarning = "";
            } catch (storageError) {
              historyWarning = storageError.message;
              console.error("Undo history could not be saved:", storageError);
            }
          }
        } catch (error) {
          failed += 1;
          runOutcomes.push({
            name: item.oldName,
            fileType: item.newName.startsWith("IMG_") ? "Image file" : "Video file",
            reason: `Google Drive could not complete this rename: ${error.message}`,
            category: "Failed"
          });
          console.error(`Failed to rename ${item.oldName}:`, error);
        }

        renderFileOutcomes(runOutcomes);
        setProgress(index + 1, total, `${index + 1} of ${total} files processed`);
        setStatus(`Renamed ${renamed}; skipped ${skipped}; failed ${failed}.`);
      }

      if (run.changes.length && !historyWarning) {
        await saveUndoHistory(run);
      }

      state.preview = null;
      el.renameButton.disabled = true;
      el.planCount.textContent = "Rename run completed";
      el.planList.innerHTML = '<div class="empty-plan">Rename run completed. Create a new preview before the next run.</div>';

      const finalMessage = `Finished: ${renamed} renamed, ${skipped} skipped during processing, ${failed} failed. See “Files not renamed” for details.`;
      setStatus(historyWarning ? `${finalMessage} Warning: Undo history could not be saved: ${historyWarning}` : finalMessage, failed || skipped || historyWarning ? "warning" : "success");
    } catch (error) {
      setStatus(`Rename stopped: ${error.message}`, "error");
    } finally {
      setBusy(false);
      await refreshUndoButton();
    }
  }

  async function runUndo() {
    if (state.busy) return;

    let history;
    try {
      history = await getStorageValue(HISTORY_KEY);
    } catch (error) {
      setStatus(`Could not read Undo history: ${error.message}`, "error");
      return;
    }

    if (!history?.changes?.length) {
      setStatus("There is no saved rename history to undo.", "warning");
      await refreshUndoButton();
      return;
    }

    const total = history.changes.length;
    if (!window.confirm(`Restore the original names of ${total} file(s) from the last run in “${history.folderName || "the original folder"}”?\n\nFiles that were moved, deleted, or renamed again will be skipped.`)) return;

    setBusy(true, "Restoring original file names...");
    setProgress(0, total, `0 of ${total} files restored`);
    let restored = 0;
    let skipped = 0;
    let failed = 0;

    try {
      if (!state.token) state.token = await getAuthToken(true);
      const remaining = [...history.changes];

      for (let index = remaining.length - 1; index >= 0; index -= 1) {
        const change = remaining[index];
        try {
          const current = await getFileForSafetyCheck(change.id);
          if (current.trashed || current.name !== change.newName || !(current.parents || []).includes(history.folderId)) {
            skipped += 1;
          } else if (current.capabilities?.canRename === false) {
            skipped += 1;
          } else {
            const result = await patchFileName(change.id, change.oldName);
            if (!result || result.name !== change.oldName) {
              throw new Error("Google Drive did not confirm the restored name.");
            }
            restored += 1;
          }

          // Remove processed entries from the saved history. Skipped entries
          // are also removed so Undo never unexpectedly overwrites later work.
          history.changes = history.changes.filter((entry) => entry.id !== change.id);
          await saveUndoHistory(history);
        } catch (error) {
          failed += 1;
          console.error(`Could not undo ${change.newName}:`, error);
        }

        const processed = total - index;
        setProgress(processed, total, `${processed} of ${total} files checked`);
        setStatus(`Restored ${restored}; skipped ${skipped}; failed ${failed}.`);
      }

      if (!history.changes.length) {
        await removeStorageValue(HISTORY_KEY);
      }

      setStatus(`Undo finished: ${restored} restored, ${skipped} skipped, ${failed} failed.`, failed ? "warning" : "success");
    } catch (error) {
      setStatus(`Undo stopped: ${error.message}`, "error");
    } finally {
      setBusy(false);
      await refreshUndoButton();
    }
  }

  el.previewButton.addEventListener("click", runPreview);
  el.renameButton.addEventListener("click", runRename);
  el.undoButton.addEventListener("click", runUndo);

  async function initializePopup() {
    // Detect the active Drive folder immediately when the popup opens.
    // This does not request OAuth or read/modify any Drive files.
    await Promise.all([refreshFolderContext(), refreshUndoButton()]);
  }

  void initializePopup();
})();
