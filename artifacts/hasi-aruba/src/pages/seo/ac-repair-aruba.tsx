import { SeoPageLayout } from './_layout';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'AC Repair and Service in Aruba',
  description: 'Need AC repair or service in Aruba? Hasi Aruba connects you with local air conditioning professionals.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: {
    '@type': 'Place',
    name: 'Aruba',
  },
  serviceType: 'Air Conditioning Repair and Service',
};

export default function AcRepairArubaPage() {
  return (
    <SeoPageLayout
      title="AC Service and Repair in Aruba | Hasi Aruba"
      description="Need AC repair or service in Aruba? Submit a request and receive options from local air conditioning professionals."
      canonical="https://hasiaruba.com/ac-repair-aruba"
      schema={SCHEMA}
      h1="AC Repair and Service in Aruba"
      intro="A functioning air conditioner is essential in Aruba's climate. Hasi Aruba connects you with local AC technicians and service providers who can diagnose issues, carry out repairs, and perform routine maintenance. Describe the problem, set a budget range, and receive responses from available professionals."
      commonTitle="Common AC problems and services"
      commonItems={[
        'AC not cooling or cooling unevenly',
        'AC unit leaking water inside or outside',
        'Noisy or rattling air conditioner',
        'AC not switching on or losing power',
        'Routine service and filter cleaning',
        'Refrigerant top-up or leak check',
        'Thermostat replacement or calibration',
        'Outdoor unit inspection and cleaning',
        'New AC unit installation',
        'Multi-split system service and repair',
      ]}
      faqs={[
        {
          q: 'How do I find an AC technician in Aruba through Hasi Aruba?',
          a: 'Submit a request describing your AC problem, the make and model if known, and your preferred timeframe. AC technicians on Hasi Aruba will review your request and respond with a quote or an inspection proposal.',
        },
        {
          q: 'Does an AC technician need to inspect before giving a price?',
          a: 'For some issues — like refrigerant leaks or internal component failures — an on-site inspection is usually needed before a price can be confirmed. Other jobs, like a standard service or filter clean, may be quoted directly based on your description.',
        },
        {
          q: 'How often should I service my AC in Aruba?',
          a: 'Most manufacturers and technicians recommend a service every 6 to 12 months in Aruba\'s climate, depending on usage. Regular servicing helps maintain efficiency and can extend the life of the unit.',
        },
        {
          q: 'Can Hasi Aruba help with both home and commercial AC?',
          a: 'Yes. Providers on Hasi Aruba work with residential units, commercial systems, and split systems. Describe your setup in the request so providers can assess whether they have the right experience.',
        },
        {
          q: 'What if I need an inspection before a quote?',
          a: 'Some providers will offer a paid inspection, while others include a site visit as part of their quoting process. The provider\'s response will explain their approach so you can decide before committing.',
        },
      ]}
      relatedLinks={[
        { href: '/maintenance-aruba', label: 'All Maintenance Services' },
        { href: '/handyman-aruba', label: 'Handyman in Aruba' },
        { href: '/property-maintenance-aruba', label: 'Property Maintenance' },
        { href: '/vacation-rental-maintenance-aruba', label: 'Vacation Rental Maintenance' },
      ]}
      es={{
        h1: 'Reparación y servicio de aire acondicionado en Aruba',
        intro: 'Un aire acondicionado que funcione bien es esencial en el clima de Aruba. Hasi Aruba te conecta con técnicos y proveedores locales de aire acondicionado que pueden diagnosticar fallas, hacer reparaciones y dar mantenimiento de rutina. Describe el problema, indica un rango de presupuesto y recibe respuestas de profesionales disponibles.',
        commonTitle: 'Problemas y servicios comunes de aire acondicionado',
        commonItems: [
          'El aire no enfría o enfría de forma dispareja',
          'La unidad gotea agua por dentro o por fuera',
          'Aire acondicionado ruidoso o con vibraciones',
          'El aire no enciende o se queda sin corriente',
          'Servicio de rutina y limpieza de filtros',
          'Recarga de refrigerante o revisión de fugas',
          'Cambio o calibración del termostato',
          'Inspección y limpieza de la unidad exterior',
          'Instalación de un aire acondicionado nuevo',
          'Servicio y reparación de sistemas multi-split',
        ],
        faqs: [
          {
            q: '¿Cómo encuentro un técnico de aire acondicionado en Aruba con Hasi Aruba?',
            a: 'Envía una solicitud con el problema de tu aire acondicionado, la marca y el modelo si los conoces, y cuándo lo necesitas. Los técnicos de aire acondicionado de Hasi Aruba revisarán tu solicitud y responderán con una cotización o una propuesta de inspección.',
          },
          {
            q: '¿El técnico necesita inspeccionar antes de dar un precio?',
            a: 'Para algunas fallas, como fugas de refrigerante o daños en componentes internos, normalmente hace falta una inspección en el lugar antes de confirmar un precio. Otros trabajos, como un servicio estándar o una limpieza de filtros, se pueden cotizar directamente con tu descripción.',
          },
          {
            q: '¿Cada cuánto debo dar servicio a mi aire acondicionado en Aruba?',
            a: 'La mayoría de los fabricantes y técnicos recomiendan un servicio cada 6 a 12 meses en el clima de Aruba, según el uso. El servicio regular ayuda a mantener la eficiencia y puede alargar la vida de la unidad.',
          },
          {
            q: '¿Hasi Aruba puede ayudar con aire acondicionado de casa y comercial?',
            a: 'Sí. Los proveedores de Hasi Aruba trabajan con unidades residenciales, sistemas comerciales y sistemas split. Describe tu instalación en la solicitud para que los proveedores vean si tienen la experiencia adecuada.',
          },
          {
            q: '¿Y si necesito una inspección antes de la cotización?',
            a: 'Algunos proveedores ofrecen una inspección pagada, y otros incluyen la visita como parte de su proceso de cotización. La respuesta del proveedor explica cómo trabaja, para que decidas antes de comprometerte.',
          },
        ],
        relatedLinks: [
          { href: '/maintenance-aruba', label: 'Todos los servicios de mantenimiento' },
          { href: '/handyman-aruba', label: 'Reparaciones generales en Aruba' },
          { href: '/property-maintenance-aruba', label: 'Mantenimiento de propiedades' },
          { href: '/vacation-rental-maintenance-aruba', label: 'Mantenimiento de alquileres vacacionales' },
        ],
      }}
    />
  );
}
