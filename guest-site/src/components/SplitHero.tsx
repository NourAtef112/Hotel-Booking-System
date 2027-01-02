import type { ReactNode } from 'react'
import { Photo } from './Photo'

// Dark opening with text or a form beside a photo, like the room pages
export function SplitHero({ photo, alt, children }: { photo: string; alt: string; children: ReactNode }) {
    return (
        <section className="g-split">
            <div className="g-split-text">{children}</div>
            <Photo src={photo} alt={alt} sizes="(min-width: 810px) 50vw, 100vw" reveal />
        </section>
    )
}
