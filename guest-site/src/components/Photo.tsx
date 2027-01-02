import { useState } from 'react'

const WIDTHS = [512, 1024, 2048]

// A photo from Framer's CDN in the right size for the screen. With `reveal` it
// opens once, when it has loaded (see .g-reveal in site.css).
export function Photo({ src, alt = '', sizes, reveal, className = '' }: { src: string; alt?: string; sizes: string; reveal?: boolean; className?: string }) {
    const [loaded, setLoaded] = useState(false)
    return (
        <span className={`g-photo ${reveal ? 'g-reveal' : ''} ${loaded ? 'is-loaded' : ''} ${className}`}>
            <img
                src={`${src}?scale-down-to=1024`}
                srcSet={WIDTHS.map((w) => `${src}?scale-down-to=${w} ${w}w`).join(', ')}
                sizes={sizes}
                alt={alt}
                onLoad={() => setLoaded(true)}
                // A photo from the browser's cache can be ready before onLoad is attached
                ref={(img) => {
                    if (img?.complete && img.naturalWidth) setLoaded(true)
                }}
            />
        </span>
    )
}
