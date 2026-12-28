import { SeoPageLayout, NavyCallout } from './_layout';
import { Building2 } from 'lucide-react';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Property Maintenance in Aruba',
  description: 'Hasi Aruba connects property owners and managers with maintenance professionals in Aruba. Handyman, AC, plumbing, electrical, and more.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: { '@type': 'Place', name: 'Aruba' },
  serviceType: 'Property Maintenance Services',
};

export default function PropertyMaintenanceArubaPage() {
  return (
    <SeoPageLayout
      title="Property Maintenance in Aruba | Hasi Aruba"
      description="Hasi Aruba connects property owners and managers with maintenance professionals. Handyman, AC, plumbing, electrical, cleaning, and more."
      canonical="https://hasiaruba.com/property-maintenance-aruba"
      schema={SCHEMA}
      h1="Property Maintenance in Aruba"
      intro="Managing a property in Aruba — whether it's a home, rental unit, or commercial space — involves ongoing maintenance. Hasi Aruba connects property owners and managers with local professionals for a wide range of maintenance work. Submit a request, compare responses, and select the right provider for each job."
      commonTitle="Property maintenance services covered"
      commonItems={[
        'Handyman and general repairs',
        'Air conditioning service and repair',
        'Plumbing repairs and installations',
        'Electrical work and safety checks',
        'Painting — interior and exterior',
        'Carpentry, doors, and windows',
        'Roofing and waterproofing',
        'Tiling and floor repairs',
        'Pool maintenance and cleaning',
        'Garden and landscaping',
        'Cleaning services',
        'Pest control',
        'Appliance repair',
        'Pressure washing and exterior cleaning',
      ]}
      extra={
        <NavyCallout
          icon={Building2}
          title="Hasi Direct — for property companies"
          text="If you manage multiple properties or run a regular maintenance schedule, Hasi Direct offers an organized solution. Assignments are tracked centrally, invoices are logged per job, and providers are coordinated through a single platform. Contact Hasi Aruba to learn how Hasi Direct can work for your company."
          href="/hasi-direct"
          cta="Learn about Hasi Direct"
        />
      }
      faqs={[
        {
          q: 'Can property managers use Hasi Aruba for multiple properties?',
          a: 'Yes. You can submit requests for different properties through the same account. For companies managing many properties or requiring organized tracking, Hasi Direct provides a more structured solution with centralized assignment and invoice management.',
        },
        {
          q: 'How does Hasi Aruba handle ongoing maintenance needs?',
          a: 'You can submit a new request each time a maintenance job comes up. For regular maintenance schedules or multiple jobs per property, Hasi Direct offers an organized alternative with structured assignments and provider coordination.',
        },
        {
          q: 'Do providers on Hasi Aruba work with commercial properties?',
          a: 'Many providers on the platform work with both residential and commercial properties. When submitting a request, describe the property type and the scope of work so providers can assess whether they\'re the right fit.',
        },
        {
          q: 'How are invoices and payments handled?',
          a: 'Payment arrangements are between you and the selected provider. Hasi Aruba tracks invoicing and payments through the platform so you have a clear record. For Hasi Direct clients, invoice tracking is centralized per assignment.',
        },
        {
          q: 'What areas of Aruba are covered?',
          a: 'Providers cover all major areas of the island including Palm Beach, Noord, Oranjestad, Santa Cruz, Savaneta, Paradera, San Nicolas, and surrounding areas.',
        },
      ]}
      relatedLinks={[
        { href: '/maintenance-aruba', label: 'All Maintenance Services' },
        { href: '/vacation-rental-maintenance-aruba', label: 'Vacation Rental Maintenance' },
        { href: '/hasi-direct', label: 'Hasi Direct' },
        { href: '/ac-repair-aruba', label: 'AC Repair' },
        { href: '/services/plumbing', label: 'Plumbing Services' },
      ]}
      es={{
        h1: 'Mantenimiento de propiedades en Aruba',
        intro: 'Administrar una propiedad en Aruba, ya sea una casa, una unidad de alquiler o un local comercial, requiere mantenimiento constante. Hasi Aruba conecta a dueños y administradores de propiedades con profesionales locales para una gran variedad de trabajos de mantenimiento. Envía una solicitud, compara las respuestas y elige al proveedor adecuado para cada trabajo.',
        commonTitle: 'Servicios de mantenimiento de propiedades que cubrimos',
        commonItems: [
          'Mantenimiento y reparaciones generales',
          'Servicio y reparación de aire acondicionado',
          'Reparaciones e instalaciones de plomería',
          'Trabajos eléctricos y revisiones de seguridad',
          'Pintura interior y exterior',
          'Carpintería, puertas y ventanas',
          'Techos e impermeabilización',
          'Azulejos y reparación de pisos',
          'Mantenimiento y limpieza de piscinas',
          'Jardinería y paisajismo',
          'Servicios de limpieza',
          'Control de plagas',
          'Reparación de electrodomésticos',
          'Lavado a presión y limpieza de exteriores',
        ],
        extra: (
          <NavyCallout
            icon={Building2}
            title="Hasi Direct: para empresas de propiedades"
            text="Si administras varias propiedades o tienes un mantenimiento programado, Hasi Direct ofrece una solución organizada. Las asignaciones se siguen de forma centralizada, las facturas se registran por trabajo y los proveedores se coordinan desde una sola plataforma. Contacta a Hasi Aruba para saber cómo Hasi Direct puede funcionar para tu empresa."
            href="/hasi-direct"
            cta="Conoce Hasi Direct"
          />
        ),
        faqs: [
          {
            q: '¿Los administradores pueden usar Hasi Aruba para varias propiedades?',
            a: 'Sí. Puedes enviar solicitudes para distintas propiedades desde la misma cuenta. Para empresas que administran muchas propiedades o necesitan un seguimiento organizado, Hasi Direct ofrece una solución más estructurada, con gestión centralizada de asignaciones y facturas.',
          },
          {
            q: '¿Cómo maneja Hasi Aruba el mantenimiento continuo?',
            a: 'Puedes enviar una solicitud nueva cada vez que surja un trabajo de mantenimiento. Para mantenimiento programado o varios trabajos por propiedad, Hasi Direct ofrece una alternativa organizada, con asignaciones estructuradas y coordinación de proveedores.',
          },
          {
            q: '¿Los proveedores de Hasi Aruba trabajan con propiedades comerciales?',
            a: 'Muchos proveedores de la plataforma trabajan con propiedades residenciales y comerciales. Al enviar una solicitud, describe el tipo de propiedad y el alcance del trabajo para que los proveedores vean si son los indicados.',
          },
          {
            q: '¿Cómo se manejan las facturas y los pagos?',
            a: 'El pago se acuerda entre tú y el proveedor que elijas. Hasi Aruba registra la facturación y los pagos en la plataforma para que tengas un historial claro. Para los clientes de Hasi Direct, el seguimiento de facturas está centralizado por asignación.',
          },
          {
            q: '¿Qué zonas de Aruba están cubiertas?',
            a: 'Los proveedores cubren todas las zonas principales de la isla, entre ellas Palm Beach, Noord, Oranjestad, Santa Cruz, Savaneta, Paradera, San Nicolas y sus alrededores.',
          },
        ],
        relatedLinks: [
          { href: '/maintenance-aruba', label: 'Todos los servicios de mantenimiento' },
          { href: '/vacation-rental-maintenance-aruba', label: 'Mantenimiento de alquileres vacacionales' },
          { href: '/hasi-direct', label: 'Hasi Direct' },
          { href: '/ac-repair-aruba', label: 'Reparación de aire acondicionado' },
          { href: '/services/plumbing', label: 'Servicios de plomería' },
        ],
      }}
    />
  );
}
