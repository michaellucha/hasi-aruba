import { useState, useEffect, useRef } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

// ── Country list ────────────────────────────────────────────────────────────
// Curated short list for the Aruba market. Aruba is first and the default.
export interface Country {
  code: string;   // ISO 3166-1 alpha-2
  flag: string;   // emoji flag
  name: string;
  dial: string;   // dial prefix including leading "+" e.g. "+297"
}

export const COUNTRIES: Country[] = [
  { code: 'AW', flag: '🇦🇼', name: 'Aruba',        dial: '+297'  },
  { code: 'US', flag: '🇺🇸', name: 'United States', dial: '+1'   },
  { code: 'NL', flag: '🇳🇱', name: 'Netherlands',   dial: '+31'  },
  { code: 'CO', flag: '🇨🇴', name: 'Colombia',      dial: '+57'  },
  { code: 'VE', flag: '🇻🇪', name: 'Venezuela',     dial: '+58'  },
  { code: 'CW', flag: '🇨🇼', name: 'Curaçao',       dial: '+599' },
  { code: 'SX', flag: '🇸🇽', name: 'Sint Maarten',  dial: '+1721'},
  { code: 'BR', flag: '🇧🇷', name: 'Brazil',         dial: '+55'  },
  { code: 'GB', flag: '🇬🇧', name: 'United Kingdom', dial: '+44'  },
  { code: 'CA', flag: '🇨🇦', name: 'Canada',         dial: '+1'   },
  { code: 'MX', flag: '🇲🇽', name: 'Mexico',         dial: '+52'  },
  { code: 'PA', flag: '🇵🇦', name: 'Panama',         dial: '+507' },
  { code: 'DO', flag: '🇩🇴', name: 'Dominican Rep.', dial: '+1829'},
];

const DEFAULT_COUNTRY = COUNTRIES[0]; // Aruba

// ── Helpers ──────────────────────────────────────────────────────────────────
/**
 * Given a stored full value like "+2975671234", parse it into { country, local }.
 * Falls back to DEFAULT_COUNTRY if no dial prefix matches.
 */
function parseValue(value: string): { country: Country; local: string } {
  if (!value) return { country: DEFAULT_COUNTRY, local: '' };
  const v = value.startsWith('+') ? value : `+${value}`;
  // Try longest dial prefix first to avoid "+1" matching "+1721" etc.
  const sorted = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length);
  for (const c of sorted) {
    if (v.startsWith(c.dial)) {
      return { country: c, local: v.slice(c.dial.length) };
    }
  }
  return { country: DEFAULT_COUNTRY, local: value };
}

// ── Component ─────────────────────────────────────────────────────────────────
export interface PhoneInputProps {
  value?: string;
  onChange?: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  autoComplete?: string;
  inputMode?: 'tel' | 'numeric';
  /** Extra Tailwind classes forwarded to the inner <input> element */
  inputClassName?: string;
}

export function PhoneInput({
  value,
  onChange,
  onBlur,
  placeholder,
  className,
  disabled,
  autoComplete = 'tel',
  inputMode = 'tel',
  inputClassName,
}: PhoneInputProps) {
  const [open, setOpen] = useState(false);
  const [country, setCountry] = useState<Country>(DEFAULT_COUNTRY);
  const [local, setLocal] = useState('');
  const didInit = useRef(false);

  // Parse the incoming value once on first render (and whenever it changes externally)
  useEffect(() => {
    const parsed = parseValue(value ?? '');
    setCountry(parsed.country);
    setLocal(parsed.local);
    didInit.current = true;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally only on mount — edits go through handleLocalChange / handleCountryChange

  // Sync external value changes (e.g. form reset)
  useEffect(() => {
    if (!didInit.current) return;
    const assembled = country.dial + local;
    if (value !== assembled) {
      const parsed = parseValue(value ?? '');
      setCountry(parsed.country);
      setLocal(parsed.local);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const emit = (c: Country, l: string) => {
    const digits = l.replace(/\s/g, '');
    onChange?.(digits ? c.dial + digits : '');
  };

  const handleLocalChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setLocal(raw);
    emit(country, raw);
  };

  const handleCountryChange = (c: Country) => {
    setCountry(c);
    setOpen(false);
    emit(c, local);
  };

  return (
    <div className={cn('flex h-11 items-stretch rounded-md border border-input bg-background text-sm shadow-sm ring-offset-background focus-within:ring-1 focus-within:ring-ring', className)}>
      {/* Flag + dial-code trigger */}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            className="flex items-center gap-1 px-2.5 border-r border-input bg-muted/40 hover:bg-muted/70 rounded-l-md transition-colors shrink-0 select-none"
            aria-label="Select country code"
          >
            <span className="text-base leading-none">{country.flag}</span>
            <span className="text-xs font-medium tabular-nums text-foreground">{country.dial}</span>
            <ChevronDown className="h-3 w-3 text-muted-foreground shrink-0" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-56 p-1">
          <div className="max-h-64 overflow-y-auto">
            {COUNTRIES.map((c) => (
              <button
                key={c.code}
                type="button"
                onClick={() => handleCountryChange(c)}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-sm hover:bg-muted transition-colors text-left',
                  c.code === country.code && 'bg-muted font-medium',
                )}
              >
                <span className="text-base">{c.flag}</span>
                <span className="flex-1 truncate">{c.name}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{c.dial}</span>
              </button>
            ))}
          </div>
        </PopoverContent>
      </Popover>

      {/* Local number input */}
      <input
        type="tel"
        inputMode={inputMode}
        autoComplete={autoComplete}
        disabled={disabled}
        value={local}
        onChange={handleLocalChange}
        onBlur={onBlur}
        placeholder={placeholder ?? '5XX XXXX'}
        className={cn(
          'flex-1 min-w-0 bg-transparent px-3 py-2 placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
          inputClassName,
        )}
      />
    </div>
  );
}
