let weatherCacheKeyPromise;

function openWeatherKeyDatabase() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('meteo-crypto', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('keys');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function readOrStoreWeatherKey(db, candidate) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction('keys', candidate ? 'readwrite' : 'readonly');
        const store = transaction.objectStore('keys');
        const request = store.get('forecast-key');
        let key;

        request.onsuccess = () => {
            key = request.result;
            if (!key && candidate) {
                key = candidate;
                store.add(key, 'forecast-key');
            }
        };
        transaction.oncomplete = () => resolve(key);
        transaction.onabort = () => reject(transaction.error ?? new Error('Запись ключа отменена.'));
    });
}

async function loadOrCreateWeatherKey() {
    const db = await openWeatherKeyDatabase();
    try {
        const existingKey = await readOrStoreWeatherKey(db);
        if (existingKey) {
            return existingKey;
        }

        const candidate = await crypto.subtle.generateKey(
            { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
        );
        return await readOrStoreWeatherKey(db, candidate);
    } finally {
        db.close();
    }
}

function getWeatherCacheKey() {
    if (!weatherCacheKeyPromise) {
        weatherCacheKeyPromise = loadOrCreateWeatherKey().catch(error => {
            weatherCacheKeyPromise = undefined;
            throw error;
        });
    }

    return weatherCacheKeyPromise;
}

async function encryptWeatherRecord(record) {
    const key = await getWeatherCacheKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new TextEncoder().encode(JSON.stringify(record));
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
    return { version: 1, iv, ciphertext };
}

async function decryptWeatherRecord(record) {
    const key = await getWeatherCacheKey();
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv }, key, record.ciphertext);
    return JSON.parse(new TextDecoder().decode(data));
}
