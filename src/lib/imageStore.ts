/**
 * Stores reference images in the browser's IndexedDB so they survive a page reload.
 * (Temporary `blob:` URLs, which the first version saved, stop working after a reload.)
 * Everything stays on this device — nothing is uploaded.
 */
const DB_NAME = 'vnxy-3d-studio';
const STORE = 'images';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB tidak tersedia di browser ini.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = action(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req.result as T);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

export const putImage = (id: string, blob: Blob) => run<IDBValidKey>('readwrite', (s) => s.put(blob, id));
export const getImage = (id: string) => run<Blob | undefined>('readonly', (s) => s.get(id));
export const deleteImage = (id: string) => run<undefined>('readwrite', (s) => s.delete(id));

// Generated 3D models (GLB) are kept in the same store under a separate key.
const modelKey = (id: string) => 'model:' + id;
export const putModel = (id: string, glb: Blob) => run<IDBValidKey>('readwrite', (s) => s.put(glb, modelKey(id)));
export const getModel = (id: string) => run<Blob | undefined>('readonly', (s) => s.get(modelKey(id)));
export const deleteModel = (id: string) => run<undefined>('readwrite', (s) => s.delete(modelKey(id)));

// Colored version of a generated model (reference image projected onto it), kept next to the raw AI model.
const texKey = (id: string) => 'tex:' + id;
export const putTextured = (id: string, glb: Blob) => run<IDBValidKey>('readwrite', (s) => s.put(glb, texKey(id)));
export const getTextured = (id: string) => run<Blob | undefined>('readonly', (s) => s.get(texKey(id)));
export const deleteTextured = (id: string) => run<undefined>('readwrite', (s) => s.delete(texKey(id)));

// Optional picture of the character seen from behind (used for the back when colouring).
const backKey = (id: string) => 'back:' + id;
export const putBack = (id: string, img: Blob) => run<IDBValidKey>('readwrite', (s) => s.put(img, backKey(id)));
export const getBack = (id: string) => run<Blob | undefined>('readonly', (s) => s.get(backKey(id)));
export const deleteBack = (id: string) => run<undefined>('readwrite', (s) => s.delete(backKey(id)));
/** Optional side pictures (character's left / right side). */
export type Side = 'left' | 'right';
const sideKey = (id: string, side: Side) => 'side-' + side + ':' + id;
export const putSide = (id: string, side: Side, img: Blob) => run<IDBValidKey>('readwrite', (s) => s.put(img, sideKey(id, side)));
export const getSide = (id: string, side: Side) => run<Blob | undefined>('readonly', (s) => s.get(sideKey(id, side)));
export const deleteSide = (id: string, side: Side) => run<undefined>('readwrite', (s) => s.delete(sideKey(id, side)));
