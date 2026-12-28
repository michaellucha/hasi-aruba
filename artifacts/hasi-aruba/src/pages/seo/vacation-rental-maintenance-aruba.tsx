import { SeoPageLayout, NavyCallout } from './_layout';
import { CalendarCheck } from 'lucide-react';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Vacation Rental Maintenance in Aruba',
  description: 'Hasi Aruba and Hasi Direct help vacation rental managers coordinate maintenance between guest stays in Aruba.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: { '@type': 'Place', name: 'Aruba' },
  serviceType: 'Vacation Rental Maintenance',
};

export default function VacationRentalMaintenanceArubaPage() {
  return (
    <SeoPageLayout
      title="Vacation Rental Maintenance in Aruba | Hasi Direct"
      description="Hasi Aruba helps vacation rental managers coordinate maintenance between guest stays in Aruba — AC, plumbing, appliance repair, and more."
      canonical="https://hasiaruba.com/vacation-rental-maintenance-aruba"
      schema={SCHEMA}
      h1="Vacation Rental Maintenance in Aruba"
      intro="Keeping a vacation rental in good condition between guest stays requires quick, organized maintenance. Hasi Aruba connects rental property managers with local professionals who can address issues between bookings — from AC problems to appliance repairs. For rental companies managing multiple units, Hasi Direct provides an organized platform to track assignments and coordinate providers."
      commonTitle="Common vacation rental maintenance needs"
      commonItems={[
        'AC service and repair between guest stays',
        'Plumbing — leaks, blocked drains, water heater issues',
        'Appliance repair — fridge, washing machine, dishwasher',
        'General handyman work and minor repairs',
        'Electrical — outlet issues, lighting, ceiling fans',
        'Painting touch-ups and wall repairs',
        'Furniture repair and assembly',
        'Pool maintenance and cleaning',
        'Outdoor cleaning and pressure washing',
        'Pest control between stays',
        'Lock, door, and window repairs',
        'Roof or waterproofing checks',
      ]}
      extra={
        <NavyCallout
          icon={CalendarCheck}
          title="Hasi Direct — organized maintenance for rental managers"
          text="Hasi Direct is designed for property managers and rental companies that need a structured way to coordinate maintenance. Track assignments per unit, log invoices, and manage providers through one organized platform. Contact Hasi Aruba to set up your company account."
          href="/hasi-direct"
          cta="Learn about Hasi Direct"
        />
      }
      faqs={[
        {
          q: 'Can Hasi Aruba help coordinate maintenance between guest check-out and check-in?',
          a: 'Yes. You can submit a request for a job as soon as you identify it — before or during a changeover. Provider availability varies, so submitting early gives you more options.',
        },
        {
          q: 'What is Hasi Direct and how is it different?',
          a: 'Hasi Direct is a platform feature for property management companies. It lets you create organized assignments for specific units, track the status of each job, manage provider invoices centrally, and keep a record of all work carried out. It\'s designed for companies handling multiple properties or high volumes of maintenance.',
        },
        {
          q: 'Can I manage multiple rental units through Hasi Aruba?',
          a: 'For individual requests, you can submit one per job. For ongoing, organized management of multiple units, Hasi Direct is the better option. Contact Hasi Aruba to set up a company account.',
        },
        {
          q: 'How quickly can a provider respond to an urgent job?',
          a: 'Response times depend on provider availability and the type of job. There is no guaranteed same-day response. Submitting as early as possible improves your chances of finding an available provider.',
        },
        {
          q: 'What areas of Aruba are covered for vacation rental maintenance?',
          a: 'Providers work across the island, including Palm Beach, Eagle Beach, Noord, Oranjestad, Savaneta, Santa Cruz, and surrounding areas where vacation rentals are common.',
        },
      ]}
      relatedLinks={[
        { href: '/property-maintenance-aruba', label: 'Property Maintenance' },
        { href: '/hasi-direct', label: 'Hasi Direct' },
        { href: '/ac-repair-aruba', label: 'AC Repair' },
        { href: '/maintenance-aruba', label: 'All Maintenance Services' },
      ]}
      es={{
        h1: 'Mantenimiento de alquileres vacacionales en Aruba',
        intro: 'Mantener un alquiler vacacional en buen estado entre una estadía y otra requiere un mantenimiento rápido y organizado. Hasi Aruba conecta a los administradores de alquileres con profesionales locales que pueden atender los problemas entre reservas, desde fallas del aire acondicionado hasta reparaciones de electrodomésticos. Para empresas de alquiler que manejan varias unidades, Hasi Direct ofrece una plataforma organizada para seguir las asignaciones y coordinar a los proveedores.',
        commonTitle: 'Necesidades comunes de mantenimiento en alquileres vacacionales',
        commonItems: [
          'Servicio y reparación de aire acondicionado entre estadías',
          'Plomería: fugas, desagües tapados, problemas con el calentador de agua',
          'Reparación de electrodomésticos: nevera, lavadora, lavavajillas',
          'Reparaciones generales y arreglos menores',
          'Electricidad: enchufes, iluminación, ventiladores de techo',
          'Retoques de pintura y reparación de paredes',
          'Reparación y armado de muebles',
          'Mantenimiento y limpieza de piscinas',
          'Limpieza de exteriores y lavado a presión',
          'Control de plagas entre estadías',
          'Reparación de cerraduras, puertas y ventanas',
          'Revisión del techo o de la impermeabilización',
        ],
        extra: (
          <NavyCallout
            icon={CalendarCheck}
            title="Hasi Direct: mantenimiento organizado para administradores de alquileres"
            text="Hasi Direct está pensado para administradores de propiedades y empresas de alquiler que necesitan una forma estructurada de coordinar el mantenimiento. Sigue las asignaciones por unidad, registra las facturas y gestiona a los proveedores desde una sola plataforma organizada. Contacta a Hasi Aruba para crear la cuenta de tu empresa."
            href="/hasi-direct"
            cta="Conoce Hasi Direct"
          />
        ),
        faqs: [
          {
            q: '¿Hasi Aruba puede ayudar a coordinar el mantenimiento entre la salida y la llegada de huéspedes?',
            a: 'Sí. Puedes enviar una solicitud en cuanto detectes un trabajo, antes o durante el cambio de huéspedes. La disponibilidad de los proveedores varía, así que enviarla temprano te da más opciones.',
          },
          {
            q: '¿Qué es Hasi Direct y en qué se diferencia?',
            a: 'Hasi Direct es una función de la plataforma para empresas de administración de propiedades. Te permite crear asignaciones organizadas para unidades específicas, seguir el estado de cada trabajo, gestionar las facturas de los proveedores en un solo lugar y llevar un registro de todo el trabajo realizado. Está pensado para empresas que manejan varias propiedades o un gran volumen de mantenimiento.',
          },
          {
            q: '¿Puedo administrar varias unidades de alquiler con Hasi Aruba?',
            a: 'Para solicitudes individuales, puedes enviar una por trabajo. Para una gestión continua y organizada de varias unidades, Hasi Direct es la mejor opción. Contacta a Hasi Aruba para crear una cuenta de empresa.',
          },
          {
            q: '¿Qué tan rápido puede responder un proveedor a un trabajo urgente?',
            a: 'Los tiempos de respuesta dependen de la disponibilidad de los proveedores y del tipo de trabajo. No se garantiza una respuesta el mismo día. Enviar la solicitud lo antes posible aumenta tus posibilidades de encontrar un proveedor disponible.',
          },
          {
            q: '¿Qué zonas de Aruba están cubiertas para el mantenimiento de alquileres vacacionales?',
            a: 'Los proveedores trabajan en toda la isla, incluidas Palm Beach, Eagle Beach, Noord, Oranjestad, Savaneta, Santa Cruz y las zonas cercanas donde son comunes los alquileres vacacionales.',
          },
        ],
        relatedLinks: [
          { href: '/property-maintenance-aruba', label: 'Mantenimiento de propiedades' },
          { href: '/hasi-direct', label: 'Hasi Direct' },
          { href: '/ac-repair-aruba', label: 'Reparación de aire acondicionado' },
          { href: '/maintenance-aruba', label: 'Todos los servicios de mantenimiento' },
        ],
      }}
    />
  );
}
