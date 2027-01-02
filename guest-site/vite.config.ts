import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { ARTICLES, ROOMS } from './src/content.ts'
import { CHUNKS, FRAMER_FIXES, type FramerFix } from './framer-fixes.ts'

// Exposes the Framer CMS collections that unframer exported, as
// `import collections from 'virtual:framer-collections'`, keyed by the
// collection name in Framer (e.g. "services-posts"). The generated chunk file
// names change on every export, so they are found by content at build time.
function framerCollections(): Plugin {
    const id = 'virtual:framer-collections'
    const resolved = '\0' + id
    const chunksDir = path.resolve(__dirname, 'src/framer/chunks')
    return {
        name: 'framer-collections',
        resolveId: (source) => (source === id ? resolved : undefined),
        load(loadId) {
            if (loadId !== resolved) return
            const lines: string[] = []
            const entries: string[] = []
            for (const file of fs.readdirSync(chunksDir).filter((f) => f.endsWith('.js')).sort()) {
                const full = path.join(chunksDir, file)
                const code = fs.readFileSync(full, 'utf8')
                const exported = /^var stdin_default = (\w+);$/m.exec(code)
                if (!exported) continue
                const name = new RegExp(`var ${exported[1]} = \\{ collectionByLocaleId: .*displayName: "([^"]+)"`).exec(code)
                if (!name) continue
                this.addWatchFile(full)
                const local = `collection${entries.length}`
                lines.push(`import { stdin_default as ${local} } from ${JSON.stringify(full)}`)
                entries.push(`${JSON.stringify(name[1])}: ${local}`)
            }
            return `${lines.join('\n')}\nexport default { ${entries.join(', ')} }\n`
        },
    }
}

// Lets src/layout.tsx choose section variants with Framer's own breakpoints.
// unframer's .Responsive switches at 768/1200 px, while Framer switches at
// 810 px and at each page's desktop width (1200 or 1400 px). Each generated
// component keeps its breakpoint-to-variant map in a local variable; this
// exposes it as Component.breakpointVariants without editing the files.
function framerBreakpointVariants(): Plugin {
    return {
        name: 'framer-breakpoint-variants',
        transform(code, id) {
            if (!/[\\/]src[\\/]framer[\\/][^\\/]+\.jsx$/.test(id)) return
            if (!code.includes('var defaultResponsiveVariants =')) return
            return {
                code: `${code}\ntry { ComponentWithRoot.breakpointVariants = defaultResponsiveVariants } catch {}\n`,
                map: null,
            }
        },
    }
}

// Link previews (WhatsApp, Facebook, search results) read the HTML without
// running the app, so each room and guide page gets a copy of index.html with
// its own title and image, as Framer serves them. nginx picks these files up
// before falling back to index.html.
function detailPageHeads(): Plugin {
    const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
    return {
        name: 'detail-page-heads',
        apply: 'build',
        writeBundle(options) {
            const outDir = options.dir || path.resolve(__dirname, 'dist')
            const base = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')
            const pages = [
                ...ROOMS.map((r) => ({ path: `rooms/${r.slug}`, title: `${r.name} - E-JUST Guest House`, image: r.image })),
                ...ARTICLES.map((a) => ({ path: `blog/${a.slug}`, title: `${a.title} - E-JUST Guest House`, image: a.image })),
            ]
            for (const page of pages) {
                const title = escape(page.title)
                const image = escape(page.image)
                const html = base
                    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
                    .replace(/(<meta property="og:title" content=")[^"]*"/, `$1${title}"`)
                    .replace(/(<meta name="twitter:title" content=")[^"]*"/, `$1${title}"`)
                    .replace(
                        '</head>',
                        `    <meta property="og:image" content="${image}" />\n        <meta name="twitter:image" content="${image}" />\n    </head>`,
                    )
                fs.mkdirSync(path.join(outDir, page.path), { recursive: true })
                fs.writeFileSync(path.join(outDir, page.path, 'index.html'), html)
            }
        },
    }
}

// Applies framer-fixes.ts to the generated files while building. A fix that
// no longer matches (after a new export) stops the build with its reason.
function framerFixes(): Plugin {
    const applied = new Set<FramerFix>()
    let building = false
    return {
        name: 'framer-fixes',
        enforce: 'pre',
        configResolved(config) {
            building = config.command === 'build'
        },
        transform(code, id) {
            const file = id.split(/[\\/]src[\\/]framer[\\/]/)[1]?.replace(/\\/g, '/')
            if (!file) return
            const fixes = FRAMER_FIXES.filter((f) =>
                f.file === CHUNKS ? file.startsWith('chunks/') && code.includes(f.find) : f.file === file,
            )
            if (!fixes.length) return
            let out = code
            for (const fix of fixes) {
                const found = out.split(fix.find).length - 1
                if (found !== fix.count) {
                    throw new Error(`framer-fixes.ts: "${fix.why}" expected ${fix.count} match(es) in ${file}, found ${found}. Check it against the new export.`)
                }
                out = out.split(fix.find).join(fix.replace)
                applied.add(fix)
            }
            return { code: out, map: null }
        },
        // A fix whose file is gone, or whose text is in no chunk any more
        buildEnd(error) {
            const missed = FRAMER_FIXES.filter((f) => !applied.has(f))
            if (building && !error && missed.length) {
                this.error(`framer-fixes.ts: not applied: ${missed.map((f) => `"${f.why}" (${f.file})`).join(', ')}. Check against the new export.`)
            }
        },
    }
}

// In development the API calls go to /api on this server and are proxied to
// the backend (default http://localhost:8000, override with API_PROXY_TARGET).
export default defineConfig({
    plugins: [framerFixes(), react(), framerCollections(), framerBreakpointVariants(), detailPageHeads()],
    // The Framer runtime (unframer) is one ~930 kB chunk shared by every page.
    build: { chunkSizeWarningLimit: 1000 },
    server: {
        proxy: {
            '/api': process.env.API_PROXY_TARGET || 'http://localhost:8000',
            '/health': process.env.API_PROXY_TARGET || 'http://localhost:8000',
        },
    },
})
