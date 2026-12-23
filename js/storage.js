const weatherStore = localforage.createInstance({
    name: 'weather-pwa',
    storeName: 'weather_cache',
    driver: localforage.INDEXEDDB
});

const photoStore = localforage.createInstance({
    name: 'weather-pwa',
    storeName: 'weather_photos',
    driver: localforage.INDEXEDDB
});

function saveWeatherPhoto(photo) {
    return photoStore.setItem('latestPhoto', photo);
}

function getWeatherPhoto() {
    return photoStore.getItem('latestPhoto');
}

async function saveWeatherToCache(city, data, latitude, longitude, searchText, signal, cacheCity = city) {
    const key = `city:${cacheCity.toLowerCase()}`;

    const encrypted = await encryptWeatherRecord({
        city,
        cacheCity,
        data,
        latitude,
        longitude,
        searchText,
        savedAt: Date.now()
    });

    if (signal?.aborted) {
        return;
    }
    await weatherStore.setItem(key, encrypted);

    if (!signal?.aborted) {
        await weatherStore.setItem('lastWeatherKey', key);
    }
}

async function encryptLegacyForecast(key, legacyRecord) {
    const encrypted = await encryptWeatherRecord(legacyRecord);
    const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(weatherStore.config('name'));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });

    try {
        await new Promise((resolve, reject) => {
            const transaction = db.transaction(weatherStore.config('storeName'), 'readwrite');
            const store = transaction.objectStore(weatherStore.config('storeName'));
            const request = store.get(key);
            request.onsuccess = () => {
                const current = request.result;
                if (current?.data && current.savedAt === legacyRecord.savedAt) {
                    store.put(encrypted, key);
                }
            };
            transaction.oncomplete = resolve;
            transaction.onabort = () => reject(transaction.error ?? new Error('Обновление формата кэша отменено.'));
        });
    } finally {
        db.close();
    }
}

async function getWeatherFromCache(city) {
    try {
        const key = city
            ? `city:${city.toLowerCase()}`
            : await weatherStore.getItem('lastWeatherKey');

        if (!key) {
            return null;
        }

        const record = await weatherStore.getItem(key);
        if (!record) {
            return null;
        }

        let cached;
        if (record.version === 1) {
            cached = await decryptWeatherRecord(record);
        } else if (record.data) {
            cached = record;
            await encryptLegacyForecast(key, record)
                .catch(error => console.warn('Не удалось обновить формат старого прогноза:', error));
        } else {
            return null;
        }

        return {
            ...cached,
            isStale: Date.now() - cached.savedAt > 24 * 60 * 60 * 1000
        };
    } catch (error) {
        console.error('Не удалось прочитать кэш:', error);
        return null;
    }
}
