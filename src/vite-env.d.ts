/// <reference types="vite/client" />

interface ImportMetaEnv {
    /**
     * Public origin of the backend API, baked in at build time.
     *
     * Required for any deployed build: the frontend and backend run as
     * separate services, so the backend's URL cannot be derived from the
     * browser's hostname. See src/config.ts.
     */
    readonly VITE_API_URL?: string;
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}
