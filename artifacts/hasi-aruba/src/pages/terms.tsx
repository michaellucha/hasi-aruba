import { Fragment } from 'react';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { CARD } from '@/components/customer/coast';
import { NARROW, OVERLAP, PROSE, PageBand, PublicPage } from '@/components/island/page';

const COPY = {
  en: {
    title: 'Terms & Conditions',
    updated: 'Last updated: January 2025',
    sections: [
      ['1. Service Description', 'Hasi Aruba operates a platform connecting service requesters with service providers in Aruba. We facilitate the comparison and selection process but are not direct parties to service agreements.'],
      ['2. User Responsibilities', 'Users must provide accurate information and communicate clearly with providers. Service requesters are responsible for final provider selection and payment terms.'],
      ['3. Provider Terms', 'Providers must maintain valid licenses, deliver quoted services, and respond professionally. Platform fees apply to completed jobs as outlined in pricing tiers.'],
      ['4. Limitation of Liability', 'Hasi Aruba is a platform service. We verify provider credentials but do not guarantee service outcomes. Users engage with providers at their own discretion.'],
      ['5. Dispute Resolution', 'Disputes between users and providers should first be resolved directly. Hasi Aruba may facilitate communication but is not obligated to mediate.'],
    ],
  },
  es: {
    title: 'Términos y condiciones',
    updated: 'Última actualización: enero de 2025',
    sections: [
      ['1. Descripción del servicio', 'Hasi Aruba opera una plataforma que conecta a quienes solicitan servicios con proveedores de servicios en Aruba. Facilitamos el proceso de comparación y selección, pero no somos parte directa de los acuerdos de servicio.'],
      ['2. Responsabilidades del usuario', 'Los usuarios deben proporcionar información exacta y comunicarse con claridad con los proveedores. Quienes solicitan un servicio son responsables de la selección final del proveedor y de las condiciones de pago.'],
      ['3. Condiciones para proveedores', 'Los proveedores deben mantener licencias vigentes, prestar los servicios cotizados y responder de forma profesional. Se aplican tarifas de la plataforma a los trabajos completados, según lo indicado en los niveles de precios.'],
      ['4. Limitación de responsabilidad', 'Hasi Aruba es un servicio de plataforma. Verificamos las credenciales de los proveedores, pero no garantizamos los resultados del servicio. Los usuarios tratan con los proveedores bajo su propio criterio.'],
      ['5. Resolución de disputas', 'Las disputas entre usuarios y proveedores deben resolverse primero de forma directa. Hasi Aruba puede facilitar la comunicación, pero no está obligada a mediar.'],
    ],
  },
} as const;

export default function TermsPage() {
  const { lang } = useI18n();
  const c = COPY[lang];

  return (
    <PublicPage>
      <PageHead
        title="Terms of Service | Hasi Aruba"
        description="Read the Hasi Aruba terms and conditions for using the platform."
        canonical="https://hasiaruba.com/terms"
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
