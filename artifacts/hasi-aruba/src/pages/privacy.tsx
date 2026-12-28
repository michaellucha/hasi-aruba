import { Fragment, type ReactNode } from 'react';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { CARD } from '@/components/customer/coast';
import { NARROW, OVERLAP, PROSE, PageBand, PublicPage } from '@/components/island/page';

const PRIVACY_EMAIL = 'privacy@hasiaruba.com';
const mail = <a href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>;

const COPY: Record<'en' | 'es', { title: string; updated: string; sections: [string, ReactNode][] }> = {
  en: {
    title: 'Privacy Policy',
    updated: 'Last updated: January 2025',
    sections: [
      ['Information We Collect', 'We collect information you provide when submitting service requests or creating provider accounts, including name, contact details, service requirements, and business credentials.'],
      ['How We Use Your Information', 'Your information is used to match service requests with providers, facilitate communication, process payments, and improve our platform. We share request details with matched providers only.'],
      ['Data Security', 'We implement industry-standard security measures to protect your data. Access is restricted to authorized personnel only.'],
      ['Your Rights', <>You may request access to, correction of, or deletion of your personal data. Contact us at {mail} for data-related requests.</>],
      ['Cookies', 'We use essential cookies to maintain session state and language preferences. No tracking cookies are used without consent.'],
    ],
  },
  es: {
    title: 'Política de privacidad',
    updated: 'Última actualización: enero de 2025',
    sections: [
      ['Información que recopilamos', 'Recopilamos la información que proporcionas al enviar solicitudes de servicio o al crear cuentas de proveedor, incluidos el nombre, los datos de contacto, los requisitos del servicio y las credenciales del negocio.'],
      ['Cómo usamos tu información', 'Tu información se usa para conectar las solicitudes de servicio con proveedores, facilitar la comunicación, procesar pagos y mejorar nuestra plataforma. Compartimos los detalles de la solicitud solo con los proveedores asignados a ella.'],
      ['Seguridad de los datos', 'Aplicamos medidas de seguridad estándar del sector para proteger tus datos. El acceso está restringido únicamente al personal autorizado.'],
      ['Tus derechos', <>Puedes solicitar el acceso, la corrección o la eliminación de tus datos personales. Escríbenos a {mail} para solicitudes relacionadas con tus datos.</>],
      ['Cookies', 'Usamos cookies esenciales para mantener la sesión y las preferencias de idioma. No se usan cookies de seguimiento sin consentimiento.'],
    ],
  },
};

export default function PrivacyPage() {
  const { lang } = useI18n();
  const c = COPY[lang];

  return (
    <PublicPage>
      <PageHead
        title="Privacy Policy | Hasi Aruba"
        description="Read the Hasi Aruba privacy policy. We are committed to protecting your personal information."
        canonical="https://hasiaruba.com/privacy"
      />
      <PageBand slim lift title={c.title} lede={c.updated} />

      <div className={`${NARROW} ${OVERLAP} pb-14 md:pb-20`}>
        <article className={`${CARD} ${PROSE} p-6 sm:p-10`}>
          {c.sections.map(([heading, text]) => (
            <Fragment key={heading}>
              <h2>{heading}</h2>
              <p>{text}</p>
            </Fragment>
          ))}
        </article>
      </div>
    </PublicPage>
  );
}
