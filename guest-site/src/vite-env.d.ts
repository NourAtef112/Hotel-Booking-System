/// <reference types="vite/client" />

declare module 'virtual:framer-collections' {
    // Framer CMS collections from the unframer export, by collection name
    const collections: Record<string, unknown>
    export default collections
}
