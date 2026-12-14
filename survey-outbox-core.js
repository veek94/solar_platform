/* Shared IndexedDB and retry logic for the page and the service worker. */
(function (root) {
  'use strict';

  const DATABASE = 'sunwise-survey-outbox-v1';
  const COMMANDS = 'commands';
  const PHOTOS = 'photos';

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = root.indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(COMMANDS)) db.createObjectStore(COMMANDS, { keyPath: 'clientId' });
        if (!db.objectStoreNames.contains(PHOTOS)) db.createObjectStore(PHOTOS, { keyPath: 'photoId' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open the offline survey store.'));
      request.onblocked = () => reject(new Error('The offline survey store is busy in another tab.'));
    });
  }

  function transactionDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Offline survey storage failed.'));
      tx.onabort = () => reject(tx.error || new Error('Offline survey storage was interrupted.'));
    });
  }

  async function enqueueBatch(commands, photos) {
    const db = await openDatabase();
    try {
      const tx = db.transaction([COMMANDS, PHOTOS], 'readwrite');
      const commandStore = tx.objectStore(COMMANDS);
      const photoStore = tx.objectStore(PHOTOS);
      commands.forEach(command => commandStore.put(command));
      photos.forEach(photo => photoStore.put(photo));
      await transactionDone(tx);
    } finally { db.close(); }
  }

  async function listCommands(accountId) {
    const db = await openDatabase();
    try {
      const tx = db.transaction(COMMANDS, 'readonly');
      const request = tx.objectStore(COMMANDS).getAll();
      const rows = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(request.error || new Error('Could not read the offline survey queue.'));
      });
      await transactionDone(tx);
      return rows.filter(row => row.accountId === accountId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } finally { db.close(); }
  }

  async function updateCommand(clientId, changes) {
    const db = await openDatabase();
    try {
      const tx = db.transaction(COMMANDS, 'readwrite');
      const store = tx.objectStore(COMMANDS);
      const request = store.get(clientId);
      await new Promise((resolve, reject) => {
        request.onsuccess = () => {
          if (request.result) store.put({ ...request.result, ...changes });
          resolve();
        };
        request.onerror = () => reject(request.error || new Error('Could not update the offline survey queue.'));
      });
      await transactionDone(tx);
    } finally { db.close(); }
  }

  async function readPhoto(photoId) {
    const db = await openDatabase();
    try {
      const tx = db.transaction(PHOTOS, 'readonly');
      const request = tx.objectStore(PHOTOS).get(photoId);
      const photo = await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error('Could not read an offline survey photo.'));
      });
      await transactionDone(tx);
      return photo;
    } finally { db.close(); }
  }

  async function removeCommands(commands) {
    if (!commands.length) return;
    const db = await openDatabase();
    try {
      const tx = db.transaction([COMMANDS, PHOTOS], 'readwrite');
      const commandStore = tx.objectStore(COMMANDS);
      const photoStore = tx.objectStore(PHOTOS);
      for (const command of commands) {
        commandStore.delete(command.clientId);
        if (command.photoId) photoStore.delete(command.photoId);
      }
      await transactionDone(tx);
    } finally { db.close(); }
  }

  async function replaceCommands(previous, next) {
    const db = await openDatabase();
    try {
      const tx = db.transaction(COMMANDS, 'readwrite');
      const store = tx.objectStore(COMMANDS);
      previous.forEach(command => store.delete(command.clientId));
      next.forEach(command => store.put(command));
      await transactionDone(tx);
    } finally { db.close(); }
  }

  function bytesToBase64(blob) {
    return blob.arrayBuffer().then(buffer => {
      const bytes = new Uint8Array(buffer);
      let binary = '';
      const step = 0x8000;
      for (let offset = 0; offset < bytes.length; offset += step) binary += String.fromCharCode(...bytes.subarray(offset, offset + step));
      return root.btoa(binary);
    });
  }

  async function prepareCommand(command) {
    const payload = { ...(command.payload || {}) };
    const blobId = payload.blobId;
    delete payload.blobId;
    if (command.type !== 'survey.photo') {
      const envelope = { ...command };
      delete envelope.accountId;
      delete envelope.state;
      delete envelope.result;
      return envelope;
    }
    const photo = await readPhoto(blobId || command.photoId);
    if (!photo?.blob) throw new Error('An offline survey photo is missing from this device.');
    const envelope = { ...command };
    delete envelope.accountId;
    delete envelope.state;
    delete envelope.result;
    delete envelope.photoId;
    envelope.payload = { ...payload, data: await bytesToBase64(photo.blob) };
    return envelope;
  }

  async function flush(accountId, fetcher = root.fetch.bind(root)) {
    if (!accountId) throw new Error('An installer account is required before syncing offline surveys.');
    const all = await listCommands(accountId);
    const blocked = all.find(command => command.state === 'conflict' || command.state === 'rejected');
    if (blocked) return { blocked: true, commands: all, result: blocked.result || null };
    const batch = all.slice(0, 25);
    if (!batch.length) return { empty: true, commands: [] };
    const items = [];
    for (const command of batch) items.push(await prepareCommand(command));
    const response = await fetcher('/api/sync', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ installerId: accountId, items })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'The offline survey queue could not sync.');
    if (!Array.isArray(data.results) || data.results.length !== batch.length) throw new Error('The server returned an incomplete sync response.');
    const completed = [];
    for (let index = 0; index < batch.length; index++) {
      const command = batch[index];
      const result = data.results[index];
      if (result.clientId !== command.clientId) throw new Error('The server returned sync results in an unexpected order.');
      if (result.status === 'applied' || result.status === 'duplicate') completed.push(command);
      else {
        await removeCommands(completed);
        await updateCommand(command.clientId, { state: result.status === 'conflict' ? 'conflict' : 'rejected', result });
        return { blocked: true, commands: all, completed, result, version: data.version };
      }
    }
    await removeCommands(completed);
    return { blocked: false, empty: false, completed, results: data.results, version: data.version };
  }

  root.SunwiseSurveyOutboxCore = Object.freeze({ enqueueBatch, listCommands, updateCommand, removeCommands, replaceCommands, flush });
})(typeof self !== 'undefined' ? self : globalThis);
