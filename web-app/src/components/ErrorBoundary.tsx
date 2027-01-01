import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from './ui'
import { tr } from '../lib/i18n'

/** Keeps a broken page from taking the whole dashboard down: the menu still works. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error(error, info.componentStack) }

  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="flex flex-col items-center justify-center py-24 glass rounded-2xl gap-4 text-center px-6">
        <p className="text-base font-semibold text-white">{tr('This page stopped working')}</p>
        <p className="text-sm text-white/50">{tr('Nothing you saved is lost. Reload the page, or open another one from the menu.')}</p>
        <Button look="primary" onClick={() => window.location.reload()}>{tr('Reload')}</Button>
      </div>
    )
  }
}
