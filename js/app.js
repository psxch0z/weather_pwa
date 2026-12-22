let activeWeatherRequest = null;
let forecastCoordinates = null;
let forecastClock = null;
let lastGeocodingRequest = -Infinity;
const locationForecastName = 'Моё местоположение';
const coordinateForecastTitle = 'Прогноз по координатам';
const locationStorageKey = 'meteo:last-coordinates';

function startWeatherRequest() {
    activeWeatherRequest?.abort();
    activeWeatherRequest = new AbortController();
    return activeWeatherRequest;
}

function finishWeatherRequest(controller) {
    if (activeWeatherRequest === controller) {
        activeWeatherRequest = null;
    }
}

function updateForecastTime(now = new Date()) {
    const card = document.getElementById('forecast-card');
    const localTime = document.getElementById('forecast-local-time');

    if (!forecastClock) {
        delete card.dataset.period;
        localTime.hidden = true;
        return;
    }

    const parts = forecastClock.formatToParts(now);
    const hour = Number(parts.find(part => part.type === 'hour').value);
    localTime.textContent = forecastClock.format(now) + ' · местное время';
    localTime.hidden = false;

    if (hour < 6 || hour >= 22) {
        card.dataset.period = 'night';
    } else if (hour < 12) {
        card.dataset.period = 'morning';
    } else if (hour < 18) {
        card.dataset.period = 'day';
    } else {
        card.dataset.period = 'evening';
    }
}

function refreshForecastClock() {
    forecastClock = null;

    if (forecastCoordinates && window.tzlookup) {
        const { latitude, longitude } = forecastCoordinates;
        try {
            forecastClock = new Intl.DateTimeFormat('ru-RU', {
                timeZone: window.tzlookup(latitude, longitude),
                hour: '2-digit',
                minute: '2-digit',
                hourCycle: 'h23'
            });
        } catch (error) {
            console.warn('Не удалось определить местное время:', error);
        }
    }

    updateForecastTime();
}

function renderForecast(city, temperature, latitude, longitude) {
    const reading = document.getElementById('temperature');
    const hasForecast = Number.isFinite(temperature);

    const title = city === locationForecastName ? coordinateForecastTitle : city;
    document.getElementById('weather-city').textContent = hasForecast ? title : '';
    reading.textContent = hasForecast
        ? `${temperature.toLocaleString('ru-RU')} °C`
        : 'Прогноз недоступен';
    reading.toggleAttribute('data-value', hasForecast);
    forecastCoordinates = Number.isFinite(latitude) && Number.isFinite(longitude)
        ? { latitude, longitude }
        : null;
    refreshForecastClock();
}

async function showCachedWeather(signal, city, coordinates) {
    const cached = await getWeatherFromCache(city);

    if (signal.aborted || !cached) {
        return false;
    }
    const cachedTemperature =
        cached.data?.properties?.timeseries?.[0]?.data?.instant?.details?.air_temperature;

    if (!Number.isFinite(cachedTemperature)) {
        return false;
    }

    renderForecast(cached.city, cachedTemperature, cached.latitude, cached.longitude);

    const savedLocationDiffers = coordinates &&
        (cached.latitude !== coordinates.latitude || cached.longitude !== coordinates.longitude);
    const cacheMessage = savedLocationDiffers
        ? 'Показан последний сохранённый прогноз по местоположению от'
        : 'Показаны данные от';
    document.getElementById('status').textContent =
        `Не удалось загрузить свежий прогноз. ${cacheMessage} ${
            new Date(cached.savedAt).toLocaleString()
        }.` + (cached.isStale ? ' Прогнозу больше суток.' : '');

    document.getElementById('city').value = (cached.cacheCity ?? cached.city) === locationForecastName
        ? ''
        : cached.searchText || cached.city || '';

    return true;
}

async function loadWeather(latitude, longitude, cityName, searchText = cityName, signal, cacheCity = cityName) {
    const url =
        `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${latitude}&lon=${longitude}`;

    try {
        const response = await fetchForecastWithRetry(url, signal);

        if (!response.ok) {
            throw new Error('Ошибка HTTP: ' + response.status);
        }

        const data = await response.json();
        signal.throwIfAborted();
        const temperature =
            data.properties.timeseries[0].data.instant.details.air_temperature;
        if (!Number.isFinite(temperature)) {
            throw new Error('В прогнозе нет корректной температуры.');
        }

        await saveWeatherToCache(cityName, data, latitude, longitude, searchText, signal, cacheCity)
            .catch(error => console.error('Не удалось сохранить погоду:', error));

        signal.throwIfAborted();
        renderForecast(cityName, temperature, latitude, longitude);

        document.getElementById('status').textContent = '';
    } catch (error) {
        if (signal.aborted || error.name === 'AbortError') {
            return;
        }

        const showedCache = cacheCity === locationForecastName
            ? await showCachedWeather(signal, locationForecastName, { latitude, longitude })
            : await showCachedWeather(signal);
        if (signal.aborted) {
            return;
        }

        if (!showedCache) {
            renderForecast('', null);
            document.getElementById('status').textContent =
                'Ошибка загрузки, сохранённых данных пока нет.';
        }

        console.error(error);
    }
}

