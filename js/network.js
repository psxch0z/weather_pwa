function waitBeforeRetry(delay, signal) {
    return new Promise((resolve, reject) => {
        signal.throwIfAborted();

        function onAbort() {
            clearTimeout(timer);
            reject(signal.reason);
        }

        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
        }, delay);

        signal.addEventListener('abort', onAbort, { once: true });
    });
}

async function fetchForecastWithRetry(url, signal) {
    const retryDelays = [1000, 2000];

    for (let retry = 0; ; retry++) {
        signal.throwIfAborted();

        try {
            return await fetch(url, { signal });
        } catch (error) {
            if (signal.aborted || !(error instanceof TypeError) || retry === retryDelays.length) {
                throw error;
            }

            const delay = retryDelays[retry];
            console.info(`Повтор запроса прогноза через ${delay / 1000} сек.`);
            await waitBeforeRetry(delay, signal);
        }
    }
}
