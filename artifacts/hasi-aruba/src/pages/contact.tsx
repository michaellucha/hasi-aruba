import { Link } from 'wouter';
import { ArrowRight, Clock, Mail, MessageCircle } from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { CARD } from '@/components/customer/coast';
import { H3, ICON_TILE, MID, PageBand, PublicPage, RequestClose, SECTION } from '@/components/island/page';

const EMAIL = 'support@hasiaruba.com';

const COPY = {
  en: {
    title: 'Contact us',
    lede: 'A question about Hasi or about a request you sent? We are happy to help.',
    email: 'Email',
    emailText: "Send us a message and we'll get back to you within 24 hours.",
    whatsapp: 'WhatsApp',
    whatsappText: 'The fastest way to reach us about a request. Open its tracking page and use the WhatsApp link there, so we see your request number straight away.',
    whatsappLink: 'Open my requests',
    hours: 'Business hours',
    days: [
      ['Monday to Friday', '8:00 AM to 6:00 PM'],
      ['Saturday', '9:00 AM to 2:00 PM'],
      ['Sunday', 'Closed'],
    ],
    closeNote: 'Need something fixed? Sending a request is the quickest way to get prices.',
  },
  es: {
    title: 'Contáctanos',
    lede: '¿Tienes una pregunta sobre Hasi o sobre una solicitud que enviaste? Con gusto te ayudamos.',
    email: 'Correo',
    emailText: 'Envíanos un mensaje y te respondemos en un plazo de 24 horas.',
    whatsapp: 'WhatsApp',
    whatsappText: 'La forma más rápida de escribirnos sobre una solicitud. Abre su página de seguimiento y usa el enlace de WhatsApp que aparece ahí, así vemos tu número de solicitud de inmediato.',
    whatsappLink: 'Abrir mis solicitudes',
    hours: 'Horario de atención',
    days: [
      ['Lunes a viernes', '8:00 a. m. a 6:00 p. m.'],
      ['Sábado', '9:00 a. m. a 2:00 p. m.'],
      ['Domingo', 'Cerrado'],
    ],
    closeNote: '¿Necesitas arreglar algo? Enviar una solicitud es la forma más rápida de recibir precios.',
  },
} as const;

const TEXT = 'mt-1.5 text-[16px] leading-[1.55] text-[#3E546A]';

export default function ContactPage() {
  const { lang } = useI18n();
  const c = COPY[lang];

  return (
    <PublicPage>
      <PageHead
        title="Contact Hasi Aruba"
        description="Get in touch with Hasi Aruba via WhatsApp or email. We connect customers and property companies with local maintenance professionals in Aruba."
        canonical="https://hasiaruba.com/contact"
      />
      <PageBand title={c.title} lede={c.lede} />

      <section className={SECTION}>
        <div className={`${MID} grid gap-5 md:grid-cols-2`}>
          <div className={`${CARD} flex flex-col p-6 sm:p-8`}>
            <span className={ICON_TILE}><Mail aria-hidden="true" className="h-6 w-6" /></span>
            <h2 className={`${H3} mt-4`}>{c.email}</h2>
            <p className={TEXT}>{c.emailText}</p>
            <p className="mt-auto pt-4">
              <a href={`mailto:${EMAIL}`} className="text-link break-all">{EMAIL}</a>
            </p>
          </div>

          <div className={`${CARD} flex flex-col p-6 sm:p-8`}>
            <span className={ICON_TILE}><MessageCircle aria-hidden="true" className="h-6 w-6" /></span>
            <h2 className={`${H3} mt-4`}>{c.whatsapp}</h2>
            <p className={TEXT}>{c.whatsappText}</p>
            <p className="mt-auto pt-4">
              <Link href="/my-requests" className="text-link">
                {c.whatsappLink}
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </p>
          </div>

          <div className={`${CARD} p-6 sm:p-8 md:col-span-2`}>
            <div className="flex items-center gap-4">
              <span className={ICON_TILE}><Clock aria-hidden="true" className="h-6 w-6" /></span>
              <h2 className={H3}>{c.hours}</h2>
            </div>
            <dl className="m-0 mt-5 grid gap-x-10 sm:grid-cols-3">
              {c.days.map(([day, time]) => (
                <div key={day} className="flex items-baseline justify-between gap-4 border-t border-hasi-line py-3 sm:block sm:py-4">
                  <dt className="text-[16px] font-semibold text-hasi-navy">{day}</dt>
                  <dd className="m-0 text-[16px] text-[#3E546A] sm:mt-1">{time}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      <RequestClose note={c.closeNote} />
    </PublicPage>
  );
}
