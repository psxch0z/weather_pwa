const http = require('node:http');
const path = require('node:path');
const { readFile } = require('node:fs/promises');

const root = path.join(__dirname, '..');
const port = Number(process.env.PORT ?? 3000);
const reportOnly = process.argv.includes('--report-only');
const cspTag = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/;
const allowedFiles = new Set([
    'index.html', 'styles.css', 'lab/security.html', 'lab/security.js',
    'js/app.js', 'js/device.js', 'js/network.js', 'js/storage.js',
    'js/vendor/localforage.min.js', 'js/vendor/tz-lookup.js',
    'assets/cities-nearby.json', 'assets/meteo-icon-180.png', 'assets/weather-sky.webp', 'assets/weather-day.webp',
    'assets/weather-morning.webp', 'assets/weather-night.webp'
]);
const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webp': 'image/webp',
    '.png': 'image/png'
};

async function start() {
    const index = await readFile(path.join(root, 'index.html'), 'utf8');
    const match = cspTag.exec(index);
    if (!match) {
        throw new Error('В index.html не найдена политика Content Security Policy.');
    }
    const policy = match[1].trim().replace(/\s+/g, ' ');

    http.createServer(async (req, res) => {
        try {
            const pathname = new URL(req.url, 'http://localhost').pathname;
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Cache-Control', 'no-store');

            if (pathname === '/lab/csp-report' && req.method === 'POST' && reportOnly) {
                req.resume();
                res.writeHead(204).end();
                return;
            }
            if (pathname === '/lab/cookie' && req.method === 'POST') {
                res.setHeader('Set-Cookie', [
                    '__Host-lab-session=demo; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax',
                    'lab-visible=demo; Path=/; Max-Age=600; Secure; SameSite=Lax'
                ]);
                res.writeHead(204).end();
                return;
            }
            if (pathname === '/lab/cookie' && req.method === 'GET') {
                const received = (req.headers.cookie ?? '').split(';')
                    .some(cookie => cookie.trim() === '__Host-lab-session=demo');
                res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ received }));
                return;
            }

            const file = pathname === '/' ? 'index.html' : pathname.slice(1);
            if (req.method !== 'GET' || !allowedFiles.has(file)) {
                res.writeHead(404).end('Not found');
                return;
            }
            if (path.extname(file) === '.html') {
                if (reportOnly) {
                    res.setHeader('Content-Security-Policy-Report-Only', policy + ' report-uri /lab/csp-report;');
                } else if (file === 'lab/security.html') {
                    res.setHeader('Content-Security-Policy', policy);
                }
            }

            const body = file === 'index.html'
                ? (reportOnly ? index.replace(cspTag, '') : index)
                : await readFile(path.join(root, file));
            res.writeHead(200, { 'Content-Type': mimeTypes[path.extname(file)] }).end(body);
        } catch (error) {
            console.error(error);
            res.writeHead(500).end('Server error');
        }
    }).listen(port, '127.0.0.1', () => {
        console.log(`http://localhost:${port}/lab/security.html (${reportOnly ? 'Report-Only' : 'Enforcement'})`);
    });
}

start().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
