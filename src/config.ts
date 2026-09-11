/** 
 * Nexus Notes API Configuration
 * 
 * Automatically detects if we are running via Localtunnel or local IP.
 */

const getApiUrl = () => {
    const hostname = window.location.hostname;
    
    // 1. Map frontend tunnel to backend tunnel
    if (hostname.includes('nexus-app-amshu-2241.loca.lt')) {
        return 'https://nexus-api-amshu-2241.loca.lt';
    }
    
    // 2. Generic Localtunnel fallback
    if (hostname.includes('.loca.lt')) {
        return `https://${hostname.replace('app', 'api')}`;
    }
    
    // 3. Official local IP/hostname fallback
    return `http://${hostname}:8000`;
};

export const API_URL = getApiUrl();
