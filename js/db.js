// 流璃 FlowGlass — IndexedDB 桌布儲存(v2)
// v1:單一 'wallpapers' store,每筆含 blob + 縮圖 → 開分頁時 getAll 會把所有影片讀進記憶體。
// v2:拆成 wallpapers_meta(id, name, type, thumb, added)與 wallpapers_blob(id, blob),
//     啟動只讀「目前那一張」的 blob,縮圖清單等打開設定面板才載入。
const DB_NAME = 'flowglass';
const DB_VER = 2;
const OLD = 'wallpapers';
const META = 'wallpapers_meta';
const BLOB = 'wallpapers_blob';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = e => {
      const db = req.result;
      const tx = req.transaction;
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(BLOB)) db.createObjectStore(BLOB, { keyPath: 'id' });
      // v1 → v2:在同一個 versionchange 交易裡逐筆搬家,搬完才刪舊 store。
      // 任何一步失敗整個升級都會 abort,資料庫維持 v1 原狀,不會遺失桌布。
      if (e.oldVersion >= 1 && e.oldVersion < 2 && db.objectStoreNames.contains(OLD)) {
        const oldStore = tx.objectStore(OLD);
        const meta = tx.objectStore(META);
        const blobs = tx.objectStore(BLOB);
        oldStore.openCursor().onsuccess = ev => {
          const cur = ev.target.result;
          if (!cur) { db.deleteObjectStore(OLD); return; }
          const r = cur.value || {};
          if (r.id != null && r.blob) {
            meta.put({
              id: String(r.id),
              name: String(r.name ?? ''),
              type: String(r.type || r.blob.type || 'image/jpeg'),
              thumb: typeof r.thumb === 'string' ? r.thumb : null,
              added: Number(r.added) || Date.now(),
            });
            blobs.put({ id: String(r.id), blob: r.blob });
          }
          cur.continue();
        };
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // 之後若再升級,別的分頁要讓路,否則升級會一直被擋住
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => { /* 舊版分頁還開著:等它們關閉後升級會自動繼續 */ };
  });
  return dbPromise;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
  });
}

// rec: { id, name, type(mime), blob, thumb(dataURL), added }
export async function putWallpaper(rec) {
  const db = await openDB();
  const tx = db.transaction([META, BLOB], 'readwrite');
  const { blob, ...meta } = rec;
  tx.objectStore(META).put(meta);
  tx.objectStore(BLOB).put({ id: rec.id, blob });
  return done(tx);
}

// 只讀一張(meta + blob),開新分頁時用
export async function getWallpaper(id) {
  const db = await openDB();
  const tx = db.transaction([META, BLOB], 'readonly');
  const [meta, b] = await Promise.all([
    wrap(tx.objectStore(META).get(id)),
    wrap(tx.objectStore(BLOB).get(id)),
  ]);
  if (!meta || !b) return undefined;
  return { ...meta, blob: b.blob };
}

export async function getWallpaperMeta(id) {
  const db = await openDB();
  return wrap(db.transaction(META, 'readonly').objectStore(META).get(id));
}

// 縮圖清單(不含 blob),依加入時間排序
export async function getAllWallpaperMeta() {
  const db = await openDB();
  const all = await wrap(db.transaction(META, 'readonly').objectStore(META).getAll());
  return all.sort((a, b) => a.added - b.added);
}

// 只要 id(輪播用):不讀縮圖也不讀 blob。id 以時間開頭,key 順序即加入順序
export async function getAllWallpaperIds() {
  const db = await openDB();
  return wrap(db.transaction(META, 'readonly').objectStore(META).getAllKeys());
}

export async function deleteWallpaper(id) {
  const db = await openDB();
  const tx = db.transaction([META, BLOB], 'readwrite');
  tx.objectStore(META).delete(id);
  tx.objectStore(BLOB).delete(id);
  return done(tx);
}
