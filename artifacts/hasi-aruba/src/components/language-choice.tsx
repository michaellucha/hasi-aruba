import { useI18n, type Language } from '@/contexts/i18n-context';

const OPTIONS: { code: Language; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
];

/**
 * A clear, up-front language choice for pages where people start a long task
 * (such as the provider application). Switches the whole site language.
 */
export function LanguageChoice({
  tone = 'light',
  onChoose,
  className = '',
}: {
  /** 'dark' when placed on the navy background. */
  tone?: 'light' | 'dark';
  onChoose?: (lang: Language) => void;
  className?: string;
}) {
  const { lang, setLang } = useI18n();
  const dark = tone === 'dark';

  return (
    <div
      role="group"
      aria-label="Language / Idioma"
      className={`inline-flex rounded-full p-1 ${dark ? 'bg-white/10' : 'bg-muted'} ${className}`}
    >
      {OPTIONS.map(opt => {
        const on = lang === opt.code;
        return (
          <button
            key={opt.code}
            type="button"
            lang={opt.code}
            aria-pressed={on}
            onClick={() => { setLang(opt.code); onChoose?.(opt.code); }}
            className={`min-h-11 px-5 rounded-full text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-secondary focus-visible:ring-offset-2 ${
              dark ? 'focus-visible:ring-offset-primary' : ''
            } ${
              on
                ? dark
                  ? 'bg-white text-primary'
                  : 'bg-primary text-primary-foreground'
                : dark
                ? 'text-primary-foreground/80 hover:text-primary-foreground'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
