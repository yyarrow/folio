import { openDB, type DBSchema, type IDBPTransaction } from "idb";
import type { Deletion, Note, SyncState } from "./types";
import { sortNotes } from "./notes";

interface FolioDatabase extends DBSchema {
  notes: {
    key: string;
    value: Note;
    indexes: { "by-updated-at": string };
  };
  deletions: {
    key: string;
    value: Deletion;
  };
}

const database = openDB<FolioDatabase>("folio", 2, {
  upgrade(db) {
    if (!db.objectStoreNames.contains("notes")) {
      const store = db.createObjectStore("notes", { keyPath: "id" });
      store.createIndex("by-updated-at", "updatedAt");
    }
    if (!db.objectStoreNames.contains("deletions")) {
      db.createObjectStore("deletions", { keyPath: "id" });
    }
  },
});

export async function listNotes(): Promise<Note[]> {
  return sortNotes(await (await database).getAll("notes"));
}

export async function saveNote(note: Note): Promise<void> {
  const db = await database;
  const transaction = db.transaction(["notes", "deletions"], "readwrite");
  await Promise.all([
    transaction.objectStore("notes").put(note),
    transaction.objectStore("deletions").delete(note.id),
    transaction.done,
  ]);
}

export async function removeNote(id: string, canRemove?: (note: Note) => boolean): Promise<boolean> {
  const db = await database;
  const transaction = db.transaction(["notes", "deletions"], "readwrite");
  if (canRemove) {
    const note = await transaction.objectStore("notes").get(id);
    if (!note || !canRemove(note)) return false;
  }
  await Promise.all([
    transaction.objectStore("notes").delete(id),
    transaction.objectStore("deletions").put({ id, deletedAt: new Date().toISOString() }),
    transaction.done,
  ]);
  return true;
}

export async function getSyncState(
  existing?: IDBPTransaction<FolioDatabase, ["notes", "deletions"], "readwrite">,
): Promise<SyncState> {
  const transaction = existing ?? (await database).transaction(["notes", "deletions"]);
  const [notes, deletions] = await Promise.all([
    transaction.objectStore("notes").getAll(),
    transaction.objectStore("deletions").getAll(),
  ]);
  return { notes, deletions };
}

export async function applySyncState(state: SyncState, snapshot: SyncState): Promise<boolean> {
  const db = await database;
  const transaction = db.transaction(["notes", "deletions"], "readwrite");
  // A capture or Undo can arrive in either extension context during the request.
  // Compare versions in the same transaction that replaces the local records.
  const { notes, deletions } = await getSyncState(transaction);
  if (
    notes.length !== snapshot.notes.length || deletions.length !== snapshot.deletions.length ||
    notes.some((note, i) => note.id !== snapshot.notes[i]?.id || note.updatedAt !== snapshot.notes[i]?.updatedAt) ||
    deletions.some((item, i) => item.id !== snapshot.deletions[i]?.id || item.deletedAt !== snapshot.deletions[i]?.deletedAt)
  ) {
    return false;
  }
  await Promise.all([
    transaction.objectStore("notes").clear(),
    transaction.objectStore("deletions").clear(),
    ...state.notes.map((note) => transaction.objectStore("notes").put(note)),
    ...state.deletions.map((deletion) => transaction.objectStore("deletions").put(deletion)),
    transaction.done,
  ]);
  return true;
}