async function requestGeocoding(url, signal) {
    let remaining = 1000 - (performance.now() - lastGeocodingRequest);
    while (remaining > 0) {
        await waitBeforeRetry(remaining, signal);
        remaining = 1000 - (performance.now() - lastGeocodingRequest);
    }

    signal.throwIfAborted();
    lastGeocodingRequest = performance.now();
    return fetch(url, { signal });
}

async function findCity(city, signal) {
    const encodedCity = encodeURIComponent(city);
    const geoUrl =
        `https://nominatim.openstreetmap.org/search?q=${encodedCity}&format=json&limit=1&accept-language=ru`;

    const response = await requestGeocoding(geoUrl, signal);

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

async function findCityByCoordinates(latitude, longitude, signal) {
    const saved = getSavedCoordinates();
    const roundedLatitude = latitude.toFixed(3);
    const roundedLongitude = longitude.toFixed(3);
    if (saved?.city && saved.latitude.toFixed(3) === roundedLatitude &&
        saved.longitude.toFixed(3) === roundedLongitude) {
        return saved.city;
    }

    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.search = new URLSearchParams({
        lat: roundedLatitude,
        lon: roundedLongitude,
        zoom: '13',
        layer: 'address',
        format: 'jsonv2',
        addressdetails: '1',
        'accept-language': 'ru'
    });

    try {
        const lookupSignal = typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.any([signal, AbortSignal.timeout(2500)])
            : signal;
        const response = await requestGeocoding(url, lookupSignal);
        if (!response.ok) {
            return null;
        }

        const result = await response.json();
        const address = result.address ?? {};
        const settlementTypes = ['city', 'town', 'village', 'hamlet', 'municipality'];
        const candidates = [
            ...settlementTypes.map(type => address[type]),
            settlementTypes.includes(result.addresstype) ? result.name : null
        ];
        return candidates.find(name => typeof name === 'string' && name.trim())?.trim() ?? null;
    } catch (error) {
        signal.throwIfAborted();
        return null;
    }
}

async function findNearbyCity(latitude, longitude, signal) {
    try {
        const response = await fetch('./assets/cities-nearby.json', { signal });
        if (!response.ok) {
            return null;
        }

        const cities = await response.json();
        const radians = Math.PI / 180;
        let closestName = null;
        let closestDistance = 22;

        for (const [cityLatitude, cityLongitude, name] of cities) {
            if (Math.abs(cityLatitude - latitude) > 0.2) {
                continue;
            }
            const latDelta = (cityLatitude - latitude) * radians;
            const lonDelta = (cityLongitude - longitude) * radians;
            const arc = Math.sin(latDelta / 2) ** 2 +
                Math.cos(latitude * radians) * Math.cos(cityLatitude * radians) * Math.sin(lonDelta / 2) ** 2;
            const distance = 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, arc)));
            if (distance < closestDistance) {
                closestName = name;
                closestDistance = distance;
            }
        }
        return closestName;
    } catch (error) {
        signal.throwIfAborted();
        return null;
    }
}

const cityForm = document.getElementById('city-form');
const cityInput = document.getElementById('city');

document.querySelectorAll('[data-city]').forEach(button => {
    button.addEventListener('click', () => {
        cityInput.value = button.dataset.city;
        cityForm.requestSubmit();
    });
});

cityForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const city = cityInput.value.trim();
    const status = document.getElementById('status');

    if (!city) {
        status.textContent = 'Введи название города.';
        cityInput.focus();
        return;
    }

    const controller = startWeatherRequest();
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
        finishWeatherRequest(controller);
    }
});

async function initWeather() {
    if (activeWeatherRequest) {
        return;
    }

    const controller = startWeatherRequest();
    const { signal } = controller;

    try {
        const cached = await getWeatherFromCache();
        if (signal.aborted) {
            return;
        }

        if (cached && Number.isFinite(cached.latitude) && Number.isFinite(cached.longitude)) {
            const cacheCity = cached.cacheCity ?? cached.city;
            const searchText = cacheCity === locationForecastName ? '' : cached.searchText || cached.city;
            document.getElementById('city').value = searchText;
            await loadWeather(cached.latitude, cached.longitude, cached.city, searchText, signal, cacheCity);
        } else {
            await loadWeather(55.7558, 37.6173, 'Москва', 'Москва', signal);
        }
    } finally {
        finishWeatherRequest(controller);
    }
}

