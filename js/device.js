function setupWeatherCamera() {
    const open = document.getElementById('open-camera');
    const capture = document.getElementById('capture-photo');
    const close = document.getElementById('close-camera');
    const save = document.getElementById('save-photo');
    const video = document.getElementById('camera-preview');
    const preview = document.getElementById('weather-photo');
    const status = document.getElementById('camera-status');
    let stream = null;
    let photo = null;
    let savingPhoto = false;

    function stopCamera() {
        stream?.getTracks().forEach(track => track.stop());
        stream = null;
        video.srcObject = null;
        video.hidden = true;
        capture.hidden = true;
        close.hidden = true;
        open.hidden = false;
    }

    function showPhoto() {
        preview.src = photo.dataUrl;
        preview.hidden = false;
        const base64Size = Math.round(photo.dataUrl.length / 1024);
        status.textContent = `Снимок сжат. Размер data URL: ${base64Size} КБ.`;
    }

    open.addEventListener('click', async () => {
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
            status.textContent = 'Для камеры открой сайт через HTTPS или localhost в браузере с поддержкой камеры.';
            return;
        }

        open.disabled = true;
        status.textContent = 'Запрашиваем доступ к камере…';
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' } },
                audio: false
            });
            if (document.hidden) {
                stopCamera();
                status.textContent = 'Камера закрыта.';
                return;
            }
            video.srcObject = stream;
            video.hidden = false;
            capture.hidden = false;
            close.hidden = false;
            open.hidden = true;
            capture.focus();
            status.textContent = 'Камера открыта. Нажми «Захватить», чтобы сделать снимок.';
        } catch (error) {
            stopCamera();
            status.textContent = error.name === 'NotAllowedError'
                ? 'Доступ к камере отклонён. Проверь разрешения сайта.'
                : 'Камера недоступна. Проверь, что она подключена и свободна.';
        } finally {
            open.disabled = false;
        }
    });

    close.addEventListener('click', () => {
        stopCamera();
        open.focus();
        status.textContent = 'Камера закрыта.';
    });

    capture.addEventListener('click', () => {
        if (!video.videoWidth || !video.videoHeight || video.readyState < 2) {
            status.textContent = 'Камера ещё запускается. Попробуй через секунду.';
            return;
        }

        try {
            photo = compressCameraFrame(video);
            showPhoto();
            save.hidden = false;
            stopCamera();
            save.focus();
        } catch (error) {
            status.textContent = 'Не удалось сжать снимок. Попробуй сделать фото ещё раз.';
            console.error(error);
        }
    });

    save.addEventListener('click', async () => {
        if (savingPhoto || !photo) {
            return;
        }

        const selectedPhoto = photo;
        savingPhoto = true;
        save.setAttribute('aria-disabled', 'true');
        try {
            await saveWeatherPhoto(selectedPhoto);
            if (photo === selectedPhoto) {
                status.textContent = 'Фото сохранено на этом устройстве.';
            }
        } catch (error) {
            status.textContent = 'Не удалось сохранить фото.';
            console.error(error);
        } finally {
            savingPhoto = false;
            save.removeAttribute('aria-disabled');
        }
    });

    getWeatherPhoto().then(saved => {
        if (saved?.dataUrl && !photo && !stream && !open.disabled) {
            photo = saved;
            showPhoto();
            status.textContent = 'Показано фото, сохранённое на этом устройстве.';
        }
    }).catch(error => console.warn('Не удалось открыть сохранённое фото:', error));

    document.addEventListener('visibilitychange', () => {
        if (document.hidden && stream) {
            stopCamera();
            status.textContent = 'Камера закрыта.';
        }
    });
    window.addEventListener('pagehide', stopCamera);
}

function compressCameraFrame(video) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    let scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    let dataUrl;

    do {
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        scale *= 0.75;
    } while (dataUrl.length > 200 * 1024 && Math.max(canvas.width, canvas.height) > 160);

    return { dataUrl, savedAt: Date.now() };
}

function setupShakeGame() {
    const start = document.getElementById('start-motion');
    const stop = document.getElementById('stop-motion');
    const status = document.getElementById('motion-status');
    const countLabel = document.getElementById('shake-count');
    const cities = [
        'Москва', 'Санкт-Петербург', 'Омск', 'Новосибирск',
        'Казань', 'Екатеринбург', 'Владивосток', 'Сочи',
        'Лондон', 'Париж', 'Рим', 'Мадрид',
        'Берлин', 'Амстердам', 'Осло', 'Афины',
        'Токио', 'Сеул', 'Пекин', 'Бангкок',
        'Сингапур', 'Алматы', 'Тбилиси', 'Дубай',
        'Каир', 'Кейптаун', 'Нью-Йорк', 'Торонто',
        'Мехико', 'Буэнос-Айрес', 'Сидней', 'Окленд, Новая Зеландия'
    ];
    let count = 0;
    let lastShake = -Infinity;
    let lastCity = '';

    function onMotion(event) {
        if (document.hidden || aboutDialog.open || performance.now() - lastShake < 1500) {
            return;
        }
        const hasLinearAcceleration = [event.acceleration?.x, event.acceleration?.y, event.acceleration?.z]
            .every(Number.isFinite);
        const acceleration = hasLinearAcceleration ? event.acceleration : event.accelerationIncludingGravity;
        const axes = [acceleration?.x, acceleration?.y, acceleration?.z];
        if (!axes.every(Number.isFinite)) {
            return;
        }
        const magnitude = Math.hypot(...axes);
        const movement = hasLinearAcceleration ? magnitude : Math.abs(magnitude - 9.81);
        if (movement < 12) {
            return;
        }

        lastShake = performance.now();
        countLabel.textContent = String(++count);
        const current = cityInput.value.trim().toLowerCase();
        const choices = cities.filter(city => city !== lastCity && city.toLowerCase() !== current);
        lastCity = choices[Math.floor(Math.random() * choices.length)];
        status.textContent = `Следующий город — ${lastCity}.`;
        cityInput.value = lastCity;
        cityForm.requestSubmit();
    }

    start.addEventListener('click', async () => {
        const MotionEvent = window.DeviceMotionEvent;
        if (!window.isSecureContext || !MotionEvent) {
            status.textContent = 'Для игры нужен телефон с датчиками движения и сайт по HTTPS.';
            return;
        }

        start.disabled = true;
        try {
            if (typeof MotionEvent.requestPermission === 'function' &&
                await MotionEvent.requestPermission() !== 'granted') {
                status.textContent = 'Доступ к датчикам движения отклонён.';
                return;
            }
            count = 0;
            countLabel.textContent = '0';
            lastShake = -Infinity;
            lastCity = '';
            window.addEventListener('devicemotion', onMotion);
            start.hidden = true;
            stop.hidden = false;
            stop.focus();
            status.textContent = 'Игра запущена. Встряхни телефон.';
        } catch (error) {
            status.textContent = 'Не удалось включить датчики движения.';
            console.warn(error);
        } finally {
            start.disabled = false;
        }
    });

    stop.addEventListener('click', () => {
        window.removeEventListener('devicemotion', onMotion);
        start.hidden = false;
        stop.hidden = true;
        start.focus();
        status.textContent = 'Игра остановлена.';
    });
}

setupWeatherCamera();
setupShakeGame();
