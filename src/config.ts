/**
 * Nexus Notes API Configuration
 *
 * Resolution order:
 *   1. VITE_API_URL, baked in at build time — this is what production uses.
 *   2. Localtunnel host mapping, for sharing a dev machine over the internet.
 *   3. Same-host:8000, the normal local-dev case.
 *
 * (1) exists because deriving the backend URL from the browser's hostname
 * cannot work once deployed: the frontend and backend are separate services
 * on different hostnames, the backend's port isn't exposed publicly, and an
 * http:// call from an https:// page is blocked as mixed content before it
 * is even sent. Set VITE_API_URL to the backend's public origin when building
 * for deployment.
 */

const stripTrailingSlash = (url: string) => url.replace(/\/+$/, '');

const getApiUrl = (): string => {
    // 1. Explicit build-time configuration always wins.
    const configured = import.meta.env.VITE_API_URL as string | undefined;
    if (configured && configured.trim()) {
        return stripTrailingSlash(configured.trim());
    }

    const hostname = window.location.hostname;

    // 2. Localtunnel: map the frontend tunnel to the backend tunnel.
    if (hostname.includes('nexus-app-amshu-2241.loca.lt')) {
        return 'https://nexus-api-amshu-2241.loca.lt';
    }
    if (hostname.includes('.loca.lt')) {
        return `https://${hostname.replace('app', 'api')}`;
    }

    // 3. Local development against a backend on this same machine.
    return `http://${hostname}:8000`;
};

export const API_URL = getApiUrl();

// A deployed build that fell through to the localhost guess is not a subtle
// bug — every request fails on mixed content with nothing useful in the UI.
// Say so once, loudly, rather than leaving it to be debugged from the
// network tab.
if (
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    API_URL.startsWith('http://')
) {
    console.error(
        `[config] API_URL resolved to ${API_URL} on an https:// page. ` +
        `Browsers block that as mixed content, so every API call will fail. ` +
        `Set VITE_API_URL to the backend's public https origin and rebuild.`
    );
}
