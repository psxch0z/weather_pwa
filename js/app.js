let activeWeatherRequest = null;

async function showCachedWeather(signal) {
    const cached = await getWeatherFromCache();

    if (signal.aborted || !cached) {
        return false;
    }

    const cachedTemperature =
        cached.data?.properties?.timeseries?.[0]?.data?.instant?.details?.air_temperature;

    if (cachedTemperature == null) {
        return false;
    }

    document.getElementById('temperature').textContent =
        `Температура в городе ${cached.city}: ${cachedTemperature} °C`;

    document.getElementById('status').textContent =
        `Не удалось загрузить свежий прогноз. Показаны данные от ${
            new Date(cached.savedAt).toLocaleString()
        }.` + (cached.isStale ? ' Прогнозу больше суток.' : '');

    document.getElementById('city').value =
        cached.searchText || cached.city || '';

    return true;
}

async function loadWeather(latitude, longitude, cityName, searchText = cityName, signal) {
    const url =
        `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${latitude}&lon=${longitude}`;

    try {
        const response = await fetch(url, { signal });

        if (!response.ok) {
            throw new Error('Ошибка HTTP: ' + response.status);
        }

        const data = await response.json();
        signal.throwIfAborted();
        const temperature =
            data.properties.timeseries[0].data.instant.details.air_temperature;

        await saveWeatherToCache(cityName, data, latitude, longitude, searchText, signal)
            .catch(error => console.error('Не удалось сохранить погоду:', error));

        signal.throwIfAborted();
        document.getElementById('temperature').textContent =
            `Температура в городе ${cityName}: ${temperature} °C`;

        document.getElementById('status').textContent = '';
    } catch (error) {
        if (signal.aborted || error.name === 'AbortError') {
            return;
        }

        const showedCache = await showCachedWeather(signal);
        if (signal.aborted) {
            return;
        }

        if (!showedCache) {
            document.getElementById('temperature').textContent = '';
            document.getElementById('status').textContent =
                'Ошибка загрузки, сохранённых данных пока нет.';
        }

        console.error(error);
    }
}

async function findCity(city, signal) {
    const encodedCity = encodeURIComponent(city);
    const geoUrl =
        `https://nominatim.openstreetmap.org/search?q=${encodedCity}&format=json&limit=1&accept-language=ru`;

    const response = await fetch(geoUrl, { signal });

    if (!response.ok) {
        throw new Error('Ошибка поиска города');
    }

    const geoData = await response.json();

    if (geoData.length === 0) {
        throw new Error('Город не найден');
    }

    const { lat, lon, display_name } = geoData[0];

    return {
        latitude: parseFloat(lat),
        longitude: parseFloat(lon),
        name: display_name.split(',')[0]
    };
}

document.getElementById('city-form').addEventListener('submit', async (event) => {
    event.preventDefault();

    const city = document.getElementById('city').value.trim();
    const status = document.getElementById('status');

    activeWeatherRequest?.abort();
    const controller = new AbortController();
    activeWeatherRequest = controller;
    const { signal } = controller;

    status.textContent = 'Ищем город...';

    try {
        const location = await findCity(city, signal);
        signal.throwIfAborted();
        status.textContent = `Загружаю погоду для ${location.name}...`;
        await loadWeather(location.latitude, location.longitude, location.name, city, signal);
    } catch (error) {
        if (signal.aborted || error.name === 'AbortError') {
            return;
        }

        if (error instanceof TypeError) {
            const showedCache = await showCachedWeather(signal);
            if (signal.aborted) {
                return;
            }
            if (!showedCache) {
                status.textContent =
                    'Нет сети и сохранённых данных пока нет.';
            }
        } else {
            status.textContent = error.message;
        }

        console.error(error);
    } finally {
        if (activeWeatherRequest === controller) {
            activeWeatherRequest = null;
        }
    }
});

async function initWeather() {
    if (activeWeatherRequest) {
        return;
    }

    const controller = new AbortController();
    activeWeatherRequest = controller;
    const { signal } = controller;

    try {
        const cached = await getWeatherFromCache();
        if (signal.aborted) {
            return;
        }

        if (cached && Number.isFinite(cached.latitude) && Number.isFinite(cached.longitude)) {
            const searchText = cached.searchText || cached.city;
            document.getElementById('city').value = searchText;
            await loadWeather(cached.latitude, cached.longitude, cached.city, searchText, signal);
        } else {
            await loadWeather(55.7558, 37.6173, 'Москва', 'Москва', signal);
        }
    } finally {
        if (activeWeatherRequest === controller) {
            activeWeatherRequest = null;
        }
    }
}

function updateNetworkStatus() {
    const indicator = document.getElementById('network-status');
    const isOnline = navigator.onLine;

    indicator.textContent = isOnline ? 'Онлайн' : 'Офлайн';
    indicator.style.color = isOnline ? 'green' : 'crimson';
}

window.addEventListener('online', async () => {
    updateNetworkStatus();
    await initWeather();
});
window.addEventListener('offline', updateNetworkStatus);

updateNetworkStatus();
initWeather();
