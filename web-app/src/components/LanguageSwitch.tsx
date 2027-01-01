import { language, setLanguage, tr, type Language } from '../lib/i18n'

const LANGUAGES: { key: Language; name: string }[] = [{ key: 'en', name: 'English' }, { key: 'ar', name: 'العربية' }]

/** Each language is named in itself, so it can be found from the other one. */
export default function LanguageSwitch({ className, on, off }: { className: string; on: string; off: string }) {
  return (
    <div role="group" aria-label={tr('Language')} className={className}>
      {LANGUAGES.map(({ key, name }) => (
        <button key={key} type="button" lang={key} aria-pressed={language === key}
          onClick={() => { if (language !== key) setLanguage(key) }}
          className={`flex-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${language === key ? on : off}`}>
          {name}
        </button>
      ))}
    </div>
  )
}
