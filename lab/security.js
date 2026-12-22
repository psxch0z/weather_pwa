function connectCheck(buttonId, resultId, check) {
    const button = document.getElementById(buttonId);
    const result = document.getElementById(resultId);
    button.addEventListener('click', async () => {
        button.disabled = true;
        result.textContent = 'Проверяем…';
        try {
            result.textContent = await check();
        } catch (error) {
            result.textContent = 'Проверка не удалась: ' + error.message;
        } finally {
            button.disabled = false;
        }
    });
}

function checkCsp() {
    return new Promise(resolve => {
        const page = document.documentElement;
        delete page.dataset.cspProbe;

        function onViolation(event) {
            if (event.blockedURI !== 'inline' || !event.effectiveDirective.startsWith('script-src')) {
                return;
            }
            clearTimeout(timer);
            document.removeEventListener('securitypolicyviolation', onViolation);
            const ran = page.dataset.cspProbe === 'ran';
            const mode = event.disposition === 'report' ? 'Report-Only' : 'Enforcement';
            resolve(`${mode}. Проверочный скрипт ${ran ? 'выполнился' : 'заблокирован'}. Событие CSP зафиксировано.`);
        }

        const timer = setTimeout(() => {
            document.removeEventListener('securitypolicyviolation', onViolation);
            resolve('Событие CSP не получено. Открой эту страницу через сервер практики.');
        }, 1500);
        document.addEventListener('securitypolicyviolation', onViolation);
        const probe = document.createElement('script');
        probe.textContent = "document.documentElement.dataset.cspProbe = 'ran';";
        document.body.appendChild(probe);
        probe.remove();
    });
}

function openKeyDatabase() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open('security-test', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('keys');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('Закрой другие вкладки, использующие базу security-test.'));
    });
}

function getDemoKey(db, newKey) {
    return new Promise((resolve, reject) => {
        const transaction = db.transaction('keys', newKey ? 'readwrite' : 'readonly');
        const store = transaction.objectStore('keys');
        const request = store.get('session_key');
        let key;
        request.onsuccess = () => {
            key = request.result;
            if (!key && newKey) {
                key = newKey;
                store.add(key, 'session_key');
            }
        };
        transaction.oncomplete = () => resolve(key);
        transaction.onabort = () => reject(transaction.error ?? new Error('Транзакция ключа отменена.'));
    });
}

async function checkEncryption() {
    const db = await openKeyDatabase();
    try {
        let key = await getDemoKey(db);
        if (!key) {
            const generated = await crypto.subtle.generateKey(
                { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
            );
            key = await getDemoKey(db, generated);
        }
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const sample = JSON.stringify({ temp: 5 });
        const data = new TextEncoder().encode(sample);
        const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
        const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, encrypted);
        const restored = new TextDecoder().decode(decrypted);
        if (key.extractable || restored !== sample) {
            throw new Error('Ключ или результат шифрования не прошёл проверку.');
        }
        return `AES-GCM: ${encrypted.byteLength} байт после шифрования. После расшифровки: ${restored}. Ключ неизвлекаемый.`;
    } finally {
        db.close();
    }
}

async function checkHttpOnly() {
    const installed = await fetch('/lab/cookie', { method: 'POST' });
    if (!installed.ok) {
        throw new Error('Сервер не установил учебные cookie.');
    }
    const response = await fetch('/lab/cookie');
    if (!response.ok) {
        throw new Error('Сервер не подтвердил получение учебной cookie.');
    }
    const { received } = await response.json();
    const names = document.cookie.split(';').map(cookie => cookie.trim().split('=')[0]);
    if (!received || !names.includes('lab-visible') || names.includes('__Host-lab-session')) {
        throw new Error('Ожидаемые свойства cookie не подтверждены. Проверь адрес localhost.');
    }
    return 'Сервер получил __Host-lab-session. JavaScript видит контрольную lab-visible, но не видит HttpOnly cookie.';
}

connectCheck('check-csp', 'csp-result', checkCsp);
connectCheck('check-crypto', 'crypto-result', checkEncryption);
connectCheck('check-cookie', 'cookie-result', checkHttpOnly);
