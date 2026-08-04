import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { CheckCircle2, Users, Globe, Heart } from 'lucide-react';

export default function AboutPage() {
  const { t } = useI18n();

  const values = [
    { icon: CheckCircle2, title: t('about.value1.title'), text: t('about.value1.text') },
    { icon: Users, title: t('about.value2.title'), text: t('about.value2.text') },
    { icon: Globe, title: t('about.value3.title'), text: t('about.value3.text') },
    { icon: Heart, title: t('about.value4.title'), text: t('about.value4.text') },
  ];

  return (
    <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
      <PageHead
        title="About Hasi Aruba | Maintenance Professionals in Aruba"
        description="Learn about Hasi Aruba — the platform connecting customers and property companies with local maintenance professionals in Aruba."
        canonical="https://hasiaruba.com/about"
      />
      <Header />
      <main className="flex-1">
        {/* Hero */}
        <section style={{ background: 'linear-gradient(135deg, #062B4F 0%, #084C74 100%)' }} className="py-16 sm:py-24">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl text-center">
            <h1 className="font-display text-4xl sm:text-5xl font-bold text-white mb-4">
              {t('about.title')}
            </h1>
            <p className="text-lg max-w-2xl mx-auto" style={{ color: 'rgba(255,255,255,0.75)' }}>
              {t('about.subtitle')}
            </p>
          </div>
        </section>

        {/* Mission */}
        <section className="py-16 sm:py-24">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <div
              className="rounded-2xl p-8 sm:p-12 mb-10"
              style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
            >
              <h2 className="font-display text-2xl font-bold mb-4" style={{ color: '#062B4F' }}>
                {t('about.mission.title')}
              </h2>
              <p className="text-base leading-relaxed mb-6" style={{ color: '#60758A' }}>
                {t('about.mission.text')}
              </p>
              <h2 className="font-display text-2xl font-bold mb-4" style={{ color: '#062B4F' }}>
                {t('about.story.title')}
              </h2>
              <p className="text-base leading-relaxed mb-4" style={{ color: '#60758A' }}>
                {t('about.story.text1')}
              </p>
              <p className="text-base leading-relaxed" style={{ color: '#60758A' }}>
                {t('about.story.text2')}
              </p>
            </div>

            {/* Values */}
            <h2 className="font-display text-2xl font-bold mb-6 text-center" style={{ color: '#062B4F' }}>
              {t('about.values.title')}
            </h2>
            <div className="grid sm:grid-cols-2 gap-5">
              {values.map((val, i) => {
                const Icon = val.icon;
                return (
                  <div
                    key={i}
                    className="rounded-2xl p-6"
                    style={{ background: '#EAF9F7', border: '1.5px solid rgba(16,166,166,0.15)' }}
                  >
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center mb-3" style={{ background: 'white' }}>
                      <Icon className="h-5 w-5" style={{ color: '#10A6A6' }} />
                    </div>
                    <h3 className="font-semibold mb-1" style={{ color: '#062B4F' }}>{val.title}</h3>
                    <p className="text-sm leading-relaxed" style={{ color: '#60758A' }}>{val.text}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
