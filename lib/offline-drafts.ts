export type OfflineDraftStatus = "local-draft" | "pending-sync" | "synced";

export type OfflineDraftRecord<T> = {
  key: string;
  userId: string;
  draftType: string;
  data: T;
  documentId: string | null;
  requestId: string | null;
  status: OfflineDraftStatus;
  updatedAt: number;
};

const DATABASE_NAME = "company-expenses-offline";
const DATABASE_VERSION = 1;
const STORE_NAME = "drafts";

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("ذخیره‌سازی آفلاین در این مرورگر پشتیبانی نمی‌شود."));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "key" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("باز کردن حافظه آفلاین ناموفق بود."));
    request.onblocked = () => reject(new Error("به‌روزرسانی حافظه آفلاین مسدود شده است."));
  });
}

function recordKey(userId: string, draftType: string) {
  return `${userId}:${draftType}`;
}

export async function saveOfflineDraft<T>(
  userId: string,
  draftType: string,
  data: T,
  status: OfflineDraftStatus,
  documentId: string | null = null,
  requestId: string | null = null,
): Promise<void> {
  const database = await openDatabase();

  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put({
        key: recordKey(userId, draftType),
        userId,
        draftType,
        data,
        documentId,
        requestId,
        status,
        updatedAt: Date.now(),
      } satisfies OfflineDraftRecord<T>);

      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("ذخیره پیش‌نویس ناموفق بود."));
      transaction.onabort = () => reject(transaction.error ?? new Error("ذخیره پیش‌نویس لغو شد."));
    });
  } finally {
    database.close();
  }
}

export async function loadOfflineDraft<T>(
  userId: string,
  draftType: string,
): Promise<OfflineDraftRecord<T> | null> {
  const database = await openDatabase();

  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).get(recordKey(userId, draftType));

      request.onsuccess = () => resolve((request.result as OfflineDraftRecord<T> | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error("خواندن پیش‌نویس ناموفق بود."));
    });
  } finally {
    database.close();
  }
}

export async function deleteOfflineDraft(userId: string, draftType: string): Promise<void> {
  const database = await openDatabase();

  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).delete(recordKey(userId, draftType));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("پاک کردن پیش‌نویس ناموفق بود."));
      transaction.onabort = () => reject(transaction.error ?? new Error("پاک کردن پیش‌نویس لغو شد."));
    });
  } finally {
    database.close();
  }
}
