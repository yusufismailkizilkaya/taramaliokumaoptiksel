/**
 * EvalBee Web - IndexedDB Persistence Layer (Unlimited Client-Side Storage)
 * Falls back to localStorage if IndexedDB is blocked.
 */
(function (global) {
  'use strict';

  const DB_NAME = 'EvalBeeWebDB';
  const DB_VERSION = 1;
  const STORES = ['exams', 'students', 'results', 'settings'];

  class EvalBeeDB {
    constructor() {
      this.db = null;
      this.useFallback = false;
    }

    async init() {
      if (!('indexedDB' in global)) {
        this.useFallback = true;
        return false;
      }
      return new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains('exams')) {
              db.createObjectStore('exams', { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains('students')) {
              db.createObjectStore('students', { keyPath: 'rollNo' });
            }
            if (!db.objectStoreNames.contains('results')) {
              const store = db.createObjectStore('results', { keyPath: 'id' });
              store.createIndex('examId', 'examId', { unique: false });
            }
            if (!db.objectStoreNames.contains('settings')) {
              db.createObjectStore('settings', { keyPath: 'key' });
            }
          };
          req.onsuccess = (e) => {
            this.db = e.target.result;
            resolve(true);
          };
          req.onerror = () => {
            this.useFallback = true;
            resolve(false);
          };
        } catch (err) {
          this.useFallback = true;
          resolve(false);
        }
      });
    }

    _fallbackKey(store) {
      return `evalbee_fb_${store}`;
    }

    _readFallback(store) {
      try {
        const raw = localStorage.getItem(this._fallbackKey(store));
        return raw ? JSON.parse(raw) : [];
      } catch {
        return [];
      }
    }

    _writeFallback(store, arr) {
      localStorage.setItem(this._fallbackKey(store), JSON.stringify(arr));
    }

    async getAll(storeName) {
      if (this.useFallback) return this._readFallback(storeName);
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    }

    async put(storeName, item) {
      if (this.useFallback) {
        const list = this._readFallback(storeName);
        const keyField = storeName === 'students' ? 'rollNo' : storeName === 'settings' ? 'key' : 'id';
        const idx = list.findIndex((x) => x[keyField] === item[keyField]);
        if (idx >= 0) list[idx] = item;
        else list.push(item);
        this._writeFallback(storeName, list);
        return item;
      }
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.put(item);
        req.onsuccess = () => resolve(item);
        req.onerror = () => reject(req.error);
      });
    }

    async delete(storeName, key) {
      if (this.useFallback) {
        const keyField = storeName === 'students' ? 'rollNo' : storeName === 'settings' ? 'key' : 'id';
        const list = this._readFallback(storeName).filter((x) => x[keyField] !== key);
        this._writeFallback(storeName, list);
        return;
      }
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.delete(key);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    }

    async getResultsByExam(examId) {
      const all = await this.getAll('results');
      return all.filter((r) => r.examId === examId);
    }

    async exportBackup() {
      const data = {};
      for (const s of STORES) {
        data[s] = await this.getAll(s);
      }
      data.exportedAt = new Date().toISOString();
      return data;
    }

    async importBackup(data) {
      if (!data || typeof data !== 'object') throw new Error('Geçersiz yedek dosyası');
      for (const s of STORES) {
        if (Array.isArray(data[s])) {
          for (const item of data[s]) {
            await this.put(s, item);
          }
        }
      }
    }
  }

  global.EvalBeeDB = new EvalBeeDB();
})(window);
