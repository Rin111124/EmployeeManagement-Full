const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('Nginx Configuration Audit: Production SSL server block includes all vital security headers', () => {
    const nginxProdPath = path.resolve(__dirname, '../../../deployment/nginx/nginx.prod.conf');
    assert.ok(fs.existsSync(nginxProdPath), 'nginx.prod.conf must exist');

    const content = fs.readFileSync(nginxProdPath, 'utf8');

    // Find the server block that listens on 443 ssl
    const sslServerIndex = content.indexOf('listen 443 ssl;');
    assert.ok(sslServerIndex !== -1, 'Must define a server block listening on 443 ssl');

    const sslServerSection = content.slice(sslServerIndex);

    const requiredHeaders = [
        'Strict-Transport-Security',
        'Content-Security-Policy',
        'Permissions-Policy',
        'X-Frame-Options',
        'X-Content-Type-Options',
        'Referrer-Policy',
        'X-Permitted-Cross-Domain-Policies',
    ];

    for (const header of requiredHeaders) {
        assert.ok(
            sslServerSection.includes(header),
            `Server 443 SSL block must explicitly include '${header}' to prevent Nginx inheritance drops`
        );
    }
});
