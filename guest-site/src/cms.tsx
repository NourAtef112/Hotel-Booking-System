// Reads one item of a Framer CMS collection by its slug, the same way a
// Framer detail page does (rooms/:slug, blog/:slug). The data comes from
// Framer's CDN, so text edited in the Framer CMS shows up here after the next
// Framer publish, without a new export.
import { Component, isValidElement, Suspense, useMemo, type ReactNode } from 'react'
import * as unframer from 'unframer'
import collections from 'virtual:framer-collections'

type Row = Record<string, unknown>

// Framer's query hook, exported by unframer's runtime but missing from its types
const { useQueryData } = unframer as unknown as { useQueryData: (query: unknown) => Row[] }

export function useCmsItem(collectionName: string, slugField: string, fields: string[], slug: string): Row | undefined {
    const collection = collections[collectionName]
    if (!collection) throw new Error(`Framer CMS collection "${collectionName}" is not in the export`)
    const query = useMemo(
        () => ({
            from: { type: 'Collection', data: collection, alias: 'item' },
            select: fields.map((name) => ({ type: 'Identifier', collection: 'item', name })),
            where: {
                type: 'BinaryOperation',
                operator: '==',
                left: {
                    type: 'TypeCast',
                    value: { type: 'Identifier', collection: 'item', name: slugField },
                    dataType: 'STRING',
                },
                right: { type: 'LiteralValue', value: slug },
            },
        }),
        // fields is a constant list per page
        [collection, slugField, slug],
    )
    const rows = useQueryData(query)
    return rows[0]
}

export function text(value: unknown): string | undefined {
    return typeof value === 'string' && value ? value : undefined
}

export function image(value: unknown): { src: string; srcSet?: string; alt?: string } | undefined {
    if (value && typeof value === 'object' && typeof (value as { src?: unknown }).src === 'string') {
        return value as { src: string; srcSet?: string; alt?: string }
    }
    return undefined
}

// Framer rich text arrives as React content; older data may be an HTML string
export function richText(value: unknown): ReactNode | undefined {
    if (isValidElement(value)) return value
    if (typeof value === 'string' && value) return <div dangerouslySetInnerHTML={{ __html: value }} />
    return undefined
}

class Boundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
    state = { failed: false }
    static getDerivedStateFromError() {
        return { failed: true }
    }
    componentDidCatch(error: unknown) {
        console.error('Could not load Framer CMS content; showing the saved copy', error)
    }
    render() {
        return this.state.failed ? this.props.fallback : this.props.children
    }
}

// Shows `live` once the CMS item has loaded. While it loads, shows `loading`;
// if the CMS can't be reached, shows `failed`. Both use the saved copy in
// src/content.ts when there is one.
export function CmsPage({ live, loading, failed }: { live: ReactNode; loading: ReactNode; failed: ReactNode }) {
    return (
        <Boundary fallback={failed}>
            <Suspense fallback={loading}>{live}</Suspense>
        </Boundary>
    )
}
