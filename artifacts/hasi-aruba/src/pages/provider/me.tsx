import { ProviderLayout } from '@/components/provider-layout';
import { LinkList, LinkRow, PageTitle, SectionLabel, useFmt } from '@/components/provider/coast';
import { useGetMyProviderProfile } from '@workspace/api-client-react';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { UserRound, Star, Send, Globe, LifeBuoy, LogOut } from 'lucide-react';

/** Me: profile, reviews, past answers, language and sign-out. */
export default function ProviderMePage() {
  const { t } = useFmt();
  const { lang, setLang } = useI18n();
  const { logout } = useAuth();
  const { data: profile } = useGetMyProviderProfile();
  const p = profile as { id?: string; displayName?: string; logoUrl?: string | null; profileSlug?: string | null } | undefined;

  return (
    <ProviderLayout>
      <PageTitle title={t('pw.me.title')} />

      {p?.displayName && (
        <div className="mb-2 flex items-center gap-4">
          {p.logoUrl
            ? <img src={p.logoUrl} alt="" className="h-16 w-16 rounded-[18px_18px_18px_5px] object-cover bg-white" />
            : <span className="flex h-16 w-16 items-center justify-center rounded-[18px_18px_18px_5px] bg-hasi-navy font-display text-2xl font-bold text-white">{p.displayName.charAt(0).toUpperCase()}</span>}
          <div className="min-w-0">
            <p className="font-display text-xl font-bold text-hasi-navy break-words">{p.displayName}</p>
            {p.id && <a href={`/providers/${p.id}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-hasi-aqua-ink hover:underline">{t('pw.me.publicProfile')} →</a>}
          </div>
        </div>
      )}

      <SectionLabel>{t('pw.me.work')}</SectionLabel>
      <LinkList>
        <LinkRow href="/provider/profile" icon={UserRound} title={t('pw.me.profile')} hint={t('pw.me.profileHint')} />
        <LinkRow href="/provider/reviews" icon={Star} title={t('pw.me.reviews')} hint={t('pw.me.reviewsHint')} />
        <LinkRow href="/provider/responses" icon={Send} title={t('pw.me.responses')} hint={t('pw.me.responsesHint')} />
      </LinkList>

      <SectionLabel>{t('pw.me.language')}</SectionLabel>
      <div role="group" aria-label={t('pw.me.language')} className="inline-flex rounded-full bg-white p-1 shadow-[0_1px_0_var(--hasi-line)]">
        {(['en', 'es'] as const).map(l => (
          <button
            key={l}
            type="button"
            aria-pressed={lang === l}
            onClick={() => setLang(l)}
            className={`inline-flex min-h-11 min-w-28 items-center justify-center gap-2 rounded-full px-4 font-semibold transition-[background-color,border-color,color] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise ${lang === l ? 'bg-hasi-navy text-white' : 'text-[#3E546A] hover:bg-hasi-sand'}`}
          >
            {lang === l && <Globe className="h-4 w-4" aria-hidden="true" />}{l === 'en' ? 'English' : 'Español'}
          </button>
        ))}
      </div>

      <div className="mt-7" />
      <LinkList>
        <LinkRow href="/contact" icon={LifeBuoy} title={t('pw.me.help')} hint={t('pw.me.helpHint')} />
        <LinkRow onClick={() => { logout(); window.location.href = '/'; }} icon={LogOut} title={t('pw.logout')} />
      </LinkList>
    </ProviderLayout>
  );
}