function getSavedCoordinates() {
    try {
        const saved = JSON.parse(localStorage.getItem(locationStorageKey));
        if (saved && Number.isFinite(saved.latitude) && Number.isFinite(saved.longitude)) {
            return saved;
        }
    } catch (error) {
        console.warn('Не удалось прочитать координаты:', error);
    }
    return null;
}

async function loadCurrentLocation() {
    const status = document.getElementById('status');
    if (!window.isSecureContext || !navigator.geolocation) {
        status.textContent = 'Для геолокации открой сайт через HTTPS или localhost в браузере с поддержкой геолокации.';
        return;
    }
    if (document.hidden) {
        return;
    }

    const controller = startWeatherRequest();
    const { signal } = controller;
    status.textContent = 'Определяем местоположение…';

    function cancelWhenHidden() {
        if (document.hidden && activeWeatherRequest === controller) {
            controller.abort();
            finishWeatherRequest(controller);
            status.textContent = 'Запрос местоположения остановлен при сворачивании страницы.';
        }
    }

    document.addEventListener('visibilitychange', cancelWhenHidden);

    try {
        if (!navigator.onLine) {
            const coordinates = getSavedCoordinates();
            const showedCache = await showCachedWeather(signal, locationForecastName, coordinates);
            if (signal.aborted || showedCache) {
                return;
            }
            status.textContent = 'Без сети прогноз по местоположению доступен после первой успешной загрузки.';
            return;
        }

        const { coords } = await new Promise((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10_000 });
        });
        if (signal.aborted || document.hidden) {
            return;
        }

        const latitude = Number(coords.latitude.toFixed(4));
        const longitude = Number(coords.longitude.toFixed(4));
        status.textContent = 'Определяем город по координатам…';
        const cityName = await findCityByCoordinates(latitude, longitude, signal);
        signal.throwIfAborted();
        const nearbyCity = cityName ? null : await findNearbyCity(latitude, longitude, signal);
        signal.throwIfAborted();

        try {
            localStorage.setItem(locationStorageKey, JSON.stringify({ latitude, longitude, city: cityName }));
        } catch (error) {
            console.warn('Не удалось сохранить координаты:', error);
        }
        cityInput.value = '';
        status.textContent = 'Загружаем погоду по координатам…';
        const title = cityName ?? (nearbyCity ? `Рядом: ${nearbyCity}` : coordinateForecastTitle);
        await loadWeather(latitude, longitude, title, '', signal, locationForecastName);
    } catch (error) {
        if (signal.aborted || document.hidden) {
            return;
        }
        if (error.code === 1) {
            status.textContent = 'Доступ к геолокации отклонён. Разреши его в настройках сайта или введи город.';
        } else if (!(getSavedCoordinates() && await showCachedWeather(signal, locationForecastName)) && !signal.aborted) {
            status.textContent = error.code === 3
                ? 'Не удалось определить координаты вовремя. Попробуй ещё раз.'
                : 'Местоположение недоступно. Попробуй ещё раз или введи город.';
        }
    } finally {
        document.removeEventListener('visibilitychange', cancelWhenHidden);
        finishWeatherRequest(controller);
    }
}

document.getElementById('locate-weather').addEventListener('click', loadCurrentLocation);

const aboutButton = document.getElementById('open-about');
const aboutDialog = document.getElementById('about-dialog');
const aboutCloseButton = aboutDialog.querySelector('button');

aboutButton.addEventListener('click', () => aboutDialog.showModal());
aboutDialog.addEventListener('close', () => aboutButton.focus());
aboutDialog.addEventListener('keydown', event => {
    // Close is the only control inside this dialog.
    if (event.key === 'Tab') {
        event.preventDefault();
        aboutCloseButton.focus();
    }
});

function updateNetworkStatus() {
    const indicator = document.getElementById('network-status');
    const isOnline = navigator.onLine;

    const text = isOnline ? 'Онлайн' : 'Офлайн';
    if (indicator.textContent !== text) {
        indicator.textContent = text;
    }
    indicator.dataset.online = String(isOnline);
}

window.addEventListener('online', async () => {
    updateNetworkStatus();
    await initWeather();
});
window.addEventListener('offline', updateNetworkStatus);
document.getElementById('timezone-lookup').addEventListener('load', refreshForecastClock);

updateNetworkStatus();
initWeather();
setInterval(updateForecastTime, 60_000);
