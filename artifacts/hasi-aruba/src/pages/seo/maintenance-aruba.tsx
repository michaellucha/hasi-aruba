import { SeoPageLayout } from './_layout';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Maintenance Services in Aruba',
  description: 'Hasi Aruba connects customers and property companies with local maintenance professionals in Aruba.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: {
    '@type': 'Place',
    name: 'Aruba',
  },
  serviceType: 'Maintenance Services',
};

export default function MaintenanceArubaPage() {
  return (
    <SeoPageLayout
      title="Maintenance Services in Aruba | Hasi Aruba"
      description="Submit a maintenance request in Aruba and receive options from local professionals. Handyman, AC, plumbing, electrical, and more."
      canonical="https://hasiaruba.com/maintenance-aruba"
      schema={SCHEMA}
      h1="Maintenance Services in Aruba"
      intro="Hasi Aruba helps customers and property companies connect with local maintenance professionals in Aruba. Submit a request, describe your job, and receive responses from providers who are available and interested — without ever sharing your phone number: you and your provider talk through Hasi."
      commonItems={[
        'Handyman work and odd jobs',
        'Air conditioning service and repair',
        'Plumbing repairs and installations',
        'Electrical work and inspections',
        'Carpentry and woodwork',
        'Painting — interior and exterior',
        'Roofing and waterproofing',
        'Tiling and flooring',
        'Masonry and construction work',
        'Garden and landscaping',
        'Pool maintenance',
        'Cleaning services',
        'Pest control',
        'Appliance repair',
      ]}
      faqs={[
        {
          q: 'How does Hasi Aruba work for maintenance jobs?',
          a: 'You submit a request with a description of the job and your preferred budget range. Local providers on Hasi Aruba review the request and respond with a quote or a proposal for an on-site inspection. You compare responses and select the provider that fits your needs.',
        },
        {
          q: 'Do I need to share my phone number to get quotes?',
          a: 'No. Providers never see your phone number or email, also not after you choose one. You and your provider talk through Hasi, on the website or on WhatsApp.',
        },
        {
          q: 'How long does it take to receive responses?',
          a: 'Response times vary by provider and job type. Some requests receive responses within a few hours; others may take a day or two, depending on provider availability and the complexity of the job.',
        },
        {
          q: 'What areas of Aruba are covered?',
          a: 'Providers on Hasi Aruba cover all major areas of the island, including Noord, Palm Beach, Oranjestad, Santa Cruz, Savaneta, Paradera, San Nicolas, and more.',
        },
        {
          q: 'Can I use Hasi Aruba for property management?',
          a: 'Yes. Property owners and managers can submit requests and track jobs through Hasi Direct, an organized solution for companies managing multiple properties or regular maintenance schedules.',
        },
      ]}
      relatedLinks={[
        { href: '/handyman-aruba', label: 'Handyman in Aruba' },
        { href: '/ac-repair-aruba', label: 'AC Repair in Aruba' },
        { href: '/services/plumbing', label: 'Plumbing in Aruba' },
        { href: '/electrical-services-aruba', label: 'Electrical Services' },
        { href: '/property-maintenance-aruba', label: 'Property Maintenance' },
      ]}
      es={{
        h1: 'Servicios de mantenimiento en Aruba',
        intro: 'Hasi Aruba ayuda a clientes y empresas de propiedades a conectar con profesionales locales de mantenimiento en Aruba. Envía una solicitud, describe el trabajo y recibe respuestas de proveedores disponibles e interesados, sin compartir nunca tu número de teléfono: tú y tu proveedor hablan a través de Hasi.',
        commonItems: [
          'Reparaciones generales y trabajos varios',
          'Servicio y reparación de aire acondicionado',
          'Reparaciones e instalaciones de plomería',
          'Trabajos e inspecciones eléctricas',
          'Carpintería y trabajos en madera',
          'Pintura interior y exterior',
          'Techos e impermeabilización',
          'Azulejos y pisos',
          'Albañilería y construcción',
          'Jardinería y paisajismo',
          'Mantenimiento de piscinas',
          'Servicios de limpieza',
          'Control de plagas',
          'Reparación de electrodomésticos',
        ],
        faqs: [
          {
            q: '¿Cómo funciona Hasi Aruba para trabajos de mantenimiento?',
            a: 'Envías una solicitud con la descripción del trabajo y el rango de presupuesto que prefieres. Los proveedores locales de Hasi Aruba revisan la solicitud y responden con una cotización o una propuesta de inspección en el lugar. Comparas las respuestas y eliges al proveedor que se ajuste a lo que necesitas.',
          },
          {
            q: '¿Tengo que compartir mi número de teléfono para recibir cotizaciones?',
            a: 'No. Los proveedores nunca ven tu teléfono ni tu correo, tampoco después de que eliges a uno. Tú y tu proveedor hablan a través de Hasi, en la web o por WhatsApp.',
          },
          {
            q: '¿Cuánto tardan en llegar las respuestas?',
            a: 'Los tiempos de respuesta varían según el proveedor y el tipo de trabajo. Algunas solicitudes reciben respuestas en pocas horas; otras pueden tardar uno o dos días, según la disponibilidad de los proveedores y la complejidad del trabajo.',
          },
          {
            q: '¿Qué zonas de Aruba están cubiertas?',
            a: 'Los proveedores de Hasi Aruba cubren todas las zonas principales de la isla, entre ellas Noord, Palm Beach, Oranjestad, Santa Cruz, Savaneta, Paradera, San Nicolas y más.',
          },
          {
            q: '¿Puedo usar Hasi Aruba para administrar propiedades?',
            a: 'Sí. Los dueños y administradores de propiedades pueden enviar solicitudes y seguir sus trabajos con Hasi Direct, una solución organizada para empresas que manejan varias propiedades o mantenimiento programado.',
          },
        ],
        relatedLinks: [
          { href: '/handyman-aruba', label: 'Reparaciones generales en Aruba' },
          { href: '/ac-repair-aruba', label: 'Reparación de aire acondicionado en Aruba' },
          { href: '/services/plumbing', label: 'Plomería en Aruba' },
          { href: '/electrical-services-aruba', label: 'Servicios eléctricos' },
          { href: '/property-maintenance-aruba', label: 'Mantenimiento de propiedades' },
        ],
      }}
    />
  );
}
